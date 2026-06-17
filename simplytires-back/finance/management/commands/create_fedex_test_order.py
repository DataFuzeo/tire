import os
import time
import uuid
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from django.contrib.auth.models import User
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from finance.models import CustomerProfile, Order
from finance.views import _process_paid_order_for_shipment


def _to_cents(value: object, *, field_name: str) -> int:
    try:
        amount = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise CommandError(f"Invalid amount for {field_name}: {value}") from exc
    return int(amount * 100)


class Command(BaseCommand):
    help = "Create fake paid order(s) and trigger FedEx shipment flow for sandbox label/tracking testing."

    def add_arguments(self, parser):
        parser.add_argument("--count", type=int, default=1, help="Number of fake orders to create.")
        parser.add_argument("--email", default="luuytran@icloud.com", help="Customer email for generated order(s).")
        parser.add_argument("--name", default="Lu Tran", help="Customer full name.")
        parser.add_argument("--phone", default="5145714834", help="Customer phone.")
        parser.add_argument("--line1", default="20 Rue Rene-Philippe #4", help="Shipping address line 1.")
        parser.add_argument("--line2", default="", help="Shipping address line 2.")
        parser.add_argument("--city", default="Longueuil", help="Shipping city.")
        parser.add_argument("--state", default="QC", help="Shipping state/province.")
        parser.add_argument("--postal-code", default="J4R2J8", help="Shipping postal code.")
        parser.add_argument("--country", default="CA", help="Shipping country code.")
        parser.add_argument("--currency", default="cad", help="Order currency.")
        parser.add_argument("--subtotal", default="560.00", help="Subtotal before shipping/tax.")
        parser.add_argument("--shipping", default="35.00", help="Shipping amount.")
        parser.add_argument("--tax", default="89.84", help="Tax amount.")
        parser.add_argument("--qty", type=int, default=4, help="Tire quantity.")
        parser.add_argument("--tire-type", default="All Season", help="Tire type shown in emails/admin.")
        parser.add_argument("--tire-size", default="225/45R17", help="Tire size shown in emails/admin.")
        parser.add_argument(
            "--tire-description",
            default="Fictive FedEx label evaluation tire",
            help="Tire description shown in line items.",
        )
        parser.add_argument(
            "--service-type",
            default="",
            help="Optional FedEx service type override for this run (example: FEDEX_GROUND, FEDEX_2_DAY).",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Create order records only (skip FedEx shipment + tracking trigger).",
        )

    def handle(self, *args, **options):
        count = int(options["count"] or 1)
        if count < 1:
            raise CommandError("--count must be at least 1.")

        qty = int(options["qty"] or 1)
        if qty < 1:
            raise CommandError("--qty must be at least 1.")

        email = str(options["email"] or "").strip().lower()
        if not email or "@" not in email:
            raise CommandError("A valid --email is required.")

        subtotal_cents = _to_cents(options["subtotal"], field_name="subtotal")
        shipping_cents = _to_cents(options["shipping"], field_name="shipping")
        tax_cents = _to_cents(options["tax"], field_name="tax")
        total_cents = subtotal_cents + shipping_cents + tax_cents

        user = User.objects.filter(username=email).first()
        if not user:
            user = User.objects.create(username=email, email=email)
            self.stdout.write(self.style.WARNING(f"Created user: {email}"))
        elif not user.email:
            user.email = email
            user.save(update_fields=["email"])

        profile, _ = CustomerProfile.objects.get_or_create(user=user)
        if not profile.phone and options["phone"]:
            profile.phone = str(options["phone"]).strip()
            profile.save(update_fields=["phone", "updated_at"])

        service_type = str(options.get("service_type") or "").strip()
        previous_service_type = os.environ.get("FEDEX_SERVICE_TYPE")
        if service_type:
            os.environ["FEDEX_SERVICE_TYPE"] = service_type

        created_ids: list[str] = []
        try:
            for _ in range(count):
                now = timezone.now()
                suffix = uuid.uuid4().hex[:10]
                reference = f"FDX-EVAL-{suffix.upper()}"
                stripe_session_id = f"ch_test_fedex_{int(time.time())}_{suffix}"
                checkout_payload = {
                    "metadata": {
                        "order_id": reference,
                    },
                    "_capture_context": {
                        "summary": {
                            "Tire Total": f"${subtotal_cents / 100:.2f}",
                            "Shipping fees": f"${shipping_cents / 100:.2f}",
                            "Taxes": f"${tax_cents / 100:.2f}",
                            "Payment Due": f"${total_cents / 100:.2f}",
                            "tireQuantity": str(qty),
                        },
                        "product": {
                            "type": str(options["tire_type"] or "").strip(),
                            "size": str(options["tire_size"] or "").strip(),
                            "tire_set": str(options["tire_description"] or "").strip(),
                            "tireQuantity": str(qty),
                        },
                    },
                }
                line_items_payload = {
                    "data": [
                        {
                            "description": (
                                f"{options['tire_description']} - "
                                f"{options['tire_size']} ({options['tire_type']})"
                            ).strip(),
                            "quantity": qty,
                            "amount_total": subtotal_cents,
                        }
                    ]
                }

                order = Order.objects.create(
                    user=user,
                    source=Order.SOURCE_STRIPE_WEBHOOK,
                    status=Order.STATUS_PENDING,
                    stripe_event_id=f"evt_test_fedex_{suffix}",
                    stripe_session_id=stripe_session_id,
                    stripe_payment_intent_id=f"pi_test_fedex_{suffix}",
                    stripe_customer_id=f"cus_test_fedex_{suffix}",
                    widget_order_id=reference,
                    checkout_payload=checkout_payload,
                    line_items_payload=line_items_payload,
                    currency=str(options["currency"] or "cad").strip().lower() or "cad",
                    subtotal_amount_cents=subtotal_cents,
                    shipping_amount_cents=shipping_cents,
                    tax_amount_cents=tax_cents,
                    total_amount_cents=total_cents,
                    customer_email=email,
                    customer_email_normalized=email,
                    customer_name=str(options["name"] or "").strip(),
                    customer_phone=str(options["phone"] or "").strip(),
                    shipping_name=str(options["name"] or "").strip(),
                    shipping_phone=str(options["phone"] or "").strip(),
                    shipping_address_line1=str(options["line1"] or "").strip(),
                    shipping_address_line2=str(options["line2"] or "").strip(),
                    shipping_city=str(options["city"] or "").strip(),
                    shipping_state=str(options["state"] or "").strip(),
                    shipping_postal_code=str(options["postal_code"] or "").strip(),
                    shipping_country=str(options["country"] or "").strip().upper(),
                    paid_at=now,
                )
                created_ids.append(str(order.id))

                if not options["dry_run"]:
                    _process_paid_order_for_shipment(
                        order,
                        event_type="manual.fedex.test_order",
                        event_payload={
                            "source": "management_command",
                            "order_reference": reference,
                            "stripe_session_id": stripe_session_id,
                        },
                    )
                    order.refresh_from_db()
                    shipment = getattr(order, "shipment", None)
                    self.stdout.write(
                        self.style.SUCCESS(
                            "Created order "
                            f"{order.id} | status={order.status} | "
                            f"tracking={getattr(shipment, 'tracking_number', '') or '-'}"
                        )
                    )
                else:
                    self.stdout.write(self.style.SUCCESS(f"Created order {order.id} (dry-run, FedEx not called)."))
        finally:
            if service_type:
                if previous_service_type is None:
                    os.environ.pop("FEDEX_SERVICE_TYPE", None)
                else:
                    os.environ["FEDEX_SERVICE_TYPE"] = previous_service_type

        self.stdout.write(self.style.SUCCESS(f"Done. Created {len(created_ids)} order(s). IDs: {', '.join(created_ids)}"))
