import base64
import binascii
import io
import zipfile
from datetime import datetime, timezone as dt_timezone

from django.contrib import admin, messages
from django.http import HttpResponse
from django.shortcuts import get_object_or_404, redirect
from django.urls import path, reverse
from django.utils import timezone
from django.utils.html import format_html

from .models import (
    CustomerProfile,
    FinanceApplication,
    Order,
    Shipment,
    ShippingProviderSettings,
    StripeWebhookEvent,
)
from .views import (
    _apply_shipping_fallback_from_captures,
    _ensure_fedex_shipment,
    _sync_shipment_tracking,
    _trigger_shipping_for_approved_finance_application,
    _process_lendstack_loan_for_approved_application,
)


def _label_pdf_bytes(shipment: Shipment) -> bytes | None:
    if not shipment.label_data_base64:
        return None
    try:
        payload = base64.b64decode(shipment.label_data_base64)
    except (ValueError, TypeError, binascii.Error):
        return None
    label_format = str(shipment.label_format or "").upper()
    if "PDF" not in label_format and not payload.startswith(b"%PDF"):
        return None
    return payload if payload else None


def _label_filename(shipment: Shipment) -> str:
    suffix = shipment.tracking_number or str(shipment.id)
    safe = "".join(ch for ch in str(suffix) if ch.isalnum() or ch in {"-", "_"})
    carrier = str(shipment.carrier or "shipment").strip().lower() or "shipment"
    return f"{carrier}_label_{safe or shipment.id}.pdf"


def _track_result(payload: dict) -> dict:
    if not isinstance(payload, dict):
        return {}
    output = payload.get("output") if isinstance(payload.get("output"), dict) else {}

    complete_results = output.get("completeTrackResults")
    if isinstance(complete_results, list):
        for complete in complete_results:
            if not isinstance(complete, dict):
                continue
            track_results = complete.get("trackResults")
            if not isinstance(track_results, list):
                continue
            for item in track_results:
                if isinstance(item, dict):
                    return item

    track_results = output.get("trackResults")
    if isinstance(track_results, list):
        for item in track_results:
            if isinstance(item, dict):
                return item
    return {}


def _parse_track_datetime(value: object) -> datetime | None:
    text = str(value or "").strip()
    if not text:
        return None

    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None

    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed, timezone=dt_timezone.utc)
    return timezone.localtime(parsed)


def _scan_events(track_result: dict) -> list[dict]:
    events = track_result.get("scanEvents")
    if not isinstance(events, list):
        return []
    return [event for event in events if isinstance(event, dict)]


def _date_and_times(track_result: dict) -> list[dict]:
    rows = track_result.get("dateAndTimes")
    if not isinstance(rows, list):
        return []
    return [row for row in rows if isinstance(row, dict)]


def _latest_scan(track_result: dict) -> tuple[str, datetime | None]:
    latest_desc = ""
    latest_time: datetime | None = None
    for event in _scan_events(track_result):
        description = str(event.get("eventDescription") or event.get("derivedStatus") or "").strip()
        candidate = (
            _parse_track_datetime(event.get("date"))
            or _parse_track_datetime(event.get("dateTime"))
            or _parse_track_datetime(event.get("scanDate"))
            or _parse_track_datetime(event.get("eventDate"))
        )
        if latest_time is None and description:
            latest_desc = description
        if candidate is not None and (latest_time is None or candidate > latest_time):
            latest_time = candidate
            latest_desc = description or latest_desc
    return latest_desc, latest_time


def _pickup_signal(track_result: dict) -> tuple[str, datetime | None]:
    for event in _scan_events(track_result):
        description = str(event.get("eventDescription") or event.get("derivedStatus") or "").strip()
        lowered = description.lower()
        if "picked up" in lowered or "picked-up" in lowered:
            when = (
                _parse_track_datetime(event.get("date"))
                or _parse_track_datetime(event.get("dateTime"))
                or _parse_track_datetime(event.get("scanDate"))
                or _parse_track_datetime(event.get("eventDate"))
            )
            return description or "Picked up", when

    for row in _date_and_times(track_result):
        kind = str(row.get("type") or "").strip().upper()
        if kind not in {"ACTUAL_PICKUP", "ACTUAL_TENDER"}:
            continue
        when = _parse_track_datetime(row.get("dateTime") or row.get("date") or row.get("value"))
        return kind.replace("_", " ").title(), when

    return "", None


def _pickup_window_signal(track_result: dict) -> tuple[str, datetime | None]:
    for row in _date_and_times(track_result):
        kind = str(row.get("type") or "").strip().upper()
        if kind not in {"ANTICIPATED_TENDER", "ESTIMATED_PICKUP", "ESTIMATED_TENDER"}:
            continue
        when = _parse_track_datetime(row.get("dateTime") or row.get("date") or row.get("value"))
        return kind.replace("_", " ").title(), when
    return "", None


@admin.register(CustomerProfile)
class CustomerProfileAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "phone", "created_at")
    search_fields = ("user__email", "phone")


@admin.register(ShippingProviderSettings)
class ShippingProviderSettingsAdmin(admin.ModelAdmin):
    list_display = ("id", "active_provider", "updated_at")
    fields = ("active_provider",)

    def has_add_permission(self, request):
        return ShippingProviderSettings.objects.count() == 0

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(FinanceApplication)
class FinanceApplicationAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "user",
        "status",
        "flinks_login_id",
        "captured_at",
        "created_at",
    )
    list_filter = ("status", "created_at")
    search_fields = ("user__email", "flinks_login_id", "id")

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        if obj.status != FinanceApplication.STATUS_APPROVED:
            return

        loan_ready = _process_lendstack_loan_for_approved_application(obj)
        if not loan_ready:
            self.message_user(
                request,
                "Approval saved, but Lendstack loan could not be created or funded. Shipment was not triggered.",
                level=messages.ERROR,
            )
            return

        try:
            order = _trigger_shipping_for_approved_finance_application(
                obj,
                event_type="finance.admin.approved",
            )
        except Exception as exc:  # noqa: BLE001
            self.message_user(
                request,
                f"Approval saved, but shipment trigger failed: {exc}",
                level=messages.ERROR,
            )
            return

        shipment = getattr(order, "shipment", None) if order else None
        tracking = str(getattr(shipment, "tracking_number", "") or "").strip()
        if tracking:
            self.message_user(
                request,
                f"Approval saved. Shipment created with tracking {tracking}.",
                level=messages.SUCCESS,
            )
            return

        self.message_user(
            request,
            "Approval saved. Shipment trigger executed; check Order/Shipment for status details.",
            level=messages.INFO,
        )


@admin.register(Order)
class OrderAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "order_type",
        "stripe_session_id",
        "status",
        "customer_email",
        "shipment_label_link",
        "total_amount_cents",
        "shipment_created_at",
        "created_at",
    )
    list_filter = ("order_type", "status", "created_at")
    search_fields = (
        "stripe_session_id",
        "stripe_payment_intent_id",
        "customer_email",
        "widget_order_id",
    )
    readonly_fields = ("shipment_label_link",)

    @admin.display(description="Shipping Label")
    def shipment_label_link(self, obj: Order):
        try:
            shipment = obj.shipment
        except Shipment.DoesNotExist:
            return "-"
        if not _label_pdf_bytes(shipment):
            return "-"
        url = reverse("admin:finance_shipment_print_label", args=[shipment.id])
        return format_html('<a href="{}" target="_blank" rel="noreferrer">Print Label</a>', url)


@admin.register(Shipment)
class ShipmentAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "order",
        "carrier",
        "status",
        "pickup_status",
        "pickup_window",
        "tracking_number",
        "latest_scan_event",
        "label_ready",
        "print_label_link",
        "package_count",
        "ship_date",
        "eta_date",
        "updated_at",
    )
    list_filter = ("carrier", "status", "created_at")
    search_fields = (
        "tracking_number",
        "fedex_shipment_id",
        "freightcom_shipment_id",
        "freightcom_transaction_number",
        "order__stripe_session_id",
    )
    readonly_fields = (
        "print_label_link",
        "label_ready",
        "pickup_status",
        "pickup_window",
        "latest_scan_event",
    )
    actions = ("download_label_files", "retry_shipment_label", "sync_tracking_now")

    def get_urls(self):
        urls = super().get_urls()
        custom_urls = [
            path(
                "<uuid:shipment_id>/print-label/",
                self.admin_site.admin_view(self.print_label_view),
                name="finance_shipment_print_label",
            )
        ]
        return custom_urls + urls

    @admin.display(boolean=True, description="Label Ready")
    def label_ready(self, obj: Shipment) -> bool:
        return bool(_label_pdf_bytes(obj))

    @admin.display(description="Print Label")
    def print_label_link(self, obj: Shipment):
        if not _label_pdf_bytes(obj):
            return "-"
        url = reverse("admin:finance_shipment_print_label", args=[obj.id])
        return format_html('<a href="{}" target="_blank" rel="noreferrer">Print Label</a>', url)

    @admin.display(description="Pickup Status")
    def pickup_status(self, obj: Shipment) -> str:
        track = _track_result(obj.last_tracking_payload if isinstance(obj.last_tracking_payload, dict) else {})
        signal, when = _pickup_signal(track)
        if signal and when:
            return f"{signal} ({when.strftime('%Y-%m-%d %H:%M')})"
        if signal:
            return signal
        return "Waiting for pickup scan"

    @admin.display(description="Pickup Window")
    def pickup_window(self, obj: Shipment) -> str:
        track = _track_result(obj.last_tracking_payload if isinstance(obj.last_tracking_payload, dict) else {})
        label, when = _pickup_window_signal(track)
        if label and when:
            return f"{label}: {when.strftime('%Y-%m-%d %H:%M')}"
        if label:
            return label
        return "-"

    @admin.display(description="Latest Scan")
    def latest_scan_event(self, obj: Shipment) -> str:
        track = _track_result(obj.last_tracking_payload if isinstance(obj.last_tracking_payload, dict) else {})
        label, when = _latest_scan(track)
        if label and when:
            return f"{label} ({when.strftime('%Y-%m-%d %H:%M')})"
        if label:
            return label
        return "-"

    def print_label_view(self, request, shipment_id):
        shipment = get_object_or_404(Shipment, pk=shipment_id)
        pdf_bytes = _label_pdf_bytes(shipment)
        if not pdf_bytes:
            self.message_user(request, "No PDF label is stored for this shipment yet.", level=messages.ERROR)
            return redirect(reverse("admin:finance_shipment_change", args=[shipment.id]))

        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = f'inline; filename="{_label_filename(shipment)}"'
        return response

    @admin.action(description="Download shipment label file(s)")
    def download_label_files(self, request, queryset):
        labels: list[tuple[str, bytes]] = []
        for shipment in queryset:
            pdf_bytes = _label_pdf_bytes(shipment)
            if not pdf_bytes:
                continue
            labels.append((_label_filename(shipment), pdf_bytes))

        if not labels:
            self.message_user(request, "No PDF labels found for selected shipment(s).", level=messages.WARNING)
            return None

        if len(labels) == 1:
            filename, payload = labels[0]
            response = HttpResponse(payload, content_type="application/pdf")
            response["Content-Disposition"] = f'attachment; filename="{filename}"'
            return response

        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
            for filename, payload in labels:
                bundle.writestr(filename, payload)

        response = HttpResponse(archive.getvalue(), content_type="application/zip")
        response["Content-Disposition"] = 'attachment; filename="shipping_labels.zip"'
        return response

    @admin.action(description="Retry shipment/label creation")
    def retry_shipment_label(self, request, queryset):
        retried = 0
        failed = 0
        skipped = 0

        for shipment in queryset.select_related("order"):
            order = shipment.order
            try:
                _apply_shipping_fallback_from_captures(order)
                updated = _ensure_fedex_shipment(order)
                if updated and updated.tracking_number:
                    retried += 1
                elif updated and updated.status == Shipment.STATUS_FAILED:
                    failed += 1
                else:
                    skipped += 1
            except Exception:  # noqa: BLE001
                failed += 1

        summary = f"Retry complete. Created/updated: {retried}, failed: {failed}, no change: {skipped}."
        level = messages.SUCCESS if failed == 0 else messages.WARNING
        self.message_user(request, summary, level=level)
        return None

    @admin.action(description="Sync tracking now (bypass dashboard cache interval)")
    def sync_tracking_now(self, request, queryset):
        synced = 0
        failed = 0
        skipped = 0

        for shipment in queryset:
            if not shipment.tracking_number:
                skipped += 1
                continue
            try:
                _sync_shipment_tracking(shipment)
                synced += 1
            except Exception:  # noqa: BLE001
                failed += 1

        summary = f"Tracking sync complete. Synced: {synced}, failed: {failed}, skipped: {skipped}."
        level = messages.SUCCESS if failed == 0 else messages.WARNING
        self.message_user(request, summary, level=level)
        return None


@admin.register(StripeWebhookEvent)
class StripeWebhookEventAdmin(admin.ModelAdmin):
    list_display = ("event_id", "event_type", "livemode", "processed", "received_at", "processed_at")
    list_filter = ("event_type", "livemode", "processed", "received_at")
    search_fields = ("event_id",)
