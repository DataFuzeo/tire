import hmac
import json
import os
import gzip
import re
import base64
import logging
import threading
from html import escape as html_escape
from datetime import datetime, timedelta, timezone as dt_timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import hashlib
import time
import urllib.error
import urllib.parse
import urllib.request

from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.mail import EmailMessage
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError
from django.db.models import Q
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.authtoken.models import Token
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import (
    CheckoutCapture,
    CustomerProfile,
    FinanceApplication,
    Order,
    Shipment,
    ShippingProviderSettings,
    StripeWebhookEvent,
)
from .serializers import (
    AccountPasswordSetupSerializer,
    ContractSignSerializer,
    FinanceApplicationSerializer,
    FinanceCaptureSerializer,
    FinanceContactCheckSerializer,
    FinanceProfileSerializer,
    IbvUpdateSerializer,
    LoanOverviewSerializer,
    OrderOverviewSerializer,
    LoginSerializer,
    ShippingEstimateSerializer,
    SignupSerializer,
    StaffDecisionSerializer,
    UserSerializer,
)

logger = logging.getLogger(__name__)


def _normalize_email(value: str | None) -> str:
    return (value or "").strip().lower()


def _normalize_phone(value: str | None) -> str:
    return "".join(ch for ch in str(value or "") if ch.isdigit())


def _user_by_phone(phone: str) -> User | None:
    normalized = _normalize_phone(phone)
    if not normalized:
        return None

    for profile in CustomerProfile.objects.exclude(phone="").select_related("user"):
        if _normalize_phone(profile.phone) == normalized:
            return profile.user
    return None


def _first_non_empty(*values: str | None) -> str:
    for value in values:
        if value and str(value).strip():
            return str(value).strip()
    return ""


def _extract_candidate(form_fields: dict, keys: tuple[str, ...]) -> str:
    if not isinstance(form_fields, dict):
        return ""

    normalized_targets = {_normalize_key(key) for key in keys if key}
    normalized = {str(k).strip().lower(): v for k, v in form_fields.items()}
    for key, value in normalized.items():
        normalized_key = _normalize_key(key)
        if normalized_key not in normalized_targets:
            continue
        if value is None:
            continue
        if isinstance(value, list):
            value = value[0] if value else ""
        text = str(value).strip()
        if text:
            return text

    for key, value in normalized.items():
        normalized_key = _normalize_key(key)
        if not any(target and target in normalized_key for target in normalized_targets):
            continue
        if value is None:
            continue
        if isinstance(value, list):
            value = value[0] if value else ""
        text = str(value).strip()
        if text:
            return text

    return ""


def _first_value_matching(form_fields: dict, predicate) -> str:
    if not isinstance(form_fields, dict):
        return ""

    for value in form_fields.values():
        values = value if isinstance(value, list) else [value]
        for item in values:
            text = str(item or "").strip()
            if not text:
                continue
            if predicate(text):
                return text

    return ""


def _is_email_like(value: str) -> bool:
    return bool(re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", value.strip()))


def _is_phone_like(value: str) -> bool:
    digits = _normalize_phone(value)
    return 10 <= len(digits) <= 15


def _extract_email_from_capture(form_fields: dict) -> str:
    from_keys = _extract_candidate(form_fields, ("email", "email address", "courriel"))
    if from_keys and _is_email_like(from_keys):
        return from_keys.strip()
    return _first_value_matching(form_fields, _is_email_like)


def _extract_phone_from_capture(form_fields: dict) -> str:
    from_keys = _extract_candidate(form_fields, ("phone", "phone number", "telephone", "tel", "mobile"))
    if from_keys and _is_phone_like(from_keys):
        return from_keys.strip()
    return _first_value_matching(form_fields, _is_phone_like)


def _extract_contact_from_capture(form_fields: dict) -> dict[str, str]:
    email = _extract_email_from_capture(form_fields)
    first_name = _extract_candidate(form_fields, ("first name", "firstname", "prenom", "prenom"))
    last_name = _extract_candidate(form_fields, ("last name", "lastname", "nom"))
    phone = _extract_phone_from_capture(form_fields)
    address = _extract_candidate(form_fields, ("address", "adresse"))
    return {
        "email": email,
        "first_name": first_name,
        "last_name": last_name,
        "phone": phone,
        "address": address,
    }


def _normalize_capture_payload(data: dict) -> tuple[dict, dict, str, dict, dict, dict, dict]:
    form_fields = data.get("formFields", {})
    contact = _extract_contact_from_capture(form_fields)
    email_normalized = _normalize_email(contact["email"])

    checkout = data.get("checkout", {})
    if not isinstance(checkout, dict):
        checkout = {}

    summary = data.get("summary", {})
    if not isinstance(summary, dict):
        summary = {}
    product = data.get("product", {})
    if not isinstance(product, dict):
        product = {}
    pricing = data.get("pricing", {})
    if not isinstance(pricing, dict):
        pricing = {}

    checkout_qty = _safe_int(checkout.get("tireQuantity")) or 0
    if checkout_qty > 0:
        summary.setdefault("tireQuantity", str(checkout_qty))
        product.setdefault("tireQuantity", str(checkout_qty))
        pricing.setdefault("tireQuantity", checkout_qty)

    if checkout:
        summary.setdefault("checkoutContext", json.dumps(checkout))
        product.setdefault("checkoutContext", json.dumps(checkout))

    return form_fields, contact, email_normalized, checkout, summary, product, pricing


def _resolve_capture_user(request, email_normalized: str, phone: str) -> User | None:
    linked_user = request.user if request.user.is_authenticated else None
    if not linked_user and email_normalized:
        linked_user = User.objects.filter(username=email_normalized).first()
    if not linked_user and phone:
        linked_user = _user_by_phone(phone)
    return linked_user


def _link_guest_finance_to_user(user: User) -> None:
    email = _normalize_email(user.email)
    if not email:
        return

    FinanceApplication.objects.filter(
        user__isnull=True,
        applicant_email_normalized=email,
    ).update(user=user)


def _link_guest_orders_to_user(user: User) -> None:
    email = _normalize_email(user.email)
    if not email:
        return

    Order.objects.filter(
        user__isnull=True,
        customer_email_normalized=email,
    ).update(user=user)


def _application_token_from_request(request) -> str:
    return (
        str(request.headers.get("X-Application-Token") or "").strip()
        or str(request.query_params.get("t") or "").strip()
        or str(request.data.get("publicToken") or "").strip()
    )


def _can_access_application(request, application: FinanceApplication) -> bool:
    user = request.user
    if getattr(user, "is_authenticated", False):
        if user.is_staff or user.is_superuser:
            return True
        if application.user_id and application.user_id == user.id:
            return True

    token = _application_token_from_request(request)
    if token and str(application.public_token) == token:
        return True

    return False


def _find_application_or_404(request, application_id: str) -> FinanceApplication | None:
    application = FinanceApplication.objects.filter(id=application_id).first()
    if not application:
        return None
    if not _can_access_application(request, application):
        return None
    return application


def _remote_ip(request) -> str:
    forwarded = request.headers.get("X-Forwarded-For")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR", "")


def _setting(name: str, default: str = "") -> str:
    value = getattr(settings, name, None)
    if value is None:
        value = os.getenv(name, default)
    return str(value).strip()


def _normalized_shipping_provider(value: str) -> str:
    normalized = "".join(ch for ch in str(value or "").strip().lower() if ch.isalnum() or ch in {"-", "_"})
    if normalized in {"freightcom", "freight-com", "freight_com"}:
        return ShippingProviderSettings.PROVIDER_FREIGHTCOM
    return ShippingProviderSettings.PROVIDER_FEDEX


def _active_shipping_provider() -> str:
    env_value = _setting("SHIPPING_PROVIDER", "")
    if env_value:
        return _normalized_shipping_provider(env_value)

    try:
        configured = (
            ShippingProviderSettings.objects.order_by("-updated_at")
            .values_list("active_provider", flat=True)
            .first()
        )
        if configured:
            return _normalized_shipping_provider(configured)
    except Exception:  # noqa: BLE001
        pass
    return ShippingProviderSettings.PROVIDER_FEDEX


def _integration_token_valid(request) -> bool:
    expected = _setting("LENDSTACK_INTEGRATION_TOKEN") or _setting("FIXED_API_TOKEN")
    if not expected:
        return False

    presented = (
        str(request.headers.get("X-API-KEY") or "").strip()
        or str(request.headers.get("Authorization") or "").replace("Token ", "").replace("Bearer ", "").strip()
        or str(request.query_params.get("api_key") or "").strip()
    )
    return bool(presented and hmac.compare_digest(expected, presented))


def _decode_response_bytes(raw: bytes, content_encoding: str = "") -> str:
    payload = raw or b""
    encoding = (content_encoding or "").strip().lower()

    if payload and "gzip" in encoding:
        try:
            payload = gzip.decompress(payload)
        except OSError:
            pass

    for charset in ("utf-8", "latin-1"):
        try:
            return payload.decode(charset)
        except UnicodeDecodeError:
            continue
    return payload.decode("utf-8", errors="replace")


def _post_json(url: str, payload: dict, headers: dict[str, str] | None = None) -> tuple[int, dict]:
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=body, method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("Accept", "application/json")
    for key, value in (headers or {}).items():
        if value:
            req.add_header(key, value)

    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            status_code = response.getcode() or 200
            raw = _decode_response_bytes(
                response.read(),
                str(response.headers.get("Content-Encoding") or ""),
            )
            parsed = json.loads(raw) if raw else {}
            return status_code, parsed if isinstance(parsed, dict) else {"raw": parsed}
    except urllib.error.HTTPError as exc:
        content_encoding = str(exc.headers.get("Content-Encoding") or "") if exc.headers else ""
        raw = _decode_response_bytes(exc.read() if exc.fp else b"", content_encoding)
        try:
            parsed = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            parsed = {"detail": raw or str(exc)}
        return exc.code, parsed if isinstance(parsed, dict) else {"raw": parsed}
    except Exception as exc:  # noqa: BLE001
        return 0, {"detail": str(exc)}


def _get_json(url: str, headers: dict[str, str] | None = None) -> tuple[int, dict]:
    req = urllib.request.Request(url, method="GET")
    req.add_header("Accept", "application/json")
    for key, value in (headers or {}).items():
        if value:
            req.add_header(key, value)

    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            status_code = response.getcode() or 200
            raw = _decode_response_bytes(
                response.read(),
                str(response.headers.get("Content-Encoding") or ""),
            )
            parsed = json.loads(raw) if raw else {}
            return status_code, parsed if isinstance(parsed, dict) else {"raw": parsed}
    except urllib.error.HTTPError as exc:
        content_encoding = str(exc.headers.get("Content-Encoding") or "") if exc.headers else ""
        raw = _decode_response_bytes(exc.read() if exc.fp else b"", content_encoding)
        try:
            parsed = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            parsed = {"detail": raw or str(exc)}
        return exc.code, parsed if isinstance(parsed, dict) else {"raw": parsed}
    except Exception as exc:  # noqa: BLE001
        return 0, {"detail": str(exc)}


def _request_json(
    method: str,
    url: str,
    *,
    payload: dict | None = None,
    headers: dict[str, str] | None = None,
    timeout: int = 20,
) -> tuple[int, object]:
    request_data = None
    if payload is not None:
        request_data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=request_data, method=method.upper())
    req.add_header("Accept", "application/json")
    if payload is not None:
        req.add_header("Content-Type", "application/json")
    for key, value in (headers or {}).items():
        if value:
            req.add_header(key, value)

    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            code = response.getcode() or 200
            raw = _decode_response_bytes(
                response.read(),
                str(response.headers.get("Content-Encoding") or ""),
            )
            return code, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        content_encoding = str(exc.headers.get("Content-Encoding") or "") if exc.headers else ""
        raw = _decode_response_bytes(exc.read() if exc.fp else b"", content_encoding)
        try:
            parsed = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            parsed = {"detail": raw or str(exc)}
        return exc.code, parsed
    except Exception as exc:  # noqa: BLE001
        return 0, {"detail": str(exc)}


def _fetch_binary(url: str, headers: dict[str, str] | None = None, timeout: int = 20) -> tuple[int, bytes, str]:
    req = urllib.request.Request(url, method="GET")
    for key, value in (headers or {}).items():
        if value:
            req.add_header(key, value)

    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            code = response.getcode() or 200
            content_type = str(response.headers.get("Content-Type") or "")
            payload = response.read() or b""
            return code, payload, content_type
    except urllib.error.HTTPError as exc:
        code = exc.code
        content_type = str(exc.headers.get("Content-Type") or "") if exc.headers else ""
        payload = exc.read() if exc.fp else b""
        return code, payload or b"", content_type
    except Exception:  # noqa: BLE001
        return 0, b"", ""


def _normalize_key(value: str) -> str:
    return "".join(ch for ch in str(value).lower() if ch.isalnum())


def _find_first_value(payload: object, normalized_keys: set[str]) -> str:
    if payload is None:
        return ""
    if isinstance(payload, dict):
        for key, value in payload.items():
            if _normalize_key(str(key)) in normalized_keys:
                text = str(value or "").strip()
                if text:
                    return text
            found = _find_first_value(value, normalized_keys)
            if found:
                return found
    elif isinstance(payload, list):
        for item in payload:
            found = _find_first_value(item, normalized_keys)
            if found:
                return found
    return ""


def _extract_lendstack_result_payload(payload: dict) -> dict:
    if not isinstance(payload, dict):
        return {}
    candidates = [
        payload.get("result"),
        payload.get("result_payload"),
        payload.get("payload"),
        payload.get("data"),
    ]
    for candidate in candidates:
        if isinstance(candidate, dict):
            return candidate
    return {}


def _merge_lendstack_result_into_ibv(application: FinanceApplication, payload: dict) -> bool:
    result_payload = _extract_lendstack_result_payload(payload)
    if not result_payload:
        return False

    current = application.ibv_payload if isinstance(application.ibv_payload, dict) else {}
    merged = dict(current)
    merged.update(result_payload)
    application.ibv_payload = merged

    candidate_login_id = _find_first_value(
        result_payload,
        {"loginid", "providerloginid"},
    )
    if candidate_login_id:
        application.flinks_login_id = candidate_login_id

    status_value = _find_first_value(
        payload,
        {"status", "syncstatus"},
    ).lower()
    if status_value in {"completed", "success", "approved", "done"}:
        application.status = FinanceApplication.STATUS_IBV_COMPLETED
        if not application.ibv_completed_at:
            application.ibv_completed_at = timezone.now()

    return True


def _has_banking_fields(payload: dict) -> bool:
    if not isinstance(payload, dict):
        return False
    account = _find_first_value(payload, {"accountnumber", "acctnumber"})
    institution = _find_first_value(payload, {"institutionnumber"})
    transit = _find_first_value(payload, {"transitnumber", "branchnumber", "routingnumber"})
    return bool(account and (institution or transit))


def _to_two_decimal_amount(value: object) -> str:
    if value is None:
        return "0.00"
    try:
        decimal_value = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError, TypeError):
        return "0.00"
    return format(decimal_value, "f")


_FEDEX_TOKEN_CACHE = {
    "token": "",
    "expires_at": 0.0,
    "scope": "",
    "track_token": "",
    "track_expires_at": 0.0,
    "track_scope": "",
}

_SHIPPING_ESTIMATE_CACHE: dict[str, tuple[float, dict]] = {}
_SHIPPING_ESTIMATE_CACHE_LOCK = threading.Lock()
_SHIPPING_ESTIMATE_CACHE_TTL_SECONDS = 5 * 60
_SHIPPING_ESTIMATE_CACHE_FALLBACK_TTL_SECONDS = 60
_FREIGHTCOM_PAYMENT_METHOD_CACHE = {"value": "", "expires_at": 0.0}


def _safe_int(value: object) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _safe_float(value: object, fallback: float) -> float:
    try:
        parsed = float(value)
        if parsed > 0:
            return parsed
    except (TypeError, ValueError):
        pass
    return fallback


def _clamp_float(value: float, minimum: float, maximum: float) -> float:
    return max(minimum, min(value, maximum))


def _normalize_state_code(value: str) -> str:
    token = "".join(ch for ch in str(value or "").upper() if ch.isalpha())
    if not token:
        return ""
    return token[:2] if len(token) > 2 else token


def _normalize_postal(value: str) -> str:
    return "".join(ch for ch in str(value or "").upper() if ch.isalnum())


def _shipping_zone_surcharge(country: str, state: str, postal_code: str) -> float:
    normalized_country = _normalize_country(country, "CA")
    normalized_state = _normalize_state_code(state)
    normalized_postal = _normalize_postal(postal_code)

    if normalized_country == "US":
        return _safe_float(_setting("SHIPPING_ESTIMATE_US_SURCHARGE_CAD", "18"), 18.0)
    if normalized_country not in {"CA", "CAN"}:
        return _safe_float(_setting("SHIPPING_ESTIMATE_INTL_SURCHARGE_CAD", "26"), 26.0)

    province_surcharge = {
        "QC": 0.0,
        "ON": 2.0,
        "NB": 4.0,
        "NS": 5.0,
        "PE": 5.0,
        "NL": 8.0,
        "MB": 6.0,
        "SK": 7.0,
        "AB": 7.0,
        "BC": 10.0,
        "YT": 18.0,
        "NT": 20.0,
        "NU": 26.0,
    }
    if normalized_state in province_surcharge:
        return province_surcharge[normalized_state]

    first = normalized_postal[:1]
    first_letter_surcharge = {
        "G": 0.0,
        "H": 0.0,
        "J": 0.0,
        "K": 2.0,
        "L": 2.0,
        "M": 2.0,
        "N": 3.0,
        "P": 5.0,
        "A": 8.0,
        "B": 5.0,
        "C": 6.0,
        "E": 6.0,
        "R": 6.0,
        "S": 7.0,
        "T": 7.0,
        "V": 10.0,
        "X": 20.0,
        "Y": 18.0,
    }
    return first_letter_surcharge.get(first, 6.0)


def _estimate_shipping_fee_cad(
    *,
    tire_quantity: int,
    country: str,
    state: str,
    postal_code: str,
) -> tuple[float, dict]:
    base_fee = _safe_float(_setting("SHIPPING_ESTIMATE_BASE_CAD", "20"), 20.0)
    per_tire_fee = _safe_float(_setting("SHIPPING_ESTIMATE_PER_TIRE_CAD", "3.75"), 3.75)
    rural_surcharge = _safe_float(_setting("SHIPPING_ESTIMATE_RURAL_SURCHARGE_CAD", "4.5"), 4.5)
    minimum_fee = _safe_float(_setting("SHIPPING_ESTIMATE_MIN_CAD", "18"), 18.0)
    maximum_fee = _safe_float(_setting("SHIPPING_ESTIMATE_MAX_CAD", "180"), 180.0)

    qty = max(1, int(tire_quantity or 1))
    normalized_country = _normalize_country(country, "CA")
    normalized_postal = _normalize_postal(postal_code)

    zone = _shipping_zone_surcharge(normalized_country, state, normalized_postal)
    is_rural = False
    if normalized_country == "CA" and len(normalized_postal) >= 2 and normalized_postal[1] == "0":
        is_rural = True
    if normalized_country == "US" and len(normalized_postal) >= 3 and normalized_postal[:3] in {"995", "996", "997", "998", "999"}:
        is_rural = True

    total = base_fee + per_tire_fee * qty + zone + (rural_surcharge if is_rural else 0.0)
    clamped_total = _clamp_float(round(total, 2), minimum_fee, maximum_fee)
    breakdown = {
        "base_fee": round(base_fee, 2),
        "per_tire_fee": round(per_tire_fee, 2),
        "tire_quantity": qty,
        "zone_surcharge": round(zone, 2),
        "rural_surcharge": round(rural_surcharge if is_rural else 0.0, 2),
        "country": normalized_country,
        "postal_code": normalized_postal,
        "minimum_fee": round(minimum_fee, 2),
        "maximum_fee": round(maximum_fee, 2),
    }
    return clamped_total, breakdown


def _parse_float_any(value: object) -> float | None:
    if value is None:
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    if not parsed == parsed:  # NaN guard
        return None
    return parsed


def _extract_amount_currency(value: object) -> tuple[float | None, str]:
    if isinstance(value, dict):
        amount = _parse_float_any(value.get("amount"))
        currency = str(value.get("currency") or "").upper()
        return amount, currency
    if isinstance(value, (int, float, str)):
        amount = _parse_float_any(value)
        return amount, ""
    return None, ""


def _extract_rate_amount_from_detail(detail: dict) -> tuple[float | None, str]:
    if not isinstance(detail, dict):
        return None, ""

    ranked_money_keys = [
        "totalNetChargeWithDutiesAndTaxes",
        "totalNetCharge",
        "totalNetFedExCharge",
        "totalBaseCharge",
    ]

    sources: list[dict] = [detail]
    rated_shipment_details = detail.get("ratedShipmentDetails")
    if isinstance(rated_shipment_details, list):
        for rated in rated_shipment_details:
            if not isinstance(rated, dict):
                continue
            sources.append(rated)
            shipment_rate_detail = rated.get("shipmentRateDetail")
            if isinstance(shipment_rate_detail, dict):
                sources.append(shipment_rate_detail)

    for source in sources:
        for key in ranked_money_keys:
            amount, currency = _extract_amount_currency(source.get(key))
            if amount is not None and amount >= 0:
                return round(amount, 2), currency
    return None, ""


def _extract_fedex_rate_quotes(payload: dict) -> list[dict]:
    if not isinstance(payload, dict):
        return []

    output = payload.get("output") if isinstance(payload.get("output"), dict) else {}
    details = output.get("rateReplyDetails")
    if not isinstance(details, list):
        return []

    quotes: list[dict] = []
    for detail in details:
        if not isinstance(detail, dict):
            continue
        amount, currency = _extract_rate_amount_from_detail(detail)
        if amount is None:
            continue
        service_type = str(detail.get("serviceType") or "").strip()
        delivery_date = _find_first_value(
            detail,
            {
                "deliverydate",
                "deliverytimestamp",
                "deliverydatestamp",
                "commitdate",
                "commitdatetime",
                "estimateddeliverydate",
                "transittime",
            },
        )
        quotes.append(
            {
                "serviceType": service_type,
                "amount": amount,
                "currency": currency,
                "delivery": delivery_date,
                "raw": detail,
            }
        )
    return quotes


def _preferred_rate_quote(quotes: list[dict], preferred_service: str) -> dict | None:
    if not quotes:
        return None

    preferred = str(preferred_service or "").strip().upper()
    if preferred:
        for quote in quotes:
            if str(quote.get("serviceType") or "").strip().upper() == preferred:
                return quote

    sorted_quotes = sorted(
        [quote for quote in quotes if _parse_float_any(quote.get("amount")) is not None],
        key=lambda quote: float(quote.get("amount")),
    )
    return sorted_quotes[0] if sorted_quotes else None


def _parse_tire_size_components(raw_size: str) -> tuple[int, int, int, str]:
    text = str(raw_size or "").strip().upper()
    if not text:
        return 0, 0, 0, ""

    match = re.search(r"\b(?:(LT|P|ST)\s*)?(\d{3})\s*/\s*(\d{2})\s*(?:ZR|R)\s*(\d{2})\b", text)
    if not match:
        return 0, 0, 0, ""

    prefix = str(match.group(1) or "").upper()
    width_mm = _safe_int(match.group(2)) or 0
    aspect_ratio = _safe_int(match.group(3)) or 0
    rim_in = _safe_int(match.group(4)) or 0

    if width_mm < 135 or width_mm > 405:
        return 0, 0, 0, ""
    if aspect_ratio < 25 or aspect_ratio > 95:
        return 0, 0, 0, ""
    if rim_in < 10 or rim_in > 26:
        return 0, 0, 0, ""
    return width_mm, aspect_ratio, rim_in, prefix


def _tire_weight_multiplier(tire_size: str, tire_description: str) -> float:
    text = f"{tire_size} {tire_description}".lower()
    multiplier = 1.0

    if re.search(r"\b(lt|load range|10 ply|e load|truck|suv|all terrain|a/t|mud|m/t|off road)\b", text):
        multiplier += 0.18
    if re.search(r"\b(winter|snow|runflat|run flat)\b", text):
        multiplier += 0.08

    return _clamp_float(multiplier, 1.0, 1.35)


def _fedex_package_profile(*, tire_size: str = "", tire_description: str = "") -> dict[str, float | int]:
    default_weight_kg = max(0.5, round(_safe_float(_setting("FEDEX_DEFAULT_ITEM_WEIGHT_KG", "11"), 11.0), 2))
    default_length_cm = max(1, int(round(_safe_float(_setting("FEDEX_DEFAULT_PACKAGE_LENGTH_CM", "66"), 66))))
    default_width_cm = max(1, int(round(_safe_float(_setting("FEDEX_DEFAULT_PACKAGE_WIDTH_CM", "66"), 66))))
    default_height_cm = max(1, int(round(_safe_float(_setting("FEDEX_DEFAULT_PACKAGE_HEIGHT_CM", "30"), 30))))

    width_mm, aspect_ratio, rim_in, prefix = _parse_tire_size_components(tire_size)
    if width_mm <= 0 or aspect_ratio <= 0 or rim_in <= 0:
        return {
            "weight_kg": default_weight_kg,
            "length_cm": default_length_cm,
            "width_cm": default_width_cm,
            "height_cm": default_height_cm,
        }

    sidewall_in = (width_mm * (aspect_ratio / 100.0)) / 25.4
    overall_diameter_in = rim_in + (2.0 * sidewall_in)
    section_width_in = width_mm / 25.4

    multiplier = _tire_weight_multiplier(f"{prefix}{width_mm}/{aspect_ratio}R{rim_in}", tire_description)
    estimated_weight_kg = (0.6 * overall_diameter_in + 0.8 * section_width_in - 11.0) * multiplier
    weight_kg = round(_clamp_float(estimated_weight_kg, 7.5, 32.0), 2)

    diameter_cm = overall_diameter_in * 2.54
    section_width_cm = section_width_in * 2.54
    # FedEx account-rated tire shipments are often billed as a non-boxed circular item.
    # A moderated dimensional model keeps size influence without over-inflating DIM weight.
    length_cm = int(round(_clamp_float(diameter_cm - 10.0, 60.0, 69.0)))
    width_cm = int(round(_clamp_float(diameter_cm - 10.0, 60.0, 69.0)))

    if section_width_cm < 27.0:
        height_cm = 26
    elif section_width_cm < 29.0:
        height_cm = 28
    else:
        height_cm = 29

    return {
        "weight_kg": weight_kg,
        "length_cm": max(1, length_cm),
        "width_cm": max(1, width_cm),
        "height_cm": max(1, height_cm),
    }


def _fedex_rate_payload(
    *,
    tire_quantity: int,
    country: str,
    state: str,
    postal_code: str,
    city: str,
    tire_size: str = "",
    tire_description: str = "",
) -> dict:
    account_number = _setting("FEDEX_ACCOUNT_NUMBER")
    if not account_number:
        return {}

    quantity = max(1, int(tire_quantity or 1))
    package_profile = _fedex_package_profile(tire_size=tire_size, tire_description=tire_description)
    per_package_weight = float(package_profile.get("weight_kg") or 0.0)
    length = int(package_profile.get("length_cm") or 1)
    width = int(package_profile.get("width_cm") or 1)
    height = int(package_profile.get("height_cm") or 1)

    recipient_country = _normalize_country(country or "CA")
    recipient_state = _normalize_state_code(state)
    recipient_postal = _normalize_postal(postal_code)
    recipient_city = str(city or "").strip() or "Unknown"

    package_line_items: list[dict] = []
    for sequence in range(1, quantity + 1):
        package_line_items.append(
            {
                "sequenceNumber": sequence,
                "groupPackageCount": 1,
                "weight": {
                    "units": _setting("FEDEX_WEIGHT_UNITS", "KG"),
                    "value": per_package_weight,
                },
                "dimensions": {
                    "length": length,
                    "width": width,
                    "height": height,
                    "units": _setting("FEDEX_DIMENSION_UNITS", "CM"),
                },
            }
        )

    requested_shipment = {
        "shipDatestamp": timezone.localdate().isoformat(),
        "pickupType": _setting("FEDEX_PICKUP_TYPE", "USE_SCHEDULED_PICKUP"),
        "packagingType": _setting("FEDEX_PACKAGING_TYPE", "YOUR_PACKAGING"),
        "shipper": {
            "address": {
                "postalCode": _setting("FEDEX_SHIPPER_POSTAL_CODE"),
                "countryCode": _normalize_country(_setting("FEDEX_SHIPPER_COUNTRY", "CA")),
            }
        },
        "recipient": {
            "address": {
                "postalCode": recipient_postal,
                "countryCode": recipient_country,
                "stateOrProvinceCode": recipient_state,
                "city": recipient_city,
            }
        },
        "rateRequestType": ["ACCOUNT"],
        "totalPackageCount": quantity,
        "requestedPackageLineItems": package_line_items,
    }

    service_type = _setting("FEDEX_SERVICE_TYPE", "FEDEX_GROUND")
    if service_type:
        requested_shipment["serviceType"] = service_type

    payload = {
        "accountNumber": {"value": account_number},
        "requestedShipment": requested_shipment,
        "returnTransitTimes": True,
    }

    carrier_codes = [
        code.strip().upper()
        for code in _setting("FEDEX_RATE_CARRIER_CODES", "").split(",")
        if code.strip()
    ]
    if carrier_codes:
        payload["carrierCodes"] = carrier_codes

    currency_code = _setting("FEDEX_RATE_PREFERRED_CURRENCY", "CAD").upper()
    if currency_code:
        payload["preferredCurrency"] = currency_code

    return payload


def _normalize_country(value: str, default: str = "CA") -> str:
    raw = str(value or "").strip()
    if not raw:
        return default

    normalized = _normalize_key(raw)
    country_aliases = {
        "ca": "CA",
        "can": "CA",
        "canada": "CA",
        "us": "US",
        "usa": "US",
        "unitedstates": "US",
        "unitedstatesofamerica": "US",
    }
    if normalized in country_aliases:
        return country_aliases[normalized]

    country = raw.upper()
    if len(country) in {2, 3}:
        return country
    return default


def _parse_timestamp(value: object) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        try:
            return datetime.fromtimestamp(float(value), tz=dt_timezone.utc)
        except (ValueError, OSError, OverflowError):
            return None
    if isinstance(value, str) and value.strip():
        raw = value.strip()
        normalized = raw.replace("Z", "+00:00")
        try:
            parsed = datetime.fromisoformat(normalized)
            if parsed.tzinfo is None:
                return parsed.replace(tzinfo=dt_timezone.utc)
            return parsed.astimezone(dt_timezone.utc)
        except ValueError:
            return None
    return None


def _build_tracking_url(tracking_number: str) -> str:
    clean = str(tracking_number or "").strip()
    if not clean:
        return ""
    query = urllib.parse.urlencode({"tracknumbers": clean})
    return f"https://www.fedex.com/fedextrack/?{query}"


def _freightcom_api_url(path: str) -> str:
    base = _setting("FREIGHTCOM_BASE_URL", "https://external-api.freightcom.com").rstrip("/")
    suffix = path if str(path).startswith("/") else f"/{path}"
    return f"{base}{suffix}"


def _shipping_estimate_cache_key(
    *,
    provider: str,
    tire_quantity: int,
    sub_total: float,
    tax_total: float,
    tire_size: str,
    tire_description: str,
    shipping_country: str,
    shipping_state: str,
    shipping_postal_code: str,
    shipping_city: str,
    preferred_service: str,
    finance_markup: float,
    finance_per_tire: float,
    allow_fallback: bool,
) -> str:
    payload = {
        "allow_fallback": bool(allow_fallback),
        "finance_markup": round(float(finance_markup or 0.0), 4),
        "finance_per_tire": round(float(finance_per_tire or 0.0), 4),
        "preferred_service": str(preferred_service or "").strip().lower(),
        "provider": str(provider or "").strip().lower(),
        "shipping_city": str(shipping_city or "").strip().lower(),
        "shipping_country": str(shipping_country or "").strip().upper(),
        "shipping_postal_code": _normalize_postal(shipping_postal_code),
        "shipping_state": _normalize_state_code(shipping_state),
        "sub_total": round(max(0.0, float(sub_total or 0.0)), 2),
        "tax_total": round(max(0.0, float(tax_total or 0.0)), 2),
        "tire_description": str(tire_description or "").strip().lower(),
        "tire_quantity": max(1, int(tire_quantity or 1)),
        "tire_size": str(tire_size or "").strip().lower(),
    }
    return json.dumps(payload, sort_keys=True, separators=(",", ":"))


def _shipping_estimate_cache_get(cache_key: str) -> dict | None:
    now = time.monotonic()
    with _SHIPPING_ESTIMATE_CACHE_LOCK:
        entry = _SHIPPING_ESTIMATE_CACHE.get(cache_key)
        if not entry:
            return None

        expires_at, payload = entry
        if expires_at <= now:
            _SHIPPING_ESTIMATE_CACHE.pop(cache_key, None)
            return None
        return dict(payload)


def _shipping_estimate_cache_set(cache_key: str, payload: dict, *, ttl_seconds: int = _SHIPPING_ESTIMATE_CACHE_TTL_SECONDS) -> None:
    expires_at = time.monotonic() + max(1, int(ttl_seconds))
    with _SHIPPING_ESTIMATE_CACHE_LOCK:
        _SHIPPING_ESTIMATE_CACHE[cache_key] = (expires_at, dict(payload))


def _freightcom_authorization_header() -> str:
    api_key = _setting("FREIGHTCOM_API_KEY")
    if not api_key:
        return ""
    prefix = str(_setting("FREIGHTCOM_AUTH_PREFIX", "")).strip()
    return f"{prefix} {api_key}".strip() if prefix else api_key


def _freightcom_headers() -> dict[str, str]:
    auth_header = _freightcom_authorization_header()
    if not auth_header:
        return {}
    return {"Authorization": auth_header}


def _freightcom_get_json(path: str) -> tuple[int, object]:
    headers = _freightcom_headers()
    if not headers:
        return 0, {"detail": "Freightcom API key is not configured."}
    return _request_json("GET", _freightcom_api_url(path), headers=headers)


def _freightcom_post_json(path: str, payload: dict) -> tuple[int, object]:
    headers = _freightcom_headers()
    if not headers:
        return 0, {"detail": "Freightcom API key is not configured."}
    return _request_json("POST", _freightcom_api_url(path), payload=payload, headers=headers)


def _freightcom_money_to_amount(value: object) -> tuple[float | None, str]:
    if not isinstance(value, dict):
        return None, ""
    currency = str(value.get("currency") or "").strip().upper()
    cents = _parse_float_any(value.get("value"))
    if cents is None:
        return None, currency
    return round(cents / 100.0, 2), currency


def _freightcom_extract_rate_quotes(payload: object) -> list[dict]:
    data = payload if isinstance(payload, dict) else {}
    rates = data.get("rates")
    if not isinstance(rates, list):
        return []

    quotes: list[dict] = []
    for rate in rates:
        if not isinstance(rate, dict):
            continue
        amount, currency = _freightcom_money_to_amount(rate.get("total"))
        if amount is None:
            continue
        quotes.append(
            {
                "serviceId": str(rate.get("service_id") or "").strip(),
                "serviceType": str(rate.get("service_name") or "").strip(),
                "carrierName": str(rate.get("carrier_name") or "").strip(),
                "amount": amount,
                "currency": currency,
                "delivery": str(rate.get("estimated_delivery_time") or "").strip(),
                "raw": rate,
            }
        )
    return quotes


def _preferred_freightcom_rate_quote(quotes: list[dict], preferred_service_id: str) -> dict | None:
    if not quotes:
        return None
    preferred = str(preferred_service_id or "").strip().lower()
    if preferred:
        for quote in quotes:
            if str(quote.get("serviceId") or "").strip().lower() == preferred:
                return quote

    sorted_quotes = sorted(
        [quote for quote in quotes if _parse_float_any(quote.get("amount")) is not None],
        key=lambda quote: float(quote.get("amount")),
    )
    return sorted_quotes[0] if sorted_quotes else None


def _freightcom_date_parts(when: datetime | None = None) -> dict[str, int]:
    value = when or timezone.localtime(timezone.now())
    return {"year": int(value.year), "month": int(value.month), "day": int(value.day)}


def _freightcom_time_parts(hour_default: int, minute_default: int = 0, *, env_prefix: str = "") -> dict[str, int]:
    hour_key = f"{env_prefix}_HOUR" if env_prefix else ""
    minute_key = f"{env_prefix}_MINUTE" if env_prefix else ""
    hour = _safe_int(_setting(hour_key, str(hour_default))) if hour_key else hour_default
    minute = _safe_int(_setting(minute_key, str(minute_default))) if minute_key else minute_default
    return {
        "hour": int(_clamp_float(float(hour or hour_default), 0, 23)),
        "minute": int(_clamp_float(float(minute or minute_default), 0, 59)),
    }


def _freightcom_poll_rate_result(request_id: str, *, attempts: int = 8, delay_seconds: float = 0.75) -> tuple[int, dict]:
    lookup_id = urllib.parse.quote(str(request_id or "").strip(), safe="")
    if not lookup_id:
        return 0, {"detail": "Freightcom rate request_id is missing."}

    last_payload: dict = {}
    for _ in range(max(1, attempts)):
        code, payload = _freightcom_get_json(f"/rate/{lookup_id}")
        data = payload if isinstance(payload, dict) else {"raw": payload}
        last_payload = data

        if code < 200 or code >= 300:
            return code, data

        status_data = data.get("status") if isinstance(data.get("status"), dict) else {}
        done = bool(status_data.get("done"))
        if done or not status_data:
            return code, data

        time.sleep(max(0.0, delay_seconds))

    return 200, last_payload


def _freightcom_poll_shipment_result(
    shipment_id: str,
    *,
    attempts: int = 12,
    delay_seconds: float = 1.0,
) -> tuple[int, dict]:
    lookup_id = urllib.parse.quote(str(shipment_id or "").strip(), safe="")
    if not lookup_id:
        return 0, {"detail": "Freightcom shipment id is missing."}

    last_payload: dict = {}
    for _ in range(max(1, attempts)):
        code, payload = _freightcom_get_json(f"/shipment/{lookup_id}")
        data = payload if isinstance(payload, dict) else {"raw": payload}
        last_payload = data

        if code == 202:
            time.sleep(max(0.0, delay_seconds))
            continue
        return code, data
    return 202, last_payload


def _fedex_api_url(path: str) -> str:
    base = _setting("FEDEX_BASE_URL", "https://apis-sandbox.fedex.com").rstrip("/")
    suffix = path if path.startswith("/") else f"/{path}"
    return f"{base}{suffix}"


def _fedex_token(context: str = "ship") -> str:
    normalized_context = str(context or "ship").strip().lower()
    token_prefix = "track_" if normalized_context == "track" else ""

    cached_token = str(_FEDEX_TOKEN_CACHE.get(f"{token_prefix}token") or "").strip()
    expires_at = float(_FEDEX_TOKEN_CACHE.get(f"{token_prefix}expires_at") or 0.0)
    now = time.time()
    if cached_token and now < expires_at - 15:
        return cached_token

    if normalized_context == "track":
        client_id = _setting("FEDEX_TRACK_CLIENT_ID") or _setting("FEDEX_CLIENT_ID")
        client_secret = _setting("FEDEX_TRACK_CLIENT_SECRET") or _setting("FEDEX_CLIENT_SECRET")
        grant_type = _setting("FEDEX_TRACK_OAUTH_GRANT_TYPE") or _setting("FEDEX_OAUTH_GRANT_TYPE", "client_credentials")
        child_key = _setting("FEDEX_TRACK_CHILD_KEY") or _setting("FEDEX_TRACK_CHILD_ID")
        child_secret = _setting("FEDEX_TRACK_CHILD_SECRET")
    else:
        client_id = _setting("FEDEX_SHIP_CLIENT_ID") or _setting("FEDEX_CLIENT_ID")
        client_secret = _setting("FEDEX_SHIP_CLIENT_SECRET") or _setting("FEDEX_CLIENT_SECRET")
        grant_type = _setting("FEDEX_SHIP_OAUTH_GRANT_TYPE") or _setting("FEDEX_OAUTH_GRANT_TYPE", "client_credentials")
        child_key = _setting("FEDEX_SHIP_CHILD_KEY") or _setting("FEDEX_SHIP_CHILD_ID")
        child_secret = _setting("FEDEX_SHIP_CHILD_SECRET")

    if not child_key:
        child_key = _setting("FEDEX_CHILD_KEY") or _setting("FEDEX_CHILD_ID")
    if not child_secret:
        child_secret = _setting("FEDEX_CHILD_SECRET")

    if not client_id or not client_secret:
        return ""

    token_url = _fedex_api_url(_setting("FEDEX_TOKEN_PATH", "/oauth/token"))
    grant_type = str(grant_type or "client_credentials").strip().lower() or "client_credentials"

    form_values = {
        "grant_type": grant_type,
        "client_id": client_id,
        "client_secret": client_secret,
    }
    if child_key and child_secret:
        # FedEx examples reference child_key/child_secret for csp_credentials and client_pc_credentials.
        # Some docs also describe child_id. We send both aliases for compatibility.
        form_values["child_key"] = child_key
        form_values["child_id"] = child_key
        form_values["child_secret"] = child_secret

    form = urllib.parse.urlencode(form_values).encode("utf-8")

    req = urllib.request.Request(token_url, data=form, method="POST")
    req.add_header("Content-Type", "application/x-www-form-urlencoded")
    req.add_header("Accept", "application/json")

    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            raw = response.read().decode("utf-8")
            payload = json.loads(raw) if raw else {}
            token = str(payload.get("access_token") or "").strip()
            expires_in = _safe_int(payload.get("expires_in")) or 0
            scope = payload.get("scope")
            if isinstance(scope, list):
                scope = " ".join(str(item).strip() for item in scope if str(item).strip())
            scope_value = str(scope or "").strip()
            if token and expires_in > 0:
                _FEDEX_TOKEN_CACHE[f"{token_prefix}token"] = token
                _FEDEX_TOKEN_CACHE[f"{token_prefix}expires_at"] = now + float(expires_in)
                _FEDEX_TOKEN_CACHE[f"{token_prefix}scope"] = scope_value
            return token
    except Exception:  # noqa: BLE001
        return ""


def _fedex_scope_hint(context: str = "ship") -> str:
    normalized_context = str(context or "ship").strip().lower()
    scope_key = "track_scope" if normalized_context == "track" else "scope"
    scope = str(_FEDEX_TOKEN_CACHE.get(scope_key) or "").strip()
    if not scope:
        return ""
    normalized = scope.upper()
    if "TP" in normalized and "CXS" in normalized:
        return (
            f"OAuth scope '{scope}' appears tracking-oriented. "
            "Use a FedEx project with Ship API enabled (or shipping-compatible OAuth grant/child credentials)."
        )
    return ""


def _fedex_post_json(path: str, payload: dict, *, context: str = "ship") -> tuple[int, dict]:
    token = _fedex_token(context=context)
    if not token:
        return 0, {"detail": "FedEx token unavailable"}

    headers = {
        "Authorization": f"Bearer {token}",
        "X-locale": _setting("FEDEX_LOCALE", "en_CA"),
    }
    return _post_json(_fedex_api_url(path), payload, headers=headers)


def _fedex_track_payload(tracking_number: str) -> dict:
    return {
        "includeDetailedScans": True,
        "trackingInfo": [
            {
                "trackingNumberInfo": {
                    "trackingNumber": tracking_number,
                }
            }
        ],
    }


def _map_fedex_status(raw_status: str, raw_code: str) -> str:
    text = f"{raw_status} {raw_code}".strip().lower()
    if not text:
        return Shipment.STATUS_UNKNOWN
    if "deliver" in text and "out" not in text:
        return Shipment.STATUS_DELIVERED
    if "ready for recipient pickup" in text or "ready for pickup" in text:
        return Shipment.STATUS_IN_TRANSIT
    if "out for delivery" in text or "on vehicle for delivery" in text:
        return Shipment.STATUS_OUT_FOR_DELIVERY
    if "in transit" in text or "departed" in text or "arrived" in text or "in-transit" in text:
        return Shipment.STATUS_IN_TRANSIT
    if "exception" in text or "delay" in text or "failed" in text or "hold" in text:
        return Shipment.STATUS_EXCEPTION
    if "cancel" in text or "void" in text:
        return Shipment.STATUS_CANCELLED
    if "label created" in text or "shipment information sent" in text:
        return Shipment.STATUS_LABEL_CREATED
    return Shipment.STATUS_UNKNOWN


def _sync_fedex_shipment_tracking(shipment: Shipment) -> None:
    tracking_number = str(shipment.tracking_number or "").strip()
    if not tracking_number:
        return

    endpoint = _setting("FEDEX_TRACK_PATH", "/track/v1/trackingnumbers")
    code, payload = _fedex_post_json(endpoint, _fedex_track_payload(tracking_number), context="track")
    shipment.last_tracking_payload = payload if isinstance(payload, dict) else {}
    shipment.last_tracking_at = timezone.now()

    if code < 200 or code >= 300:
        shipment.last_error = _find_first_value(payload, {"message", "detail", "error"}) or f"FedEx track failed ({code})"
        shipment.save(update_fields=["last_tracking_payload", "last_tracking_at", "last_error", "updated_at"])
        return

    track_result = _first_non_empty(
        _find_first_value(payload, {"lateststatusdetaildescription"}),
        _find_first_value(payload, {"derivedstatus"}),
        _find_first_value(payload, {"eventdescription"}),
        _find_first_value(payload, {"statusbylocale"}),
    ) or _find_first_value(payload, {"lateststatusdetailcode", "derivedstatuscode", "code"})
    code_value = _first_non_empty(
        _find_first_value(payload, {"lateststatusdetailcode"}),
        _find_first_value(payload, {"derivedstatuscode"}),
    )
    mapped = _map_fedex_status(track_result, code_value)
    shipment.status = mapped
    shipment.last_error = ""

    eta_raw = _find_first_value(payload, {"estimateddeliverydate", "estimateddeliverydatetime"})
    eta = _parse_timestamp(eta_raw)
    if eta:
        shipment.eta_date = eta.date()

    shipment.save(
        update_fields=[
            "status",
            "eta_date",
            "last_tracking_payload",
            "last_tracking_at",
            "last_error",
            "updated_at",
        ]
    )

    order = shipment.order
    if mapped == Shipment.STATUS_DELIVERED:
        order.status = Order.STATUS_DELIVERED
    elif mapped == Shipment.STATUS_OUT_FOR_DELIVERY:
        order.status = Order.STATUS_OUT_FOR_DELIVERY
    elif mapped == Shipment.STATUS_IN_TRANSIT:
        order.status = Order.STATUS_IN_TRANSIT
    elif mapped == Shipment.STATUS_EXCEPTION:
        order.status = Order.STATUS_EXCEPTION
    order.save(update_fields=["status", "updated_at"])


def _sync_shipment_tracking(shipment: Shipment) -> None:
    carrier = str(shipment.carrier or "").strip().lower()
    if not carrier:
        carrier = _active_shipping_provider()

    if carrier == ShippingProviderSettings.PROVIDER_FREIGHTCOM:
        _sync_freightcom_shipment_tracking(shipment)
        return
    _sync_fedex_shipment_tracking(shipment)


def _stripe_signature_valid(payload: bytes, signature_header: str, secret: str) -> bool:
    if not payload or not signature_header or not secret:
        return False

    timestamp = ""
    signatures: list[str] = []
    for item in signature_header.split(","):
        key, _, value = item.strip().partition("=")
        if key == "t":
            timestamp = value
        elif key == "v1":
            signatures.append(value)

    if not timestamp or not signatures:
        return False

    tolerance_seconds = _safe_int(_setting("STRIPE_WEBHOOK_TOLERANCE_SECONDS", "300")) or 300
    try:
        delta = abs(int(time.time()) - int(timestamp))
    except ValueError:
        return False
    if tolerance_seconds > 0 and delta > tolerance_seconds:
        return False

    try:
        payload_text = payload.decode("utf-8")
    except UnicodeDecodeError:
        return False

    signed_payload = f"{timestamp}.{payload_text}".encode("utf-8")
    expected = hmac.new(secret.encode("utf-8"), signed_payload, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected, sig) for sig in signatures)


def _stripe_api_get(path: str, query: dict | None = None) -> tuple[int, dict]:
    secret_key = _setting("STRIPE_SECRET_KEY")
    if not secret_key:
        return 0, {"detail": "Stripe secret key not configured"}

    base_url = _setting("STRIPE_API_BASE_URL", "https://api.stripe.com").rstrip("/")
    query_string = urllib.parse.urlencode(query or {}, doseq=True)
    url = f"{base_url}{path}"
    if query_string:
        url = f"{url}?{query_string}"

    headers = {
        "Authorization": f"Bearer {secret_key}",
    }
    return _get_json(url, headers=headers)


def _line_items_from_session(session: dict) -> dict:
    line_items = session.get("line_items")
    if isinstance(line_items, dict):
        return line_items
    return {}


def _stripe_expand_checkout_session(session_id: str) -> tuple[dict, dict]:
    if not session_id:
        return {}, {}

    query = {
        "expand[]": [
            "shipping_cost",
            "total_details",
            "customer_details",
            "shipping_details",
            "line_items.data.price.product",
        ]
    }
    code, payload = _stripe_api_get(f"/v1/checkout/sessions/{session_id}", query=query)
    if code < 200 or code >= 300 or not isinstance(payload, dict):
        return {}, {}

    session = payload
    line_items = _line_items_from_session(session)
    if line_items.get("data"):
        return session, line_items

    line_items_code, line_items_payload = _stripe_api_get(
        f"/v1/checkout/sessions/{session_id}/line_items",
        query={"limit": 100, "expand[]": ["data.price.product"]},
    )
    if 200 <= line_items_code < 300 and isinstance(line_items_payload, dict):
        return session, line_items_payload
    return session, {}


def _stripe_expand_charge(charge_id: str) -> dict:
    if not charge_id:
        return {}

    query = {
        "expand[]": [
            "customer",
            "payment_intent",
        ]
    }
    code, payload = _stripe_api_get(f"/v1/charges/{charge_id}", query=query)
    if code < 200 or code >= 300 or not isinstance(payload, dict):
        return {}
    return payload


def _line_item_quantity(line_items_payload: dict) -> int:
    data = line_items_payload.get("data")
    if not isinstance(data, list):
        return 1
    total_qty = 0
    for item in data:
        if not isinstance(item, dict):
            continue
        qty = _safe_int(item.get("quantity")) or 0
        total_qty += max(qty, 0)
    return max(1, total_qty)


def _lookup_user_for_order(metadata: dict, email: str) -> User | None:
    if isinstance(metadata, dict):
        user_id = _safe_int(metadata.get("user_id"))
        if user_id:
            found = User.objects.filter(id=user_id).first()
            if found:
                return found
        metadata_email = _normalize_email(str(metadata.get("user_email") or ""))
        if metadata_email:
            found = User.objects.filter(username=metadata_email).first()
            if found:
                return found

    normalized_email = _normalize_email(email)
    if normalized_email:
        return User.objects.filter(username=normalized_email).first()
    return None


def _stripe_iso_from_unix(value: object) -> datetime | None:
    if isinstance(value, (int, float)):
        try:
            return datetime.fromtimestamp(float(value), tz=dt_timezone.utc)
        except (ValueError, OSError, OverflowError):
            return None
    return None


def _safe_email(value: str) -> str:
    text = str(value or "").strip()
    return text if _is_email_like(text) else ""


def _extract_order_reference(value: str) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    match = re.search(r"order\s*#?\s*([a-z0-9-]+)", text, flags=re.IGNORECASE)
    if not match:
        return ""
    return str(match.group(1) or "").strip()


def _normalize_order_reference(value: str | None) -> str:
    text = str(value or "").strip().lower()
    if not text:
        return ""
    return re.sub(r"[^a-z0-9]+", "", text)


def _is_likely_order_reference(value: str | None) -> bool:
    normalized = _normalize_order_reference(value)
    if len(normalized) < 3:
        return False
    return bool(re.search(r"\d", normalized))


def _stripe_address(raw_address: object) -> dict[str, str]:
    source = raw_address if isinstance(raw_address, dict) else {}
    return {
        "line1": str(source.get("line1") or "").strip(),
        "line2": str(source.get("line2") or "").strip(),
        "city": str(source.get("city") or "").strip(),
        "state": str(source.get("state") or "").strip(),
        "postal_code": str(source.get("postal_code") or "").strip(),
        "country": str(source.get("country") or "").strip(),
    }


def _coalesce_address(primary: dict[str, str], secondary: dict[str, str]) -> dict[str, str]:
    keys = ("line1", "line2", "city", "state", "postal_code", "country")
    merged: dict[str, str] = {}
    for key in keys:
        merged[key] = _first_non_empty(primary.get(key), secondary.get(key))
    return merged


def _metadata_address(metadata: dict) -> dict[str, str]:
    line1 = _read_metadata_string(
        metadata,
        (
            "shipping_address_line1",
            "shipping_address_line_1",
            "shipping address line 1",
            "shipping_address1",
            "shipping address 1",
            "shipping_address",
            "shipping address",
            "shipping_line1",
            "address_line1",
            "addressline1",
            "address",
            "line1",
            "street_line1",
            "street_address",
            "streetaddress",
            "street1",
            "address1",
        ),
    )
    line2 = _read_metadata_string(
        metadata,
        (
            "shipping_address_line2",
            "shipping_address_line_2",
            "shipping address line 2",
            "shipping_address2",
            "shipping address 2",
            "shipping_line2",
            "address_line2",
            "addressline2",
            "line2",
            "street_line2",
            "street2",
            "address2",
            "apartment",
            "suite",
            "unit",
        ),
    )
    city = _read_metadata_string(metadata, ("shipping_city", "shippingcity", "address_city", "city", "ville"))
    state = _read_metadata_string(
        metadata,
        ("shipping_state", "shippingstate", "shipping_province", "shippingprovince", "state", "province", "region"),
    )
    postal_code = _read_metadata_string(
        metadata,
        (
            "shipping_postal_code",
            "shippingpostalcode",
            "shipping_zip",
            "shippingzip",
            "postal_code",
            "postalcode",
            "zip",
            "zip_code",
            "zipcode",
            "postcode",
        ),
    )
    country = _read_metadata_string(
        metadata,
        ("shipping_country", "shippingcountry", "country", "country_code", "countrycode", "pays"),
    )
    return {
        "line1": line1,
        "line2": line2,
        "city": city,
        "state": state,
        "postal_code": postal_code,
        "country": country,
    }


def _read_metadata_string(metadata: dict, keys: tuple[str, ...]) -> str:
    if not isinstance(metadata, dict):
        return ""

    normalized_targets = {_normalize_key(str(key or "")) for key in keys if str(key or "").strip()}
    normalized_items: list[tuple[str, object]] = []
    for raw_key, raw_value in metadata.items():
        key_normalized = _normalize_key(str(raw_key))
        if key_normalized:
            normalized_items.append((key_normalized, raw_value))

    for target in normalized_targets:
        for normalized_key, raw in normalized_items:
            if normalized_key != target:
                continue
            if raw is None:
                continue
            text = str(raw).strip()
            if text:
                return text

    for target in normalized_targets:
        for normalized_key, raw in normalized_items:
            if not target or not normalized_key:
                continue
            if target not in normalized_key and normalized_key not in target:
                continue
            if raw is None:
                continue
            text = str(raw).strip()
            if text:
                return text
    return ""


def _package_count_for_order(order: Order) -> int:
    checkout_payload = order.checkout_payload if isinstance(order.checkout_payload, dict) else {}
    metadata = checkout_payload.get("metadata") if isinstance(checkout_payload.get("metadata"), dict) else {}
    metadata_count = _safe_int(
        _read_metadata_string(
            metadata,
            (
                "package_count",
                "packageCount",
                "mps_package_count",
                "mpsPackageCount",
                "tire_quantity",
                "tireQuantity",
            ),
        )
    )
    if metadata_count and metadata_count > 0:
        return metadata_count

    return _line_item_quantity(order.line_items_payload if isinstance(order.line_items_payload, dict) else {})


def _build_order_from_session(
    event_id: str,
    session: dict,
    line_items_payload: dict,
) -> Order | None:
    session_id = str(session.get("id") or "").strip()
    if not session_id:
        return None

    metadata = session.get("metadata") if isinstance(session.get("metadata"), dict) else {}
    customer_details = session.get("customer_details") if isinstance(session.get("customer_details"), dict) else {}
    shipping_details = session.get("shipping_details") if isinstance(session.get("shipping_details"), dict) else {}

    email = _first_non_empty(
        str(customer_details.get("email") or ""),
        str(session.get("customer_email") or ""),
    )
    user = _lookup_user_for_order(metadata, email)

    shipping_address = shipping_details.get("address") if isinstance(shipping_details.get("address"), dict) else {}
    customer_address = customer_details.get("address") if isinstance(customer_details.get("address"), dict) else {}
    address = shipping_address or customer_address

    shipping_cost = session.get("shipping_cost") if isinstance(session.get("shipping_cost"), dict) else {}
    shipping_amount = _safe_int(shipping_cost.get("amount_total"))
    total_details = session.get("total_details") if isinstance(session.get("total_details"), dict) else {}

    order, _created = Order.objects.get_or_create(
        stripe_session_id=session_id,
        defaults={
            "source": Order.SOURCE_STRIPE_WEBHOOK,
            "order_type": Order.ORDER_TYPE_CASH,
            "status": Order.STATUS_PENDING,
        },
    )

    order.user = user
    order.source = Order.SOURCE_STRIPE_WEBHOOK
    order.order_type = Order.ORDER_TYPE_CASH
    order.stripe_event_id = event_id
    order.stripe_session_id = session_id
    order.stripe_payment_intent_id = str(session.get("payment_intent") or "")
    order.stripe_customer_id = str(session.get("customer") or "")
    order.widget_order_id = _first_non_empty(
        _read_metadata_string(metadata, ("order_id", "widget_order_id", "cart_id")),
        str(session.get("client_reference_id") or ""),
    )
    order.checkout_payload = session
    order.line_items_payload = line_items_payload if isinstance(line_items_payload, dict) else {}
    order.currency = str(session.get("currency") or "cad").lower()
    order.subtotal_amount_cents = _safe_int(session.get("amount_subtotal"))
    order.total_amount_cents = _safe_int(session.get("amount_total"))
    order.shipping_amount_cents = shipping_amount if shipping_amount is not None else _safe_int(total_details.get("amount_shipping"))
    order.tax_amount_cents = _safe_int(total_details.get("amount_tax"))
    order.customer_email = email
    order.customer_email_normalized = _normalize_email(email)
    order.customer_name = _first_non_empty(str(customer_details.get("name") or ""), str(shipping_details.get("name") or ""))
    order.customer_phone = _first_non_empty(str(customer_details.get("phone") or ""), str(shipping_details.get("phone") or ""))

    order.shipping_name = _first_non_empty(str(shipping_details.get("name") or ""), order.customer_name)
    order.shipping_phone = _first_non_empty(str(shipping_details.get("phone") or ""), order.customer_phone)
    order.shipping_address_line1 = str(address.get("line1") or "")
    order.shipping_address_line2 = str(address.get("line2") or "")
    order.shipping_city = str(address.get("city") or "")
    order.shipping_state = str(address.get("state") or "")
    order.shipping_postal_code = str(address.get("postal_code") or "")
    order.shipping_country = _normalize_country(str(address.get("country") or ""))

    paid_at = _stripe_iso_from_unix(session.get("created"))
    if paid_at:
        order.paid_at = paid_at

    payment_status = str(session.get("payment_status") or "").strip().lower()
    if payment_status == "paid":
        if order.status not in {
            Order.STATUS_SHIPMENT_CREATED,
            Order.STATUS_IN_TRANSIT,
            Order.STATUS_OUT_FOR_DELIVERY,
            Order.STATUS_DELIVERED,
        }:
            order.status = Order.STATUS_PAID
    elif payment_status in {"unpaid", "no_payment_required"} and order.status == Order.STATUS_PENDING:
        order.status = Order.STATUS_PENDING

    order.save()
    return order


def _latest_finance_application_for_contact(email: str, phone: str) -> FinanceApplication | None:
    normalized_email = _normalize_email(email)
    if normalized_email:
        found = (
            FinanceApplication.objects.filter(applicant_email_normalized=normalized_email)
            .order_by("-captured_at", "-created_at")
            .first()
        )
        if found:
            return found

    normalized_phone = _normalize_phone(phone)
    if not normalized_phone:
        return None

    applications = FinanceApplication.objects.exclude(applicant_phone="").order_by("-captured_at", "-created_at")[:300]
    for application in applications:
        if _normalize_phone(application.applicant_phone) == normalized_phone:
            return application
    return None


def _latest_finance_application_for_identity(
    email: str,
    phone: str,
    user: User | None = None,
) -> FinanceApplication | None:
    base = FinanceApplication.objects.order_by("-captured_at", "-created_at")

    if user:
        found = base.filter(user_id=user.id).first()
        if found:
            return found

    normalized_email = _normalize_email(email)
    if normalized_email:
        found = base.filter(applicant_email_normalized=normalized_email).first()
        if found:
            return found

    normalized_phone = _normalize_phone(phone)
    if not normalized_phone:
        return None

    applications = base.exclude(applicant_phone="")[:600]
    for application in applications:
        if _normalize_phone(application.applicant_phone) == normalized_phone:
            return application
    return None


def _latest_checkout_capture_for_contact(email: str, phone: str) -> CheckoutCapture | None:
    normalized_email = _normalize_email(email)
    if normalized_email:
        found = (
            CheckoutCapture.objects.filter(applicant_email_normalized=normalized_email)
            .order_by("-captured_at", "-created_at")
            .first()
        )
        if found:
            return found

    normalized_phone = _normalize_phone(phone)
    if not normalized_phone:
        return None

    captures = CheckoutCapture.objects.exclude(applicant_phone="").order_by("-captured_at", "-created_at")[:300]
    for capture in captures:
        if _normalize_phone(capture.applicant_phone) == normalized_phone:
            return capture
    return None


def _checkout_capture_order_reference(capture: CheckoutCapture) -> str:
    form_fields = capture.form_fields if isinstance(capture.form_fields, dict) else {}
    summary = capture.summary if isinstance(capture.summary, dict) else {}
    product = capture.product if isinstance(capture.product, dict) else {}
    checkout = capture.checkout if isinstance(capture.checkout, dict) else {}

    direct = _first_non_empty(
        _extract_order_reference_from_payload(form_fields),
        _extract_order_reference_from_payload(summary),
        _extract_order_reference_from_payload(product),
        _extract_order_reference_from_payload(checkout),
        _extract_order_reference(capture.applicant_address),
    )
    return direct if _is_likely_order_reference(direct) else ""


def _latest_checkout_capture_for_widget_order(order_reference: str) -> CheckoutCapture | None:
    normalized_target = _normalize_order_reference(order_reference)
    if not normalized_target or not _is_likely_order_reference(order_reference):
        return None

    captures = CheckoutCapture.objects.order_by("-captured_at", "-created_at")[:500]
    for capture in captures:
        reference = _checkout_capture_order_reference(capture)
        if reference and _normalize_order_reference(reference) == normalized_target:
            return capture
    return None


def _latest_checkout_capture_for_order_amount(order: Order) -> CheckoutCapture | None:
    total_cents = _safe_int(order.total_amount_cents)
    if not total_cents or total_cents <= 0:
        return None

    match_window_hours = _safe_int(_setting("CAPTURE_ORDER_MATCH_WINDOW_HOURS", "48")) or 48
    if match_window_hours < 1:
        match_window_hours = 48
    lookback_days = _safe_int(_setting("CAPTURE_ORDER_MATCH_LOOKBACK_DAYS", "3")) or 3
    if lookback_days < 1:
        lookback_days = 3

    window_seconds = match_window_hours * 60 * 60
    min_created_at = order.created_at - timedelta(days=lookback_days)

    captures = (
        CheckoutCapture.objects.filter(created_at__gte=min_created_at)
        .order_by("-captured_at", "-created_at")[:500]
    )

    candidates: list[CheckoutCapture] = []
    for capture in captures:
        if capture.matched_order_id and capture.matched_order_id != order.id:
            continue

        capture_total_cents = _checkout_capture_cash_total_cents(capture)
        if not capture_total_cents or abs(capture_total_cents - total_cents) > 1:
            continue

        captured_at = capture.captured_at or capture.created_at
        if abs((captured_at - order.created_at).total_seconds()) > window_seconds:
            continue

        candidates.append(capture)

    if len(candidates) == 1:
        return candidates[0]

    order_reference = _normalize_order_reference(order.widget_order_id)
    order_name = _normalize_person_name(_first_non_empty(order.shipping_name, order.customer_name))
    order_email = _normalize_email(order.customer_email)
    order_phone = _normalize_phone(_first_non_empty(order.shipping_phone, order.customer_phone))

    best_candidate: CheckoutCapture | None = None
    best_score = -1
    best_delta_seconds = float("inf")
    best_captured_at = datetime.min.replace(tzinfo=dt_timezone.utc)

    for capture in candidates:
        contact = _contact_from_checkout_capture(capture)
        capture_reference = _normalize_order_reference(_checkout_capture_order_reference(capture))
        capture_name = _normalize_person_name(contact.get("name"))
        capture_email = _normalize_email(contact.get("email"))
        capture_phone = _normalize_phone(contact.get("phone"))
        captured_at = capture.captured_at or capture.created_at
        delta_seconds = abs((captured_at - order.created_at).total_seconds())

        score = 0
        if order_reference and capture_reference and order_reference == capture_reference:
            score += 4
        if order_email and capture_email and order_email == capture_email:
            score += 3
        if order_phone and capture_phone and order_phone == capture_phone:
            score += 3
        if order_name and capture_name and order_name == capture_name:
            score += 2
        if total_cents == _checkout_capture_cash_total_cents(capture):
            score += 1

        if (
            score > best_score
            or (score == best_score and delta_seconds < best_delta_seconds)
            or (score == best_score and delta_seconds == best_delta_seconds and captured_at > best_captured_at)
        ):
            best_candidate = capture
            best_score = score
            best_delta_seconds = delta_seconds
            best_captured_at = captured_at

    if not best_candidate:
        return None

    # Only guess when the nearest exact-total capture is reasonably close in time.
    # This keeps the fallback useful for pay-now charge flows without matching a stale capture.
    if best_score <= 0 and best_delta_seconds > 30 * 60:
        return None
    return best_candidate


def _extract_order_reference_from_payload(payload: dict) -> str:
    if not isinstance(payload, dict):
        return ""

    direct = _extract_candidate(
        payload,
        (
            "widget_order_id",
            "order_id",
            "order number",
            "order_number",
            "ordernumber",
            "tireconnect_order_id",
            "cart_id",
            "cartid",
            "reference",
            "client_reference_id",
        ),
    )
    if _is_likely_order_reference(direct):
        return direct

    for value in payload.values():
        if isinstance(value, list):
            values = value
        else:
            values = [value]
        for candidate in values:
            text = str(candidate or "").strip()
            if not text:
                continue
            extracted = _extract_order_reference(text)
            if _is_likely_order_reference(extracted):
                return extracted
    return ""


def _extract_order_reference_from_checkout_context(raw: object) -> str:
    if isinstance(raw, dict):
        return _extract_order_reference_from_payload(raw)
    if not isinstance(raw, str):
        return ""
    text = str(raw).strip()
    if not text:
        return ""

    try:
        parsed = json.loads(text)
    except (TypeError, ValueError, json.JSONDecodeError):
        extracted = _extract_order_reference(text)
        return extracted if _is_likely_order_reference(extracted) else ""

    if isinstance(parsed, dict):
        return _extract_order_reference_from_payload(parsed)
    return ""


def _finance_application_order_reference(application: FinanceApplication) -> str:
    form_fields = application.form_fields if isinstance(application.form_fields, dict) else {}
    summary = application.summary if isinstance(application.summary, dict) else {}
    product = application.product if isinstance(application.product, dict) else {}

    direct = _first_non_empty(
        _extract_order_reference_from_payload(form_fields),
        _extract_order_reference_from_payload(summary),
        _extract_order_reference_from_payload(product),
        _extract_order_reference_from_checkout_context(summary.get("checkoutContext")),
        _extract_order_reference_from_checkout_context(product.get("checkoutContext")),
        _extract_order_reference(application.applicant_address),
    )
    return direct if _is_likely_order_reference(direct) else ""


def _latest_finance_application_for_widget_order(order_reference: str) -> FinanceApplication | None:
    normalized_target = _normalize_order_reference(order_reference)
    if not normalized_target or not _is_likely_order_reference(order_reference):
        return None

    applications = FinanceApplication.objects.order_by("-captured_at", "-created_at")[:500]
    for application in applications:
        reference = _finance_application_order_reference(application)
        if reference and _normalize_order_reference(reference) == normalized_target:
            return application
    return None


def _normalize_person_name(value: str | None) -> str:
    text = str(value or "").strip().lower()
    if not text:
        return ""
    return re.sub(r"[^a-z0-9]+", "", text)


def _money_to_cents(value: object) -> int | None:
    if value is None:
        return None
    if isinstance(value, Decimal):
        amount = value
    elif isinstance(value, (int, float)):
        amount = Decimal(str(value))
    else:
        text = str(value or "").strip()
        if not text:
            return None
        clean = re.sub(r"[^0-9,.\-]", "", text)
        if not clean:
            return None
        if clean.count(",") and clean.count("."):
            if clean.rfind(",") > clean.rfind("."):
                clean = clean.replace(".", "").replace(",", ".")
            else:
                clean = clean.replace(",", "")
        elif clean.count(","):
            parts = clean.split(",")
            clean = f"{''.join(parts[:-1])}.{parts[-1]}" if len(parts[-1]) == 2 else "".join(parts)
        elif clean.count(".") > 1:
            parts = clean.split(".")
            clean = f"{''.join(parts[:-1])}.{parts[-1]}" if len(parts[-1]) == 2 else "".join(parts)
        try:
            amount = Decimal(clean)
        except (InvalidOperation, ValueError, TypeError):
            return None

    if amount <= 0:
        return None
    try:
        return int((amount * Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError, TypeError):
        return None


def _capture_cash_total_cents(pricing: dict, summary: dict) -> int | None:
    candidates = [
        pricing.get("cashTotal"),
        pricing.get("cash_total"),
        pricing.get("total"),
        summary.get("Payment Due"),
        summary.get("Total Price"),
        summary.get("payment_due"),
        summary.get("total_price"),
    ]
    for candidate in candidates:
        cents = _money_to_cents(candidate)
        if cents:
            return cents
    return None


def _application_cash_total_cents(application: FinanceApplication) -> int | None:
    pricing = application.pricing if isinstance(application.pricing, dict) else {}
    summary = application.summary if isinstance(application.summary, dict) else {}
    return _capture_cash_total_cents(pricing, summary)


def _checkout_capture_cash_total_cents(capture: CheckoutCapture) -> int | None:
    pricing = capture.pricing if isinstance(capture.pricing, dict) else {}
    summary = capture.summary if isinstance(capture.summary, dict) else {}
    return _capture_cash_total_cents(pricing, summary)


def _capture_line_item_description_from_payload(product: dict, summary: dict, form_fields: dict) -> str:
    widget_details = _capture_widget_details(product)
    return _first_non_empty(
        str(product.get("tire_set") or ""),
        str(product.get("product") or ""),
        str(product.get("product_model") or ""),
        str(widget_details.get("tire_set") or ""),
        str(widget_details.get("product_model") or ""),
        str(widget_details.get("product_name") or ""),
        _extract_candidate(form_fields, ("tire set", "product", "size", "tire_size", "tire size")),
        str(summary.get("Tire Set") or ""),
    )[:240]


def _capture_line_item_description(application: FinanceApplication) -> str:
    product = application.product if isinstance(application.product, dict) else {}
    summary = application.summary if isinstance(application.summary, dict) else {}
    form_fields = application.form_fields if isinstance(application.form_fields, dict) else {}
    return _capture_line_item_description_from_payload(product, summary, form_fields)


def _checkout_capture_line_item_description(capture: CheckoutCapture) -> str:
    product = capture.product if isinstance(capture.product, dict) else {}
    summary = capture.summary if isinstance(capture.summary, dict) else {}
    form_fields = capture.form_fields if isinstance(capture.form_fields, dict) else {}
    return _capture_line_item_description_from_payload(product, summary, form_fields)


def _capture_tire_quantity_from_payload(
    pricing: dict,
    summary: dict,
    product: dict,
    form_fields: dict,
    checkout: dict | None = None,
) -> int:
    checkout_payload = checkout if isinstance(checkout, dict) else {}

    candidates = [
        pricing.get("tireQuantity"),
        summary.get("tireQuantity"),
        product.get("tireQuantity"),
        checkout_payload.get("tireQuantity"),
        _extract_candidate(form_fields, ("quantity", "qty", "tire quantity", "tire_quantity")),
    ]
    for candidate in candidates:
        value = _safe_int(candidate)
        if value and value > 0:
            return value
    return 1


def _capture_tire_quantity(application: FinanceApplication) -> int:
    pricing = application.pricing if isinstance(application.pricing, dict) else {}
    summary = application.summary if isinstance(application.summary, dict) else {}
    product = application.product if isinstance(application.product, dict) else {}
    form_fields = application.form_fields if isinstance(application.form_fields, dict) else {}
    return _capture_tire_quantity_from_payload(pricing, summary, product, form_fields)


def _checkout_capture_tire_quantity(capture: CheckoutCapture) -> int:
    pricing = capture.pricing if isinstance(capture.pricing, dict) else {}
    summary = capture.summary if isinstance(capture.summary, dict) else {}
    product = capture.product if isinstance(capture.product, dict) else {}
    form_fields = capture.form_fields if isinstance(capture.form_fields, dict) else {}
    checkout = capture.checkout if isinstance(capture.checkout, dict) else {}
    return _capture_tire_quantity_from_payload(pricing, summary, product, form_fields, checkout)


def _capture_widget_details(product_payload: dict) -> dict[str, str]:
    if not isinstance(product_payload, dict):
        return {}
    raw = product_payload.get("widgetDetails")
    if isinstance(raw, dict):
        return {str(key): str(value or "") for key, value in raw.items() if str(key).strip()}
    if not isinstance(raw, str):
        return {}
    text = raw.strip()
    if not text:
        return {}
    try:
        parsed = json.loads(text)
    except (TypeError, ValueError, json.JSONDecodeError):
        return {}
    if not isinstance(parsed, dict):
        return {}
    return {str(key): str(value or "") for key, value in parsed.items() if str(key).strip()}


def _clean_tire_description(value: str) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    text = re.sub(r"(Category|Size|Price Summary|Tire Total|Sub-total|Taxes|Total Price|Payment Due)", r" \1 ", text, flags=re.IGNORECASE)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def _merge_capture_context_into_order(order: Order, application: FinanceApplication) -> None:
    payload = _checkout_payload_dict(order)
    capture_context = {
        "application_id": str(application.id),
        "captured_at": application.created_at.isoformat(),
        "summary": application.summary if isinstance(application.summary, dict) else {},
        "product": application.product if isinstance(application.product, dict) else {},
        "pricing": application.pricing if isinstance(application.pricing, dict) else {},
    }

    next_payload = dict(payload)
    next_payload["_capture_context"] = capture_context
    order.checkout_payload = next_payload

    update_fields: list[str] = ["checkout_payload"]
    if not order.line_items_payload:
        quantity = _capture_tire_quantity(application)
        description = _capture_line_item_description(application) or "Tires"
        order.line_items_payload = {"data": [{"description": description, "quantity": quantity}]}
        update_fields.append("line_items_payload")

    if order.total_amount_cents is None:
        total_cents = _application_cash_total_cents(application)
        if total_cents:
            order.total_amount_cents = total_cents
            update_fields.append("total_amount_cents")

    if update_fields:
        order.save(update_fields=[*dict.fromkeys(update_fields), "updated_at"])


def _merge_checkout_capture_context_into_order(order: Order, capture: CheckoutCapture) -> None:
    payload = _checkout_payload_dict(order)
    capture_context = {
        "capture_type": "checkout_capture",
        "checkout_capture_id": str(capture.id),
        "captured_at": capture.created_at.isoformat(),
        "summary": capture.summary if isinstance(capture.summary, dict) else {},
        "product": capture.product if isinstance(capture.product, dict) else {},
        "pricing": capture.pricing if isinstance(capture.pricing, dict) else {},
        "checkout": capture.checkout if isinstance(capture.checkout, dict) else {},
    }

    next_payload = dict(payload)
    next_payload["_capture_context"] = capture_context
    order.checkout_payload = next_payload

    update_fields: list[str] = ["checkout_payload"]
    if not order.line_items_payload:
        quantity = _checkout_capture_tire_quantity(capture)
        description = _checkout_capture_line_item_description(capture) or "Tires"
        order.line_items_payload = {"data": [{"description": description, "quantity": quantity}]}
        update_fields.append("line_items_payload")

    if order.total_amount_cents is None:
        total_cents = _checkout_capture_cash_total_cents(capture)
        if total_cents:
            order.total_amount_cents = total_cents
            update_fields.append("total_amount_cents")

    if update_fields:
        order.save(update_fields=[*dict.fromkeys(update_fields), "updated_at"])


def _address_from_finance_application(application: FinanceApplication) -> dict[str, str]:
    form_fields = application.form_fields if isinstance(application.form_fields, dict) else {}
    line1 = _extract_candidate(
        form_fields,
        (
            "shipping_address_line1",
            "shipping address line 1",
            "shipping address",
            "shipping address 1",
            "shipping line 1",
            "address line 1",
            "street address",
            "street",
            "address",
            "adresse",
        ),
    )
    line2 = _extract_candidate(
        form_fields,
        (
            "shipping_address_line2",
            "shipping address line 2",
            "shipping address 2",
            "shipping line 2",
            "address line 2",
            "apartment",
            "suite",
            "unit",
        ),
    )
    city = _extract_candidate(form_fields, ("shipping city", "city", "ville"))
    state = _extract_candidate(form_fields, ("shipping province", "shipping state", "province", "state", "region"))
    postal_code = _extract_candidate(form_fields, ("shipping postal code", "postal code", "zip", "zip code", "postcode"))
    country = _extract_candidate(form_fields, ("shipping country", "country", "country code", "pays"))

    return {
        "line1": _first_non_empty(line1, application.applicant_address),
        "line2": line2,
        "city": city,
        "state": state,
        "postal_code": postal_code,
        "country": country,
    }


def _contact_from_finance_application(application: FinanceApplication) -> dict[str, str]:
    form_fields = application.form_fields if isinstance(application.form_fields, dict) else {}
    shipping_name = _extract_candidate(
        form_fields,
        (
            "shipping_name",
            "shipping name",
            "full name",
            "fullname",
            "name",
        ),
    )
    shipping_phone = _extract_candidate(
        form_fields,
        (
            "shipping_phone",
            "shipping phone",
            "phone",
            "phone number",
            "telephone",
            "tel",
        ),
    )
    shipping_email = _safe_email(
        _extract_candidate(
            form_fields,
            (
                "shipping_email",
                "shipping email",
                "email",
                "email address",
                "courriel",
            ),
        )
    )
    full_name = f"{application.applicant_first_name} {application.applicant_last_name}".strip()
    return {
        "name": _first_non_empty(shipping_name, full_name),
        "phone": _first_non_empty(shipping_phone, application.applicant_phone),
        "email": _first_non_empty(shipping_email, application.applicant_email),
    }


def _address_from_checkout_capture(capture: CheckoutCapture) -> dict[str, str]:
    form_fields = capture.form_fields if isinstance(capture.form_fields, dict) else {}
    line1 = _extract_candidate(
        form_fields,
        (
            "shipping_address_line1",
            "shipping address line 1",
            "shipping address",
            "shipping address 1",
            "shipping line 1",
            "address line 1",
            "street address",
            "street",
            "address",
            "adresse",
        ),
    )
    line2 = _extract_candidate(
        form_fields,
        (
            "shipping_address_line2",
            "shipping address line 2",
            "shipping address 2",
            "shipping line 2",
            "address line 2",
            "apartment",
            "suite",
            "unit",
        ),
    )
    city = _extract_candidate(form_fields, ("shipping city", "city", "ville"))
    state = _extract_candidate(form_fields, ("shipping province", "shipping state", "province", "state", "region"))
    postal_code = _extract_candidate(form_fields, ("shipping postal code", "postal code", "zip", "zip code", "postcode"))
    country = _extract_candidate(form_fields, ("shipping country", "country", "country code", "pays"))

    return {
        "line1": _first_non_empty(line1, capture.applicant_address),
        "line2": line2,
        "city": city,
        "state": state,
        "postal_code": postal_code,
        "country": country,
    }


def _contact_from_checkout_capture(capture: CheckoutCapture) -> dict[str, str]:
    form_fields = capture.form_fields if isinstance(capture.form_fields, dict) else {}
    shipping_name = _extract_candidate(
        form_fields,
        (
            "shipping_name",
            "shipping name",
            "full name",
            "fullname",
            "name",
        ),
    )
    shipping_phone = _extract_candidate(
        form_fields,
        (
            "shipping_phone",
            "shipping phone",
            "phone",
            "phone number",
            "telephone",
            "tel",
        ),
    )
    shipping_email = _safe_email(
        _extract_candidate(
            form_fields,
            (
                "shipping_email",
                "shipping email",
                "email",
                "email address",
                "courriel",
            ),
        )
    )
    full_name = f"{capture.applicant_first_name} {capture.applicant_last_name}".strip()
    return {
        "name": _first_non_empty(shipping_name, full_name),
        "phone": _first_non_empty(shipping_phone, capture.applicant_phone),
        "email": _first_non_empty(shipping_email, capture.applicant_email),
    }


def _reconcile_orders_from_capture(application: FinanceApplication) -> None:
    reference = _finance_application_order_reference(application)
    normalized_reference = _normalize_order_reference(reference)
    contact = _contact_from_finance_application(application)
    application_email = _normalize_email(contact.get("email"))
    application_phone = _normalize_phone(contact.get("phone"))
    application_name = _normalize_person_name(contact.get("name"))
    application_amount_cents = _application_cash_total_cents(application)
    captured_at = application.captured_at or application.created_at

    if (
        not normalized_reference
        and not application_email
        and not application_phone
        and not application_name
        and not application_amount_cents
    ):
        return

    candidate_statuses = {
        Order.STATUS_PENDING,
        Order.STATUS_PAID,
        Order.STATUS_SHIPMENT_PENDING,
        Order.STATUS_EXCEPTION,
    }
    min_created_at = captured_at - timedelta(days=1)
    orders = list(
        Order.objects.filter(status__in=candidate_statuses, created_at__gte=min_created_at)
        .order_by("-created_at")
        .select_related("shipment")[:240]
    )

    best_order: Order | None = None
    best_score = -1
    best_signals: dict[str, bool] = {}

    for order in orders:
        match_by_reference = bool(
            normalized_reference and _normalize_order_reference(order.widget_order_id) == normalized_reference
        )
        match_by_email = bool(application_email and _normalize_email(order.customer_email) == application_email)
        match_by_phone = bool(application_phone and _normalize_phone(order.customer_phone) == application_phone)
        order_name = _normalize_person_name(_first_non_empty(order.shipping_name, order.customer_name))
        match_by_name = bool(application_name and order_name and application_name == order_name)

        score = 0
        if match_by_reference:
            score += 120
        if match_by_email:
            score += 90
        if match_by_phone:
            score += 80
        if match_by_name:
            score += 50

        if application_amount_cents and order.total_amount_cents:
            if abs(order.total_amount_cents - application_amount_cents) <= 1:
                score += 35

        delta_seconds = abs((captured_at - order.created_at).total_seconds())
        if delta_seconds <= 45 * 60:
            score += 15
        elif delta_seconds <= 3 * 60 * 60:
            score += 8
        elif delta_seconds <= 24 * 60 * 60:
            score += 3

        if not order.shipping_address_line1:
            score += 5

        if score > best_score:
            best_score = score
            best_order = order
            best_signals = {
                "match_by_reference": match_by_reference,
                "match_by_email": match_by_email,
                "match_by_phone": match_by_phone,
                "match_by_name": match_by_name,
            }

    if not best_order:
        return

    has_strong_signal = any(best_signals.values())
    if not has_strong_signal:
        if not (application_amount_cents and best_order.total_amount_cents):
            return
        if abs(best_order.total_amount_cents - application_amount_cents) > 1:
            return

        # Fallback for charge flows where order reference may be garbage (for example "First")
        # but capture and order totals are unique and temporally close.
        fallback_window_seconds = 48 * 60 * 60
        close_candidates = [
            order
            for order in orders
            if order.total_amount_cents and abs(order.total_amount_cents - application_amount_cents) <= 1
            and abs((captured_at - order.created_at).total_seconds()) <= fallback_window_seconds
        ]
        if len(close_candidates) != 1:
            return

    _merge_capture_context_into_order(best_order, application)
    _apply_shipping_from_finance_application(best_order, application)
    _process_paid_order_for_shipment(
        best_order,
        "finance.capture.reconcile",
        {
            "source": "finance_capture",
            "application_id": str(application.id),
            "match_score": best_score,
            "matched_by_reference": best_signals.get("match_by_reference", False),
            "matched_by_email": best_signals.get("match_by_email", False),
            "matched_by_phone": best_signals.get("match_by_phone", False),
            "matched_by_name": best_signals.get("match_by_name", False),
        },
    )
    return


def _finance_order_session_id(application: FinanceApplication) -> str:
    return f"finance_app_{application.id}"


def _first_money_candidate_to_cents(*candidates: object) -> int | None:
    for candidate in candidates:
        cents = _money_to_cents(candidate)
        if cents is not None:
            return cents
    return None


def _finance_application_amount_breakdown_cents(application: FinanceApplication) -> dict[str, int | None]:
    pricing = application.pricing if isinstance(application.pricing, dict) else {}
    summary = application.summary if isinstance(application.summary, dict) else {}

    subtotal_cents = _first_money_candidate_to_cents(
        pricing.get("subTotal"),
        pricing.get("sub_total"),
        summary.get("Sub-total"),
        summary.get("Subtotal"),
        summary.get("sub_total"),
        summary.get("Tire Total"),
        summary.get("tires_price"),
    )
    shipping_cents = _first_money_candidate_to_cents(
        pricing.get("shippingFee"),
        pricing.get("shipping_fee"),
        pricing.get("shipping"),
        summary.get("Shipping fees"),
        summary.get("Shipping Fee"),
        summary.get("shipping_fees"),
        summary.get("shipping"),
    )
    tax_cents = _first_money_candidate_to_cents(
        pricing.get("taxTotal"),
        pricing.get("tax_total"),
        pricing.get("taxes"),
        summary.get("Taxes"),
        summary.get("taxes"),
        summary.get("line_3"),
    )
    total_cents = _application_cash_total_cents(application)

    if total_cents is not None:
        known_parts = [
            subtotal_cents if subtotal_cents is not None else 0,
            shipping_cents if shipping_cents is not None else 0,
            tax_cents if tax_cents is not None else 0,
        ]
        known_sum = sum(known_parts)
        if subtotal_cents is None and shipping_cents is not None and tax_cents is not None and total_cents >= known_sum:
            subtotal_cents = total_cents - shipping_cents - tax_cents
        elif subtotal_cents is not None and shipping_cents is None and tax_cents is not None and total_cents >= subtotal_cents + tax_cents:
            shipping_cents = total_cents - subtotal_cents - tax_cents
        elif subtotal_cents is not None and shipping_cents is not None and tax_cents is None and total_cents >= subtotal_cents + shipping_cents:
            tax_cents = total_cents - subtotal_cents - shipping_cents

    return {
        "subtotal_cents": subtotal_cents,
        "shipping_cents": shipping_cents,
        "tax_cents": tax_cents,
        "total_cents": total_cents,
    }


def _latest_order_from_finance_capture_context(application: FinanceApplication) -> Order | None:
    target_application_id = str(application.id)
    captured_at = application.captured_at or application.created_at
    min_created_at = captured_at - timedelta(days=14)
    orders = Order.objects.filter(created_at__gte=min_created_at).order_by("-created_at")[:600]
    for order in orders:
        context = _order_capture_context(order)
        if str(context.get("application_id") or "").strip() == target_application_id:
            return order
    return None


def _create_or_update_finance_application_order(application: FinanceApplication) -> Order:
    _reconcile_orders_from_capture(application)
    existing = _latest_order_from_finance_capture_context(application)
    if existing:
        return existing

    session_id = _finance_order_session_id(application)
    order, _created = Order.objects.get_or_create(
        stripe_session_id=session_id,
        defaults={
            "source": Order.SOURCE_FINANCE_APPROVAL,
            "order_type": Order.ORDER_TYPE_FINANCE,
            "status": Order.STATUS_PAID,
            "finance_application": application,
        },
    )

    update_fields: list[str] = []
    contact = _contact_from_finance_application(application)
    address = _address_from_finance_application(application)
    amounts = _finance_application_amount_breakdown_cents(application)
    order_reference = _finance_application_order_reference(application)

    if application.user_id and order.user_id != application.user_id:
        order.user = application.user
        update_fields.append("user")

    if order.order_type != Order.ORDER_TYPE_FINANCE:
        order.order_type = Order.ORDER_TYPE_FINANCE
        update_fields.append("order_type")

    if order.finance_application_id != application.id:
        order.finance_application = application
        update_fields.append("finance_application")

    if order.source != Order.SOURCE_FINANCE_APPROVAL:
        order.source = Order.SOURCE_FINANCE_APPROVAL
        update_fields.append("source")

    if order.status in {
        Order.STATUS_PENDING,
        Order.STATUS_PAYMENT_FAILED,
        Order.STATUS_CANCELLED,
    }:
        order.status = Order.STATUS_PAID
        update_fields.append("status")

    finance_event_id = f"finance_approved_{application.id}"
    if order.stripe_session_id == session_id and order.stripe_event_id != finance_event_id:
        order.stripe_event_id = finance_event_id
        update_fields.append("stripe_event_id")

    if order.stripe_session_id == session_id and not order.stripe_payment_intent_id:
        order.stripe_payment_intent_id = f"finapp_{str(application.id).replace('-', '')}"
        update_fields.append("stripe_payment_intent_id")

    if order_reference and not order.widget_order_id:
        order.widget_order_id = order_reference
        update_fields.append("widget_order_id")

    currency = str(
        (application.pricing.get("currency") if isinstance(application.pricing, dict) else "")
        or order.currency
        or "cad"
    ).strip().lower()
    if currency and currency != order.currency:
        order.currency = currency
        update_fields.append("currency")

    subtotal_cents = amounts.get("subtotal_cents")
    if subtotal_cents is not None and (order.subtotal_amount_cents is None or order.stripe_session_id == session_id):
        if order.subtotal_amount_cents != subtotal_cents:
            order.subtotal_amount_cents = subtotal_cents
            update_fields.append("subtotal_amount_cents")

    shipping_cents = amounts.get("shipping_cents")
    if shipping_cents is not None and (order.shipping_amount_cents is None or order.stripe_session_id == session_id):
        if order.shipping_amount_cents != shipping_cents:
            order.shipping_amount_cents = shipping_cents
            update_fields.append("shipping_amount_cents")

    tax_cents = amounts.get("tax_cents")
    if tax_cents is not None and (order.tax_amount_cents is None or order.stripe_session_id == session_id):
        if order.tax_amount_cents != tax_cents:
            order.tax_amount_cents = tax_cents
            update_fields.append("tax_amount_cents")

    total_cents = amounts.get("total_cents")
    if total_cents is not None and (order.total_amount_cents is None or order.stripe_session_id == session_id):
        if order.total_amount_cents != total_cents:
            order.total_amount_cents = total_cents
            update_fields.append("total_amount_cents")

    customer_email = _safe_email(contact.get("email"))
    if customer_email and (not order.customer_email or order.stripe_session_id == session_id):
        if order.customer_email != customer_email:
            order.customer_email = customer_email
            order.customer_email_normalized = _normalize_email(customer_email)
            update_fields.extend(["customer_email", "customer_email_normalized"])

    customer_name = str(contact.get("name") or "").strip()
    if customer_name and (not order.customer_name or order.stripe_session_id == session_id):
        if order.customer_name != customer_name:
            order.customer_name = customer_name
            update_fields.append("customer_name")
    if customer_name and (not order.shipping_name or order.stripe_session_id == session_id):
        if order.shipping_name != customer_name:
            order.shipping_name = customer_name
            update_fields.append("shipping_name")

    customer_phone = str(contact.get("phone") or "").strip()
    if customer_phone and (not order.customer_phone or order.stripe_session_id == session_id):
        if order.customer_phone != customer_phone:
            order.customer_phone = customer_phone
            update_fields.append("customer_phone")
    if customer_phone and (not order.shipping_phone or order.stripe_session_id == session_id):
        if order.shipping_phone != customer_phone:
            order.shipping_phone = customer_phone
            update_fields.append("shipping_phone")

    address_line1 = str(address.get("line1") or "").strip()
    if address_line1 and (not order.shipping_address_line1 or order.stripe_session_id == session_id):
        if order.shipping_address_line1 != address_line1:
            order.shipping_address_line1 = address_line1
            update_fields.append("shipping_address_line1")

    address_line2 = str(address.get("line2") or "").strip()
    if address_line2 and (not order.shipping_address_line2 or order.stripe_session_id == session_id):
        if order.shipping_address_line2 != address_line2:
            order.shipping_address_line2 = address_line2
            update_fields.append("shipping_address_line2")

    shipping_city = str(address.get("city") or "").strip()
    if shipping_city and (not order.shipping_city or order.stripe_session_id == session_id):
        if order.shipping_city != shipping_city:
            order.shipping_city = shipping_city
            update_fields.append("shipping_city")

    shipping_state = str(address.get("state") or "").strip()
    if shipping_state and (not order.shipping_state or order.stripe_session_id == session_id):
        if order.shipping_state != shipping_state:
            order.shipping_state = shipping_state
            update_fields.append("shipping_state")

    shipping_postal = str(address.get("postal_code") or "").strip()
    if shipping_postal and (not order.shipping_postal_code or order.stripe_session_id == session_id):
        if order.shipping_postal_code != shipping_postal:
            order.shipping_postal_code = shipping_postal
            update_fields.append("shipping_postal_code")

    shipping_country = _normalize_country(str(address.get("country") or ""), "")
    if shipping_country and (not order.shipping_country or order.stripe_session_id == session_id):
        if order.shipping_country != shipping_country:
            order.shipping_country = shipping_country
            update_fields.append("shipping_country")

    if not order.paid_at:
        order.paid_at = timezone.now()
        update_fields.append("paid_at")

    if update_fields:
        order.save(update_fields=[*dict.fromkeys(update_fields), "updated_at"])

    _merge_capture_context_into_order(order, application)
    _apply_shipping_from_finance_application(order, application)
    return order


def _trigger_shipping_for_approved_finance_application(
    application: FinanceApplication,
    *,
    event_type: str = "finance.application.approved",
) -> Order | None:
    if application.status != FinanceApplication.STATUS_APPROVED:
        return None

    order = _create_or_update_finance_application_order(application)
    _process_paid_order_for_shipment(
        order,
        event_type,
        {
            "source": "finance_approval",
            "application_id": str(application.id),
            "application_status": application.status,
        },
    )
    return order


def _reconcile_orders_from_checkout_capture(capture: CheckoutCapture) -> None:
    reference = _checkout_capture_order_reference(capture)
    normalized_reference = _normalize_order_reference(reference)
    contact = _contact_from_checkout_capture(capture)
    capture_email = _normalize_email(contact.get("email"))
    capture_phone = _normalize_phone(contact.get("phone"))
    capture_name = _normalize_person_name(contact.get("name"))
    capture_amount_cents = _checkout_capture_cash_total_cents(capture)
    captured_at = capture.captured_at or capture.created_at

    if (
        not normalized_reference
        and not capture_email
        and not capture_phone
        and not capture_name
        and not capture_amount_cents
    ):
        return

    candidate_statuses = {
        Order.STATUS_PENDING,
        Order.STATUS_PAID,
        Order.STATUS_SHIPMENT_PENDING,
        Order.STATUS_EXCEPTION,
    }
    min_created_at = captured_at - timedelta(days=1)
    orders = list(
        Order.objects.filter(status__in=candidate_statuses, created_at__gte=min_created_at)
        .order_by("-created_at")
        .select_related("shipment")[:240]
    )

    best_order: Order | None = None
    best_score = -1
    best_signals: dict[str, bool] = {}

    for order in orders:
        match_by_reference = bool(
            normalized_reference and _normalize_order_reference(order.widget_order_id) == normalized_reference
        )
        match_by_email = bool(capture_email and _normalize_email(order.customer_email) == capture_email)
        match_by_phone = bool(capture_phone and _normalize_phone(order.customer_phone) == capture_phone)
        order_name = _normalize_person_name(_first_non_empty(order.shipping_name, order.customer_name))
        match_by_name = bool(capture_name and order_name and capture_name == order_name)

        score = 0
        if match_by_reference:
            score += 120
        if match_by_email:
            score += 90
        if match_by_phone:
            score += 80
        if match_by_name:
            score += 50

        if capture_amount_cents and order.total_amount_cents:
            if abs(order.total_amount_cents - capture_amount_cents) <= 1:
                score += 35

        delta_seconds = abs((captured_at - order.created_at).total_seconds())
        if delta_seconds <= 45 * 60:
            score += 15
        elif delta_seconds <= 3 * 60 * 60:
            score += 8
        elif delta_seconds <= 24 * 60 * 60:
            score += 3

        if not order.shipping_address_line1:
            score += 5

        if score > best_score:
            best_score = score
            best_order = order
            best_signals = {
                "match_by_reference": match_by_reference,
                "match_by_email": match_by_email,
                "match_by_phone": match_by_phone,
                "match_by_name": match_by_name,
            }

    if not best_order:
        return

    has_strong_signal = any(best_signals.values())
    if not has_strong_signal:
        if not (capture_amount_cents and best_order.total_amount_cents):
            return
        if abs(best_order.total_amount_cents - capture_amount_cents) > 1:
            return

        fallback_window_seconds = 48 * 60 * 60
        close_candidates = [
            order
            for order in orders
            if order.total_amount_cents and abs(order.total_amount_cents - capture_amount_cents) <= 1
            and abs((captured_at - order.created_at).total_seconds()) <= fallback_window_seconds
        ]
        if len(close_candidates) != 1:
            return

    _merge_checkout_capture_context_into_order(best_order, capture)
    _apply_shipping_from_checkout_capture(best_order, capture)
    capture.matched_order = best_order
    capture.matched_at = timezone.now()
    capture.save(update_fields=["matched_order", "matched_at", "updated_at"])
    _process_paid_order_for_shipment(
        best_order,
        "order.capture.reconcile",
        {
            "source": "order_capture",
            "checkout_capture_id": str(capture.id),
            "match_score": best_score,
            "matched_by_reference": best_signals.get("match_by_reference", False),
            "matched_by_email": best_signals.get("match_by_email", False),
            "matched_by_phone": best_signals.get("match_by_phone", False),
            "matched_by_name": best_signals.get("match_by_name", False),
        },
    )
    return


def _apply_shipping_from_finance_application(order: Order, application: FinanceApplication) -> None:
    address = _address_from_finance_application(application)
    contact = _contact_from_finance_application(application)
    capture_has_contact = any(
        str(contact.get(field) or "").strip() for field in ("name", "phone", "email")
    )
    capture_has_address = any(
        str(address.get(field) or "").strip()
        for field in ("line1", "city", "state", "postal_code", "country")
    )
    prefer_capture_contact = capture_has_contact
    prefer_capture_address = capture_has_address

    update_fields: list[str] = []

    next_name = (
        _first_non_empty(contact.get("name"), order.shipping_name)
        if prefer_capture_contact
        else _first_non_empty(order.shipping_name, contact.get("name"))
    )
    if next_name != order.shipping_name:
        order.shipping_name = next_name
        update_fields.append("shipping_name")

    next_phone = (
        _first_non_empty(contact.get("phone"), order.shipping_phone, order.customer_phone)
        if prefer_capture_contact
        else _first_non_empty(order.shipping_phone, contact.get("phone"), order.customer_phone)
    )
    if next_phone != order.shipping_phone:
        order.shipping_phone = next_phone
        update_fields.append("shipping_phone")

    next_line1 = (
        _first_non_empty(address.get("line1"), order.shipping_address_line1)
        if prefer_capture_address
        else _first_non_empty(order.shipping_address_line1, address.get("line1"))
    )
    if next_line1 != order.shipping_address_line1:
        order.shipping_address_line1 = next_line1
        update_fields.append("shipping_address_line1")

    next_line2 = (
        _first_non_empty(address.get("line2"), order.shipping_address_line2)
        if prefer_capture_address
        else _first_non_empty(order.shipping_address_line2, address.get("line2"))
    )
    if next_line2 != order.shipping_address_line2:
        order.shipping_address_line2 = next_line2
        update_fields.append("shipping_address_line2")

    next_city = (
        _first_non_empty(address.get("city"), order.shipping_city)
        if prefer_capture_address
        else _first_non_empty(order.shipping_city, address.get("city"))
    )
    if next_city != order.shipping_city:
        order.shipping_city = next_city
        update_fields.append("shipping_city")

    next_state = (
        _first_non_empty(address.get("state"), order.shipping_state)
        if prefer_capture_address
        else _first_non_empty(order.shipping_state, address.get("state"))
    )
    if next_state != order.shipping_state:
        order.shipping_state = next_state
        update_fields.append("shipping_state")

    next_postal = (
        _first_non_empty(address.get("postal_code"), order.shipping_postal_code)
        if prefer_capture_address
        else _first_non_empty(order.shipping_postal_code, address.get("postal_code"))
    )
    if next_postal != order.shipping_postal_code:
        order.shipping_postal_code = next_postal
        update_fields.append("shipping_postal_code")

    country_candidate = (
        _first_non_empty(address.get("country"), order.shipping_country)
        if prefer_capture_address
        else _first_non_empty(order.shipping_country, address.get("country"))
    )
    normalized_country = _normalize_country(country_candidate, "") if country_candidate else ""
    if normalized_country != order.shipping_country:
        order.shipping_country = normalized_country
        update_fields.append("shipping_country")

    if not order.customer_name and contact.get("name"):
        order.customer_name = str(contact.get("name") or "")
        update_fields.append("customer_name")
    if not order.customer_phone and contact.get("phone"):
        order.customer_phone = str(contact.get("phone") or "")
        update_fields.append("customer_phone")
    if not order.customer_email and contact.get("email"):
        order.customer_email = _safe_email(str(contact.get("email") or ""))
        order.customer_email_normalized = _normalize_email(order.customer_email)
        update_fields.extend(["customer_email", "customer_email_normalized"])

    if update_fields:
        order.save(update_fields=[*dict.fromkeys(update_fields), "updated_at"])


def _apply_shipping_from_checkout_capture(order: Order, capture: CheckoutCapture) -> None:
    address = _address_from_checkout_capture(capture)
    contact = _contact_from_checkout_capture(capture)
    capture_has_contact = any(
        str(contact.get(field) or "").strip() for field in ("name", "phone", "email")
    )
    capture_has_address = any(
        str(address.get(field) or "").strip()
        for field in ("line1", "city", "state", "postal_code", "country")
    )
    prefer_capture_contact = capture_has_contact
    prefer_capture_address = capture_has_address

    update_fields: list[str] = []

    next_name = (
        _first_non_empty(contact.get("name"), order.shipping_name)
        if prefer_capture_contact
        else _first_non_empty(order.shipping_name, contact.get("name"))
    )
    if next_name != order.shipping_name:
        order.shipping_name = next_name
        update_fields.append("shipping_name")

    next_phone = (
        _first_non_empty(contact.get("phone"), order.shipping_phone, order.customer_phone)
        if prefer_capture_contact
        else _first_non_empty(order.shipping_phone, contact.get("phone"), order.customer_phone)
    )
    if next_phone != order.shipping_phone:
        order.shipping_phone = next_phone
        update_fields.append("shipping_phone")

    next_line1 = (
        _first_non_empty(address.get("line1"), order.shipping_address_line1)
        if prefer_capture_address
        else _first_non_empty(order.shipping_address_line1, address.get("line1"))
    )
    if next_line1 != order.shipping_address_line1:
        order.shipping_address_line1 = next_line1
        update_fields.append("shipping_address_line1")

    next_line2 = (
        _first_non_empty(address.get("line2"), order.shipping_address_line2)
        if prefer_capture_address
        else _first_non_empty(order.shipping_address_line2, address.get("line2"))
    )
    if next_line2 != order.shipping_address_line2:
        order.shipping_address_line2 = next_line2
        update_fields.append("shipping_address_line2")

    next_city = (
        _first_non_empty(address.get("city"), order.shipping_city)
        if prefer_capture_address
        else _first_non_empty(order.shipping_city, address.get("city"))
    )
    if next_city != order.shipping_city:
        order.shipping_city = next_city
        update_fields.append("shipping_city")

    next_state = (
        _first_non_empty(address.get("state"), order.shipping_state)
        if prefer_capture_address
        else _first_non_empty(order.shipping_state, address.get("state"))
    )
    if next_state != order.shipping_state:
        order.shipping_state = next_state
        update_fields.append("shipping_state")

    next_postal = (
        _first_non_empty(address.get("postal_code"), order.shipping_postal_code)
        if prefer_capture_address
        else _first_non_empty(order.shipping_postal_code, address.get("postal_code"))
    )
    if next_postal != order.shipping_postal_code:
        order.shipping_postal_code = next_postal
        update_fields.append("shipping_postal_code")

    country_candidate = (
        _first_non_empty(address.get("country"), order.shipping_country)
        if prefer_capture_address
        else _first_non_empty(order.shipping_country, address.get("country"))
    )
    normalized_country = _normalize_country(country_candidate, "") if country_candidate else ""
    if normalized_country != order.shipping_country:
        order.shipping_country = normalized_country
        update_fields.append("shipping_country")

    if not order.customer_name and contact.get("name"):
        order.customer_name = str(contact.get("name") or "")
        update_fields.append("customer_name")
    if not order.customer_phone and contact.get("phone"):
        order.customer_phone = str(contact.get("phone") or "")
        update_fields.append("customer_phone")
    if not order.customer_email and contact.get("email"):
        order.customer_email = _safe_email(str(contact.get("email") or ""))
        order.customer_email_normalized = _normalize_email(order.customer_email)
        update_fields.extend(["customer_email", "customer_email_normalized"])

    if update_fields:
        order.save(update_fields=[*dict.fromkeys(update_fields), "updated_at"])


def _apply_shipping_fallback_from_finance_application(order: Order) -> None:
    if (
        order.shipping_address_line1
        and order.shipping_city
        and order.shipping_postal_code
        and order.shipping_country
        and (order.shipping_phone or order.customer_phone)
        and (order.shipping_name or order.customer_name)
    ):
        return

    application = _latest_finance_application_for_contact(order.customer_email, order.customer_phone)
    if not application and order.widget_order_id:
        application = _latest_finance_application_for_widget_order(order.widget_order_id)
    if not application:
        return
    _apply_shipping_from_finance_application(order, application)


def _apply_shipping_fallback_from_checkout_capture(order: Order) -> None:
    if (
        order.shipping_address_line1
        and order.shipping_city
        and order.shipping_postal_code
        and order.shipping_country
        and (order.shipping_phone or order.customer_phone)
        and (order.shipping_name or order.customer_name)
    ):
        return

    capture = _latest_checkout_capture_for_contact(order.customer_email, order.customer_phone)
    if not capture and order.widget_order_id:
        capture = _latest_checkout_capture_for_widget_order(order.widget_order_id)
    if not capture:
        # Fallback for charge flows with missing contact and unusable widget order ids.
        capture = _latest_checkout_capture_for_order_amount(order)
    if not capture:
        return

    _merge_checkout_capture_context_into_order(order, capture)
    _apply_shipping_from_checkout_capture(order, capture)
    if not capture.matched_order_id:
        capture.matched_order = order
        capture.matched_at = timezone.now()
        capture.save(update_fields=["matched_order", "matched_at", "updated_at"])


def _apply_shipping_fallback_from_captures(order: Order) -> None:
    _apply_shipping_fallback_from_finance_application(order)
    _apply_shipping_fallback_from_checkout_capture(order)


def _order_has_required_shipping_address(order: Order) -> bool:
    return bool(
        str(order.shipping_address_line1 or "").strip()
        and str(order.shipping_city or "").strip()
        and str(order.shipping_state or "").strip()
        and str(order.shipping_postal_code or "").strip()
        and str(order.shipping_country or "").strip()
    )


def _order_ready_for_shipment(order: Order) -> bool:
    has_name = bool(str(order.shipping_name or order.customer_name or order.customer_email or "").strip())
    has_phone = bool(
        str(
            order.shipping_phone
            or order.customer_phone
            or _setting("FEDEX_RECIPIENT_FALLBACK_PHONE", "")
            or ""
        ).strip()
    )
    return has_name and has_phone and _order_has_required_shipping_address(order)


def _split_full_name(full_name: str) -> tuple[str, str]:
    text = str(full_name or "").strip()
    if not text:
        return "", ""
    parts = [part for part in text.split() if part]
    if not parts:
        return "", ""
    if len(parts) == 1:
        return parts[0], ""
    return parts[0], " ".join(parts[1:])


def _send_customer_account_email(user: User, plaintext_password: str = "") -> None:
    if _setting("AUTO_CUSTOMER_ACCOUNT_EMAIL", "true").lower() in {"0", "false", "no"}:
        return
    email = _normalize_email(user.email)
    if not email:
        return

    frontend_url = _setting("CUSTOMER_PORTAL_URL", "https://www.simplytires.ca").rstrip("/")
    login_url = f"{frontend_url}/login"
    setup_url = f"{frontend_url}/forgot-password?email={urllib.parse.quote(email)}"
    from_email = _setting("ORDER_PREP_FROM_EMAIL", _setting("DEFAULT_FROM_EMAIL", "no-reply@simplytires.ca"))

    body_lines = [
        "Your Simply Tires account was created automatically after your order payment.",
        "",
        f"Login URL: {login_url}",
        f"Email: {email}",
    ]
    if plaintext_password:
        body_lines.extend(
            [
                f"Temporary password: {plaintext_password}",
                "",
                "Please login and change your password.",
            ]
        )
    else:
        body_lines.extend(
            [
                "Set your password here:",
                setup_url,
            ]
        )

    try:
        EmailMessage(
            subject="Simply Tires Account Created",
            body="\n".join(body_lines),
            from_email=from_email or None,
            to=[email],
        ).send(fail_silently=False)
    except Exception:  # noqa: BLE001
        pass


def _ensure_customer_user_for_order(order: Order) -> User | None:
    if order.user_id:
        return order.user

    email = _normalize_email(order.customer_email)
    phone = _first_non_empty(order.customer_phone, order.shipping_phone)

    found_user = User.objects.filter(username=email).first() if email else None
    if not found_user and phone:
        found_user = _user_by_phone(phone)

    if found_user:
        order.user = found_user
        order.save(update_fields=["user", "updated_at"])
        if phone:
            profile, _ = CustomerProfile.objects.get_or_create(user=found_user)
            if profile.phone != phone:
                profile.phone = phone
                profile.save(update_fields=["phone", "updated_at"])
        return found_user

    if not email:
        return None

    full_name = _first_non_empty(order.customer_name, order.shipping_name)
    first_name, last_name = _split_full_name(full_name)
    if not first_name:
        first_name = "Customer"
    try:
        created_user = User.objects.create(
            username=email,
            email=email,
            first_name=first_name[:150],
            last_name=last_name[:150],
        )
        created_user.set_unusable_password()
        created_user.save(update_fields=["password"])
    except IntegrityError:
        created_user = User.objects.filter(username=email).first()
        if not created_user:
            return None

    profile, _ = CustomerProfile.objects.get_or_create(
        user=created_user,
        defaults={"phone": phone},
    )
    if phone and profile.phone != phone:
        profile.phone = phone
        profile.save(update_fields=["phone", "updated_at"])

    order.user = created_user
    order.save(update_fields=["user", "updated_at"])

    if not created_user.has_usable_password():
        _send_customer_account_email(created_user)
    return created_user


def _checkout_payload_dict(order: Order) -> dict:
    return order.checkout_payload if isinstance(order.checkout_payload, dict) else {}


def _has_order_email_flag(order: Order, flag: str) -> bool:
    payload = _checkout_payload_dict(order)
    flags = payload.get("_simplytires_email_flags") if isinstance(payload.get("_simplytires_email_flags"), dict) else {}
    return bool(flags.get(flag))


def _mark_order_email_flag(order: Order, flag: str) -> None:
    payload = dict(_checkout_payload_dict(order))
    flags = payload.get("_simplytires_email_flags") if isinstance(payload.get("_simplytires_email_flags"), dict) else {}
    next_flags = dict(flags)
    if next_flags.get(flag):
        return
    next_flags[flag] = True
    payload["_simplytires_email_flags"] = next_flags
    order.checkout_payload = payload
    order.save(update_fields=["checkout_payload", "updated_at"])


def _build_order_from_charge(event_id: str, raw_charge: dict) -> Order | None:
    charge_id = str(raw_charge.get("id") or "").strip()
    if not charge_id:
        return None

    expanded_charge = _stripe_expand_charge(charge_id)
    charge = expanded_charge or raw_charge

    metadata = charge.get("metadata") if isinstance(charge.get("metadata"), dict) else {}
    billing_details = charge.get("billing_details") if isinstance(charge.get("billing_details"), dict) else {}
    shipping = charge.get("shipping") if isinstance(charge.get("shipping"), dict) else {}

    shipping_address = _stripe_address(shipping.get("address"))
    billing_address = _stripe_address(billing_details.get("address"))
    merged_address = _coalesce_address(_coalesce_address(shipping_address, billing_address), _metadata_address(metadata))

    email = _safe_email(
        _first_non_empty(
            str(billing_details.get("email") or ""),
            str(charge.get("receipt_email") or ""),
            _read_metadata_string(metadata, ("customer_email", "email", "user_email")),
        )
    )
    user = _lookup_user_for_order(metadata, email)

    description = str(charge.get("description") or "").strip()
    widget_order_id = _first_non_empty(
        _read_metadata_string(metadata, ("order_id", "widget_order_id", "cart_id", "tireconnect_order_id")),
        _extract_order_reference(description),
    )
    stripe_session_id = _first_non_empty(
        _read_metadata_string(metadata, ("checkout_session_id", "stripe_session_id", "session_id")),
        charge_id,
    )

    order, _created = Order.objects.get_or_create(
        stripe_session_id=stripe_session_id,
        defaults={
            "source": Order.SOURCE_STRIPE_WEBHOOK,
            "order_type": Order.ORDER_TYPE_CASH,
            "status": Order.STATUS_PENDING,
        },
    )

    if user:
        order.user = user
    order.source = Order.SOURCE_STRIPE_WEBHOOK
    order.order_type = Order.ORDER_TYPE_CASH
    order.stripe_event_id = event_id
    order.stripe_session_id = stripe_session_id
    order.stripe_payment_intent_id = str(charge.get("payment_intent") or "")
    order.stripe_customer_id = str(charge.get("customer") or "")
    order.widget_order_id = _first_non_empty(widget_order_id, order.widget_order_id)

    existing_payload = order.checkout_payload if isinstance(order.checkout_payload, dict) else {}
    if existing_payload and existing_payload.get("id") and str(existing_payload.get("id", "")).startswith("cs_"):
        merged_payload = dict(existing_payload)
        merged_payload["latest_charge"] = charge
        order.checkout_payload = merged_payload
    else:
        order.checkout_payload = charge

    order.currency = str(charge.get("currency") or order.currency or "cad").lower()

    total_amount = _safe_int(charge.get("amount"))
    if total_amount is not None:
        order.total_amount_cents = total_amount

    metadata_shipping = _safe_int(
        _read_metadata_string(metadata, ("shipping_amount_cents", "shipping_amount", "shipping_cents"))
    )
    if metadata_shipping is not None:
        order.shipping_amount_cents = metadata_shipping

    metadata_tax = _safe_int(_read_metadata_string(metadata, ("tax_amount_cents", "tax_amount", "tax_cents")))
    if metadata_tax is not None:
        order.tax_amount_cents = metadata_tax

    order.customer_email = _first_non_empty(email, order.customer_email)
    order.customer_email_normalized = _normalize_email(order.customer_email)
    order.customer_name = _first_non_empty(str(billing_details.get("name") or ""), order.customer_name)
    order.customer_phone = _first_non_empty(str(billing_details.get("phone") or ""), order.customer_phone)

    order.shipping_name = _first_non_empty(str(shipping.get("name") or ""), order.shipping_name, order.customer_name)
    order.shipping_phone = _first_non_empty(str(shipping.get("phone") or ""), order.shipping_phone, order.customer_phone)
    order.shipping_address_line1 = _first_non_empty(merged_address.get("line1"), order.shipping_address_line1)
    order.shipping_address_line2 = _first_non_empty(merged_address.get("line2"), order.shipping_address_line2)
    order.shipping_city = _first_non_empty(merged_address.get("city"), order.shipping_city)
    order.shipping_state = _first_non_empty(merged_address.get("state"), order.shipping_state)
    order.shipping_postal_code = _first_non_empty(merged_address.get("postal_code"), order.shipping_postal_code)
    country_candidate = _first_non_empty(merged_address.get("country"), order.shipping_country)
    order.shipping_country = _normalize_country(country_candidate, "") if country_candidate else ""

    paid_at = _stripe_iso_from_unix(charge.get("created"))
    if paid_at:
        order.paid_at = paid_at

    status_text = str(charge.get("status") or "").strip().lower()
    is_paid = bool(charge.get("paid")) or status_text == "succeeded"
    if is_paid:
        if order.status not in {
            Order.STATUS_SHIPMENT_CREATED,
            Order.STATUS_IN_TRANSIT,
            Order.STATUS_OUT_FOR_DELIVERY,
            Order.STATUS_DELIVERED,
        }:
            order.status = Order.STATUS_PAID

    order.save()
    _apply_shipping_fallback_from_captures(order)
    return order


def _freightcom_shipper_setting(name: str, fallback_name: str = "") -> str:
    value = _setting(name)
    if value:
        return value
    if fallback_name:
        return _setting(fallback_name)
    return ""


def _freightcom_signature_requirement() -> str:
    value = str(_setting("FREIGHTCOM_SIGNATURE_REQUIREMENT", "not-required")).strip().lower()
    if value in {"adult-required", "required", "not-required"}:
        return value
    return "not-required"


def _freightcom_phone_payload(value: str, fallback: str = "0000000000") -> dict:
    digits = _normalize_phone(value) or _normalize_phone(fallback)
    if not digits:
        digits = "0000000000"
    return {"number": digits}


def _freightcom_origin_payload() -> dict:
    line1 = _freightcom_shipper_setting("FREIGHTCOM_SHIPPER_ADDRESS1", "FEDEX_SHIPPER_ADDRESS1") or "Unknown address"
    line2 = _freightcom_shipper_setting("FREIGHTCOM_SHIPPER_ADDRESS2", "FEDEX_SHIPPER_ADDRESS2")
    email = _freightcom_shipper_setting("FREIGHTCOM_SHIPPER_EMAIL", "ORDER_PREP_FROM_EMAIL")

    payload = {
        "name": _freightcom_shipper_setting("FREIGHTCOM_SHIPPER_NAME", "FEDEX_SHIPPER_COMPANY")
        or _freightcom_shipper_setting("FREIGHTCOM_SHIPPER_CONTACT", "FEDEX_SHIPPER_NAME")
        or "Simply Tires",
        "contact_name": _freightcom_shipper_setting("FREIGHTCOM_SHIPPER_CONTACT", "FEDEX_SHIPPER_NAME")
        or "Shipping Desk",
        "address": {
            "address_line_1": line1,
            "city": _freightcom_shipper_setting("FREIGHTCOM_SHIPPER_CITY", "FEDEX_SHIPPER_CITY") or "Unknown",
            "region": _freightcom_shipper_setting("FREIGHTCOM_SHIPPER_STATE", "FEDEX_SHIPPER_STATE") or "ON",
            "country": _normalize_country(
                _freightcom_shipper_setting("FREIGHTCOM_SHIPPER_COUNTRY", "FEDEX_SHIPPER_COUNTRY") or "CA"
            ),
            "postal_code": _normalize_postal(
                _freightcom_shipper_setting("FREIGHTCOM_SHIPPER_POSTAL_CODE", "FEDEX_SHIPPER_POSTAL_CODE")
            )
            or "A1A1A1",
        },
        "phone_number": _freightcom_phone_payload(
            _freightcom_shipper_setting("FREIGHTCOM_SHIPPER_PHONE", "FEDEX_SHIPPER_PHONE"),
            "0000000000",
        ),
        "residential": False,
    }
    if line2:
        payload["address"]["address_line_2"] = line2
    if email:
        payload["email_addresses"] = [email]
    return payload


def _freightcom_destination_payload_for_quote(
    *,
    country: str,
    state: str,
    postal_code: str,
    city: str,
) -> dict:
    line1 = _setting(
        "FREIGHTCOM_RATE_DESTINATION_ADDRESS1",
        _setting("FEDEX_SHIPPER_ADDRESS1", "Unknown address"),
    )
    line2 = _setting(
        "FREIGHTCOM_RATE_DESTINATION_ADDRESS2",
        _setting("FEDEX_SHIPPER_ADDRESS2", ""),
    )
    contact_name = _setting(
        "FREIGHTCOM_RATE_CONTACT_NAME",
        _setting("FEDEX_SHIPPER_NAME", "Customer"),
    )
    email = _setting("FREIGHTCOM_RATE_EMAIL", "")
    destination_country = _normalize_country(
        str(country or "").strip()
        or _setting("FREIGHTCOM_RATE_DESTINATION_COUNTRY", _setting("FEDEX_SHIPPER_COUNTRY", "CA"))
    )
    destination_state = _normalize_state_code(
        str(state or "").strip()
        or _setting("FREIGHTCOM_RATE_DESTINATION_STATE", _setting("FEDEX_SHIPPER_STATE", "ON"))
    ) or "ON"
    destination_postal = _normalize_postal(
        str(postal_code or "").strip()
        or _setting("FREIGHTCOM_RATE_DESTINATION_POSTAL_CODE", _setting("FEDEX_SHIPPER_POSTAL_CODE", "A1A1A1"))
    ) or "A1A1A1"
    destination_city = str(city or "").strip() or _setting(
        "FREIGHTCOM_RATE_DESTINATION_CITY",
        _setting("FEDEX_SHIPPER_CITY", "Unknown"),
    )

    payload = {
        "name": _setting("FREIGHTCOM_RATE_DESTINATION_NAME", "Customer"),
        "contact_name": contact_name or "Customer",
        "address": {
            "address_line_1": line1 or "Unknown address",
            "city": destination_city,
            "region": destination_state,
            "country": destination_country,
            "postal_code": destination_postal,
        },
        "phone_number": _freightcom_phone_payload(_setting("FREIGHTCOM_RATE_PHONE", ""), "0000000000"),
        "residential": True,
        "ready_at": _freightcom_time_parts(9, 0, env_prefix="FREIGHTCOM_READY_AT"),
        "ready_until": _freightcom_time_parts(17, 0, env_prefix="FREIGHTCOM_READY_UNTIL"),
        "signature_requirement": _freightcom_signature_requirement(),
    }
    if line2:
        payload["address"]["address_line_2"] = line2
    if email:
        payload["email_addresses"] = [email]
    return payload


def _freightcom_destination_payload_for_order(order: Order) -> dict:
    line1 = str(order.shipping_address_line1 or "").strip() or _setting("FREIGHTCOM_RATE_DESTINATION_ADDRESS1", "Unknown address")
    line2 = str(order.shipping_address_line2 or "").strip()
    contact_name = str(order.shipping_name or order.customer_name or "Customer").strip() or "Customer"
    email = str(order.customer_email or "").strip()

    payload = {
        "name": str(order.shipping_name or order.customer_name or "Customer").strip() or "Customer",
        "contact_name": contact_name,
        "address": {
            "address_line_1": line1,
            "city": str(order.shipping_city or "").strip() or "Unknown",
            "region": _normalize_state_code(order.shipping_state) or "ON",
            "country": _normalize_country(order.shipping_country or "CA"),
            "postal_code": _normalize_postal(order.shipping_postal_code) or "A1A1A1",
        },
        "phone_number": _freightcom_phone_payload(
            str(order.shipping_phone or order.customer_phone or ""),
            _setting("FEDEX_RECIPIENT_FALLBACK_PHONE", "0000000000"),
        ),
        "residential": True,
        "ready_at": _freightcom_time_parts(9, 0, env_prefix="FREIGHTCOM_READY_AT"),
        "ready_until": _freightcom_time_parts(17, 0, env_prefix="FREIGHTCOM_READY_UNTIL"),
        "signature_requirement": _freightcom_signature_requirement(),
    }
    if line2:
        payload["address"]["address_line_2"] = line2
    if email:
        payload["email_addresses"] = [email]
    return payload


def _freightcom_package_properties(
    *,
    quantity: int,
    tire_size: str = "",
    tire_description: str = "",
) -> dict:
    package_count = max(1, int(quantity or 1))
    profile = _fedex_package_profile(tire_size=tire_size, tire_description=tire_description)
    weight_value = float(profile.get("weight_kg") or 11.0)
    length = float(profile.get("length_cm") or 66)
    width = float(profile.get("width_cm") or 66)
    height = float(profile.get("height_cm") or 30)

    weight_unit = str(_setting("FREIGHTCOM_WEIGHT_UNIT", _setting("FEDEX_WEIGHT_UNITS", "KG"))).strip().lower()
    if weight_unit not in {"kg", "lb", "g", "oz"}:
        weight_unit = "kg"

    dimension_unit = str(_setting("FREIGHTCOM_DIMENSION_UNIT", _setting("FEDEX_DIMENSION_UNITS", "CM"))).strip().lower()
    if dimension_unit not in {"mm", "cm", "m", "in", "ft"}:
        dimension_unit = "cm"

    description = _setting("FREIGHTCOM_PACKAGE_DESCRIPTION", "Tires")
    packages: list[dict] = []
    for _ in range(package_count):
        packages.append(
            {
                "measurements": {
                    "weight": {"unit": weight_unit, "value": round(weight_value, 2)},
                    "cuboid": {"unit": dimension_unit, "l": round(length, 2), "w": round(width, 2), "h": round(height, 2)},
                },
                "description": description or "Tires",
            }
        )

    return {"packages": packages}


def _freightcom_rate_payload(
    *,
    tire_quantity: int,
    country: str,
    state: str,
    postal_code: str,
    city: str,
    tire_size: str = "",
    tire_description: str = "",
) -> dict:
    origin = _freightcom_origin_payload()
    destination = _freightcom_destination_payload_for_quote(
        country=country,
        state=state,
        postal_code=postal_code,
        city=city,
    )
    details = {
        "origin": origin,
        "destination": destination,
        "expected_ship_date": _freightcom_date_parts(),
        "packaging_type": "package",
        "packaging_properties": _freightcom_package_properties(
            quantity=tire_quantity,
            tire_size=tire_size,
            tire_description=tire_description,
        ),
    }

    payload: dict[str, object] = {"details": details}
    preferred_service = _setting("FREIGHTCOM_SERVICE_ID", "")
    if preferred_service:
        payload["services"] = [preferred_service]
    return payload


def _freightcom_rate_payload_for_order(order: Order) -> dict:
    tire_details = _order_tire_details(order)
    details = {
        "origin": _freightcom_origin_payload(),
        "destination": _freightcom_destination_payload_for_order(order),
        "expected_ship_date": _freightcom_date_parts(),
        "packaging_type": "package",
        "packaging_properties": _freightcom_package_properties(
            quantity=_package_count_for_order(order),
            tire_size=tire_details.get("size") or "",
            tire_description=f"{tire_details.get('type') or ''} {tire_details.get('description') or ''}".strip(),
        ),
    }
    return {"details": details}


def _freightcom_payment_method_id() -> str:
    configured = _setting("FREIGHTCOM_PAYMENT_METHOD_ID", "").strip()
    now = time.monotonic()
    cached_value = str(_FREIGHTCOM_PAYMENT_METHOD_CACHE.get("value") or "").strip()
    cached_expires_at = float(_FREIGHTCOM_PAYMENT_METHOD_CACHE.get("expires_at") or 0.0)
    if not configured and cached_value and now < cached_expires_at:
        return cached_value

    code, payload = _freightcom_get_json("/finance/payment-methods")
    if code < 200 or code >= 300:
        return configured if configured else ""

    methods = [payload] if isinstance(payload, dict) else payload if isinstance(payload, list) else []
    configured_candidate = ""
    prepaid_candidate = ""

    for item in methods:
        if not isinstance(item, dict):
            continue
        candidate = str(item.get("id") or "").strip()
        if not candidate:
            continue
        method_type = str(item.get("type") or item.get("label") or "").strip().lower()
        is_prepaid = method_type == "prepaid" or "prepaid" in method_type
        if configured and candidate == configured:
            if is_prepaid:
                prepaid_candidate = candidate
                break
            configured_candidate = candidate
            continue
        if is_prepaid and not prepaid_candidate:
            prepaid_candidate = candidate

    selected = prepaid_candidate or ""
    if not selected and configured_candidate:
        return ""

    if selected and not configured:
        _FREIGHTCOM_PAYMENT_METHOD_CACHE["value"] = selected
        _FREIGHTCOM_PAYMENT_METHOD_CACHE["expires_at"] = now + 600
    return selected


def _freightcom_selected_rate_for_order(order: Order) -> tuple[dict | None, str]:
    payload = _freightcom_rate_payload_for_order(order)
    code, rate_response = _freightcom_post_json("/rate", payload)
    if code < 200 or code >= 300:
        detail = _find_first_value(rate_response, {"message", "detail", "error"}) or f"Freightcom rate request failed ({code})"
        return None, detail

    request_id = str(rate_response.get("request_id") or "") if isinstance(rate_response, dict) else ""
    if not request_id:
        return None, "Freightcom rate request did not return a request_id."

    poll_code, poll_payload = _freightcom_poll_rate_result(request_id)
    if poll_code < 200 or poll_code >= 300:
        detail = _find_first_value(poll_payload, {"message", "detail", "error"}) or f"Freightcom rate lookup failed ({poll_code})"
        return None, detail

    quotes = _freightcom_extract_rate_quotes(poll_payload)
    preferred_service = _setting("FREIGHTCOM_SERVICE_ID", "")
    selected = _preferred_freightcom_rate_quote(quotes, preferred_service)
    if not selected:
        return None, "Freightcom did not return a usable service quote."
    return selected, ""


def _fedex_shipper_payload() -> dict:
    country = _normalize_country(_setting("FEDEX_SHIPPER_COUNTRY", "CA"))
    shipper_lines = [line for line in [_setting("FEDEX_SHIPPER_ADDRESS1"), _setting("FEDEX_SHIPPER_ADDRESS2")] if line]
    if not shipper_lines:
        shipper_lines = ["Unknown address"]
    return {
        "contact": {
            "personName": _setting("FEDEX_SHIPPER_NAME", "Simply Tires"),
            "phoneNumber": _setting("FEDEX_SHIPPER_PHONE", "0000000000"),
            "companyName": _setting("FEDEX_SHIPPER_COMPANY", "Simply Tires"),
        },
        "address": {
            "streetLines": shipper_lines,
            "city": _setting("FEDEX_SHIPPER_CITY"),
            "stateOrProvinceCode": _setting("FEDEX_SHIPPER_STATE"),
            "postalCode": _setting("FEDEX_SHIPPER_POSTAL_CODE"),
            "countryCode": country,
            "residential": False,
        },
    }


def _fedex_recipient_payload(order: Order) -> dict:
    recipient_lines = [line for line in [order.shipping_address_line1, order.shipping_address_line2] if line]
    if not recipient_lines:
        recipient_lines = [order.shipping_address_line1 or "Unknown address"]
    return {
        "contact": {
            "personName": order.shipping_name or order.customer_name or "Customer",
            "phoneNumber": order.shipping_phone or order.customer_phone or _setting("FEDEX_RECIPIENT_FALLBACK_PHONE", "0000000000"),
            "emailAddress": order.customer_email or "",
        },
        "address": {
            "streetLines": recipient_lines,
            "city": order.shipping_city,
            "stateOrProvinceCode": order.shipping_state,
            "postalCode": order.shipping_postal_code,
            "countryCode": _normalize_country(order.shipping_country or "CA"),
            "residential": True,
        },
    }


def _first_line_item_description(order: Order) -> str:
    line_items = order.line_items_payload if isinstance(order.line_items_payload, dict) else {}
    data = line_items.get("data")
    if not isinstance(data, list):
        return "Tires"
    for item in data:
        if not isinstance(item, dict):
            continue
        description = str(item.get("description") or "").strip()
        if description:
            return description[:200]
    return "Tires"


def _fedex_shipment_payload(order: Order) -> dict:
    account_number = _setting("FEDEX_ACCOUNT_NUMBER")
    if not account_number:
        return {}

    quantity = _package_count_for_order(order)
    package_count = max(1, quantity)
    tire_details = _order_tire_details(order)
    package_profile = _fedex_package_profile(
        tire_size=tire_details.get("size") or "",
        tire_description=f"{tire_details.get('type') or ''} {tire_details.get('description') or ''}".strip(),
    )
    per_package_weight = float(package_profile.get("weight_kg") or 0.0)
    length = int(package_profile.get("length_cm") or 1)
    width = int(package_profile.get("width_cm") or 1)
    height = int(package_profile.get("height_cm") or 1)
    declared = Decimal(_to_two_decimal_amount((order.total_amount_cents or 0) / 100))

    ship_date = timezone.localdate().isoformat()
    shipment_reference = order.widget_order_id or str(order.id)
    shipper_country = _normalize_country(_setting("FEDEX_SHIPPER_COUNTRY", "CA"))
    package_line_items = []
    for index in range(package_count):
        sequence = index + 1
        suffix = f"-{sequence}of{package_count}"
        base_ref_len = max(1, 35 - len(suffix))
        customer_reference = f"{shipment_reference[:base_ref_len]}{suffix}"
        package_line_items.append(
            {
                "sequenceNumber": sequence,
                "groupPackageCount": 1,
                "weight": {"units": _setting("FEDEX_WEIGHT_UNITS", "KG"), "value": per_package_weight},
                "dimensions": {
                    "length": max(length, 1),
                    "width": max(width, 1),
                    "height": max(height, 1),
                    "units": _setting("FEDEX_DIMENSION_UNITS", "CM"),
                },
                "customerReferences": [
                    {
                        "customerReferenceType": "CUSTOMER_REFERENCE",
                        "value": customer_reference,
                    }
                ],
            }
        )

    return {
        "labelResponseOptions": _setting("FEDEX_LABEL_RESPONSE_OPTIONS", "LABEL"),
        "accountNumber": {"value": account_number},
        "requestedShipment": {
            "shipDatestamp": ship_date,
            "pickupType": _setting("FEDEX_PICKUP_TYPE", "USE_SCHEDULED_PICKUP"),
            "serviceType": _setting("FEDEX_SERVICE_TYPE", "FEDEX_GROUND"),
            "packagingType": _setting("FEDEX_PACKAGING_TYPE", "YOUR_PACKAGING"),
            "shipper": _fedex_shipper_payload(),
            "recipients": [_fedex_recipient_payload(order)],
            "shippingChargesPayment": {
                "paymentType": "SENDER",
                "payor": {
                    "responsibleParty": {
                        "accountNumber": {"value": account_number},
                        "countryCode": shipper_country,
                    }
                },
            },
            "labelSpecification": {
                "imageType": _setting("FEDEX_LABEL_IMAGE_TYPE", "PDF"),
                "labelStockType": _setting("FEDEX_LABEL_STOCK_TYPE", "PAPER_85X11_TOP_HALF_LABEL"),
            },
            "rateRequestType": ["ACCOUNT"],
            "totalPackageCount": package_count,
            "requestedPackageLineItems": package_line_items,
            "totalDeclaredValue": {
                "amount": float(declared),
                "currency": (order.currency or "CAD").upper(),
            },
        },
    }


def _extract_transaction_shipment(payload: dict) -> dict:
    output = payload.get("output") if isinstance(payload.get("output"), dict) else {}
    transaction_shipments = output.get("transactionShipments")
    if isinstance(transaction_shipments, list) and transaction_shipments:
        first = transaction_shipments[0]
        if isinstance(first, dict):
            return first
    return output if isinstance(output, dict) else {}


def _extract_label_data(payload: dict) -> tuple[str, str]:
    content = _find_first_value(
        payload,
        {
            "encodedlabel",
            "label",
            "labeldata",
            "labelimage",
            "imagestream",
        },
    )
    image_type = _find_first_value(payload, {"imagetype", "labelimagetype"})
    if content and not image_type:
        try:
            decoded = base64.b64decode(content)
            if decoded.startswith(b"%PDF"):
                image_type = "PDF"
        except Exception:  # noqa: BLE001
            pass
    return content, image_type


def _collect_values(payload: object, normalized_keys: set[str]) -> list[str]:
    values: list[str] = []
    if payload is None:
        return values

    if isinstance(payload, dict):
        for key, value in payload.items():
            if _normalize_key(str(key)) in normalized_keys:
                if isinstance(value, (str, int, float)):
                    text = str(value).strip()
                    if text:
                        values.append(text)
            values.extend(_collect_values(value, normalized_keys))
        return values

    if isinstance(payload, list):
        for item in payload:
            values.extend(_collect_values(item, normalized_keys))
    return values


def _unique_non_empty(values: list[str]) -> list[str]:
    ordered: list[str] = []
    seen: set[str] = set()
    for value in values:
        text = str(value or "").strip()
        if not text:
            continue
        if len(text) < 8:
            continue
        if text in seen:
            continue
        seen.add(text)
        ordered.append(text)
    return ordered


def _extract_tracking_numbers(response_payload: dict, transaction_shipment: dict) -> list[str]:
    candidates: list[str] = []
    master = _find_first_value(transaction_shipment, {"mastertrackingnumber", "mastertrackingid"})
    if master:
        candidates.append(master)

    piece_tracking = _collect_values(
        transaction_shipment.get("pieceResponses") if isinstance(transaction_shipment.get("pieceResponses"), list) else [],
        {"trackingnumber", "trackingid"},
    )
    candidates.extend(piece_tracking)

    response_tracking = _collect_values(
        response_payload,
        {"trackingnumber", "mastertrackingnumber", "trackingid", "mastertrackingid"},
    )
    candidates.extend(response_tracking)
    return _unique_non_empty(candidates)


def _ensure_fedex_shipment(order: Order) -> Shipment | None:
    if _active_shipping_provider() == ShippingProviderSettings.PROVIDER_FREIGHTCOM:
        return _ensure_freightcom_shipment(order)

    if order.status in {
        Order.STATUS_SHIPMENT_CREATED,
        Order.STATUS_IN_TRANSIT,
        Order.STATUS_OUT_FOR_DELIVERY,
        Order.STATUS_DELIVERED,
    }:
        return getattr(order, "shipment", None)

    existing = getattr(order, "shipment", None)
    if existing and existing.tracking_number:
        return existing

    shipment = existing or Shipment(order=order)
    shipment.carrier = ShippingProviderSettings.PROVIDER_FEDEX

    payload = _fedex_shipment_payload(order)
    if not payload:
        shipment.status = Shipment.STATUS_FAILED
        shipment.package_count = 0
        shipment.tracking_numbers = []
        shipment.last_error = "FedEx account settings are incomplete."
        shipment.request_payload = {}
        shipment.response_payload = {}
        shipment.save()
        order.status = Order.STATUS_EXCEPTION
        order.shipment_requested_at = timezone.now()
        order.save(update_fields=["status", "shipment_requested_at", "updated_at"])
        return shipment

    endpoint = _setting("FEDEX_SHIP_PATH", "/ship/v1/shipments")
    code, response_payload = _fedex_post_json(endpoint, payload, context="ship")

    shipment.request_payload = payload
    shipment.response_payload = response_payload if isinstance(response_payload, dict) else {}
    shipment.last_error = ""

    order.shipment_requested_at = timezone.now()

    if code < 200 or code >= 300:
        shipment.status = Shipment.STATUS_FAILED
        shipment.package_count = 0
        shipment.tracking_numbers = []
        failure_message = _find_first_value(response_payload, {"message", "detail", "error"}) or f"FedEx shipment failed ({code})"
        if "authorize your credentials" in failure_message.lower():
            scope_hint = _fedex_scope_hint(context="ship")
            if scope_hint:
                failure_message = f"{failure_message} {scope_hint}"
        shipment.last_error = failure_message
        shipment.save()
        order.status = Order.STATUS_EXCEPTION
        order.save(update_fields=["status", "shipment_requested_at", "updated_at"])
        return shipment

    response_data = response_payload if isinstance(response_payload, dict) else {}
    transaction_shipment = _extract_transaction_shipment(response_data)
    tracking_numbers = _extract_tracking_numbers(response_data, transaction_shipment)
    tracking_number = tracking_numbers[0] if tracking_numbers else ""
    ship_date = _find_first_value(transaction_shipment, {"shipdatestamp", "shipdate", "date"})
    eta_date = _find_first_value(transaction_shipment, {"deliverydatestamp", "estimateddeliverydate"})
    fedex_shipment_id = _find_first_value(transaction_shipment, {"shipmentid", "id", "mastertrackingid"})
    transaction_id = _find_first_value(response_data, {"transactionid"})
    label_data, image_type = _extract_label_data(response_data)
    service_type = _find_first_value(transaction_shipment, {"servicetype"})
    packaging_type = _find_first_value(transaction_shipment, {"packagingtype"})
    package_count = max(
        _safe_int(_find_first_value(transaction_shipment, {"piececount", "totalpackagecount", "packagelineitemcount"})) or 0,
        _safe_int(_find_first_value(payload, {"totalpackagecount"})) or 0,
        len(tracking_numbers),
        1 if tracking_number else 0,
    )

    shipment.tracking_number = tracking_number
    shipment.tracking_numbers = tracking_numbers
    shipment.package_count = package_count
    shipment.tracking_url = _build_tracking_url(tracking_number)
    shipment.fedex_shipment_id = fedex_shipment_id
    shipment.fedex_transaction_id = transaction_id
    shipment.service_type = service_type
    shipment.packaging_type = packaging_type
    shipment.label_data_base64 = label_data
    shipment.label_format = image_type
    shipment.status = Shipment.STATUS_LABEL_CREATED if tracking_number else Shipment.STATUS_UNKNOWN

    parsed_ship_date = _parse_timestamp(ship_date)
    if parsed_ship_date:
        shipment.ship_date = parsed_ship_date.date()
    parsed_eta = _parse_timestamp(eta_date)
    if parsed_eta:
        shipment.eta_date = parsed_eta.date()

    shipment.save()

    order.status = Order.STATUS_SHIPMENT_CREATED if tracking_number else Order.STATUS_EXCEPTION
    order.shipment_created_at = timezone.now() if tracking_number else order.shipment_created_at
    order.save(update_fields=["status", "shipment_requested_at", "shipment_created_at", "updated_at"])

    if tracking_number:
        _sync_fedex_shipment_tracking(shipment)
        if not _has_order_email_flag(order, "tracking_notified"):
            if _send_order_preparation_email(order, shipment, "fedex.shipment.created", response_data):
                _mark_order_email_flag(order, "tracking_notified")
    return shipment


def _freightcom_date_to_datetime(payload: object) -> datetime | None:
    if not isinstance(payload, dict):
        return None
    year = _safe_int(payload.get("year"))
    month = _safe_int(payload.get("month"))
    day = _safe_int(payload.get("day"))
    if not year or not month or not day:
        return None
    try:
        return datetime(year=year, month=month, day=day, tzinfo=dt_timezone.utc)
    except ValueError:
        return None


def _freightcom_estimated_delivery_to_datetime(value: object) -> datetime | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        parsed = datetime.strptime(text, "%d-%m-%Y %I:%M%p")
    except ValueError:
        return None
    return parsed.replace(tzinfo=dt_timezone.utc)


def _freightcom_state_to_status(state: str) -> str:
    normalized = str(state or "").strip().lower()
    mapping = {
        "draft": Shipment.STATUS_PENDING,
        "waiting-for-transit": Shipment.STATUS_LABEL_CREATED,
        "waiting-for-scheduling": Shipment.STATUS_LABEL_CREATED,
        "ready-to-dispatch": Shipment.STATUS_LABEL_CREATED,
        "in-transit": Shipment.STATUS_IN_TRANSIT,
        "out-for-delivery": Shipment.STATUS_OUT_FOR_DELIVERY,
        "delivered": Shipment.STATUS_DELIVERED,
        "exception": Shipment.STATUS_EXCEPTION,
        "missing": Shipment.STATUS_EXCEPTION,
        "cancelled": Shipment.STATUS_CANCELLED,
    }
    return mapping.get(normalized, Shipment.STATUS_UNKNOWN)


def _freightcom_event_to_status(event_type: str) -> str:
    normalized = str(event_type or "").strip().lower()
    mapping = {
        "label-created": Shipment.STATUS_LABEL_CREATED,
        "ready-to-dispatch": Shipment.STATUS_LABEL_CREATED,
        "dispatched": Shipment.STATUS_IN_TRANSIT,
        "picked-up": Shipment.STATUS_IN_TRANSIT,
        "in-transit": Shipment.STATUS_IN_TRANSIT,
        "out-for-delivery": Shipment.STATUS_OUT_FOR_DELIVERY,
        "delivered": Shipment.STATUS_DELIVERED,
        "customs-hold": Shipment.STATUS_EXCEPTION,
        "customs-cleared": Shipment.STATUS_IN_TRANSIT,
        "cancelled": Shipment.STATUS_CANCELLED,
        "exception": Shipment.STATUS_EXCEPTION,
        "missing": Shipment.STATUS_EXCEPTION,
    }
    return mapping.get(normalized, Shipment.STATUS_UNKNOWN)


def _freightcom_label_base64(shipment_payload: dict) -> tuple[str, str]:
    shipment_data = shipment_payload.get("shipment") if isinstance(shipment_payload.get("shipment"), dict) else {}
    labels = shipment_data.get("labels") if isinstance(shipment_data.get("labels"), list) else []
    preferred_label: dict | None = None
    for label in labels:
        if not isinstance(label, dict):
            continue
        if str(label.get("format") or "").strip().lower() != "pdf":
            continue
        if str(label.get("size") or "").strip().lower() == "letter":
            preferred_label = label
            break
        if preferred_label is None:
            preferred_label = label
    if not preferred_label:
        return "", ""

    url = str(preferred_label.get("url") or "").strip()
    if not url:
        return "", ""

    code, payload, content_type = _fetch_binary(url)
    if code < 200 or code >= 300 or not payload:
        return "", ""
    encoded = base64.b64encode(payload).decode("ascii")
    label_format = "PDF" if "pdf" in content_type.lower() else "PDF"
    return encoded, label_format


def _sync_freightcom_shipment_tracking(shipment: Shipment) -> None:
    shipment_id = str(shipment.freightcom_shipment_id or "").strip()
    if not shipment_id:
        response_payload = shipment.response_payload if isinstance(shipment.response_payload, dict) else {}
        shipment_data = response_payload.get("shipment") if isinstance(response_payload.get("shipment"), dict) else {}
        shipment_id = str(shipment_data.get("id") or "").strip()
    if not shipment_id:
        return

    shipment_code, shipment_payload = _freightcom_get_json(
        f"/shipment/{urllib.parse.quote(shipment_id, safe='')}"
    )
    events_code, events_payload = _freightcom_get_json(
        f"/shipment/{urllib.parse.quote(shipment_id, safe='')}/tracking-events"
    )

    merged_payload: dict[str, object] = {}
    if isinstance(shipment_payload, dict):
        merged_payload["shipment"] = shipment_payload.get("shipment", shipment_payload)
    if isinstance(events_payload, dict):
        merged_payload["events"] = events_payload.get("events", [])

    shipment.last_tracking_payload = merged_payload
    shipment.last_tracking_at = timezone.now()

    if shipment_code < 200 or shipment_code >= 300:
        shipment.last_error = _find_first_value(shipment_payload, {"message", "detail", "error"}) or (
            f"Freightcom shipment lookup failed ({shipment_code})"
        )
        shipment.save(update_fields=["last_tracking_payload", "last_tracking_at", "last_error", "updated_at"])
        return

    shipment_data = shipment_payload.get("shipment") if isinstance(shipment_payload, dict) else {}
    state = str(shipment_data.get("state") or "").strip()
    mapped_status = _freightcom_state_to_status(state)

    events = events_payload.get("events") if isinstance(events_payload, dict) else []
    if events_code >= 200 and events_code < 300 and isinstance(events, list) and events:
        latest: dict | None = None
        latest_when: datetime | None = None
        for event in events:
            if not isinstance(event, dict):
                continue
            when = _parse_timestamp(event.get("when"))
            if latest is None:
                latest = event
            if when and (latest_when is None or when > latest_when):
                latest_when = when
                latest = event
        if latest:
            event_status = _freightcom_event_to_status(str(latest.get("type") or ""))
            if event_status != Shipment.STATUS_UNKNOWN:
                mapped_status = event_status
            message = str(latest.get("message") or "").strip()
            if message:
                shipment.last_error = ""
        if latest_when:
            shipment.eta_date = shipment.eta_date

    tracking_numbers_raw = shipment_data.get("tracking_numbers") if isinstance(shipment_data, dict) else []
    tracking_numbers = [str(item).strip() for item in tracking_numbers_raw if str(item).strip()] if isinstance(
        tracking_numbers_raw, list
    ) else []
    primary_tracking = str(shipment_data.get("primary_tracking_number") or "").strip()
    existing_tracking_numbers = (
        [str(item).strip() for item in shipment.tracking_numbers if str(item).strip()]
        if isinstance(shipment.tracking_numbers, list)
        else []
    )
    if primary_tracking and primary_tracking not in tracking_numbers:
        tracking_numbers.insert(0, primary_tracking)
    if tracking_numbers and not primary_tracking:
        primary_tracking = tracking_numbers[0]
    if not primary_tracking:
        primary_tracking = str(shipment.tracking_number or "").strip()
    if not tracking_numbers:
        tracking_numbers = existing_tracking_numbers
    if primary_tracking and primary_tracking not in tracking_numbers:
        tracking_numbers.insert(0, primary_tracking)

    eta_dt = _freightcom_estimated_delivery_to_datetime(
        _find_first_value(shipment_data.get("rate"), {"estimateddeliverytime"})
    )
    if eta_dt:
        shipment.eta_date = eta_dt.date()

    shipment.tracking_number = primary_tracking
    shipment.tracking_numbers = tracking_numbers
    shipment.package_count = max(len(tracking_numbers), shipment.package_count or 0, 1 if primary_tracking else 0)
    shipment.tracking_url = str(shipment_data.get("tracking_url") or shipment.tracking_url or "").strip()
    shipment.status = mapped_status
    shipment.last_error = ""
    shipment.save(
        update_fields=[
            "tracking_number",
            "tracking_numbers",
            "package_count",
            "tracking_url",
            "status",
            "eta_date",
            "last_tracking_payload",
            "last_tracking_at",
            "last_error",
            "updated_at",
        ]
    )

    order = shipment.order
    if mapped_status == Shipment.STATUS_DELIVERED:
        order.status = Order.STATUS_DELIVERED
    elif mapped_status == Shipment.STATUS_OUT_FOR_DELIVERY:
        order.status = Order.STATUS_OUT_FOR_DELIVERY
    elif mapped_status == Shipment.STATUS_IN_TRANSIT:
        order.status = Order.STATUS_IN_TRANSIT
    elif mapped_status == Shipment.STATUS_EXCEPTION:
        order.status = Order.STATUS_EXCEPTION
    order.save(update_fields=["status", "updated_at"])


def _ensure_freightcom_shipment(order: Order) -> Shipment | None:
    if order.status in {
        Order.STATUS_SHIPMENT_CREATED,
        Order.STATUS_IN_TRANSIT,
        Order.STATUS_OUT_FOR_DELIVERY,
        Order.STATUS_DELIVERED,
    }:
        return getattr(order, "shipment", None)

    existing = getattr(order, "shipment", None)
    if existing and existing.tracking_number:
        return existing

    payment_method_id = _freightcom_payment_method_id()
    if not payment_method_id:
        shipment = existing or Shipment(order=order)
        shipment.carrier = ShippingProviderSettings.PROVIDER_FREIGHTCOM
        shipment.status = Shipment.STATUS_FAILED
        shipment.package_count = 0
        shipment.tracking_numbers = []
        shipment.last_error = "Freightcom payment method could not be resolved."
        shipment.request_payload = {}
        shipment.response_payload = {}
        shipment.save()
        order.status = Order.STATUS_EXCEPTION
        order.shipment_requested_at = timezone.now()
        order.save(update_fields=["status", "shipment_requested_at", "updated_at"])
        return shipment

    selected_rate, rate_error = _freightcom_selected_rate_for_order(order)
    if not selected_rate:
        shipment = existing or Shipment(order=order)
        shipment.carrier = ShippingProviderSettings.PROVIDER_FREIGHTCOM
        shipment.status = Shipment.STATUS_FAILED
        shipment.package_count = 0
        shipment.tracking_numbers = []
        shipment.last_error = rate_error or "Freightcom rate selection failed."
        shipment.request_payload = {}
        shipment.response_payload = {}
        shipment.save()
        order.status = Order.STATUS_EXCEPTION
        order.shipment_requested_at = timezone.now()
        order.save(update_fields=["status", "shipment_requested_at", "updated_at"])
        return shipment

    service_id = str(selected_rate.get("serviceId") or "").strip()
    if not service_id:
        shipment = existing or Shipment(order=order)
        shipment.carrier = ShippingProviderSettings.PROVIDER_FREIGHTCOM
        shipment.status = Shipment.STATUS_FAILED
        shipment.package_count = 0
        shipment.tracking_numbers = []
        shipment.last_error = "Freightcom did not return a service_id."
        shipment.request_payload = {}
        shipment.response_payload = {}
        shipment.save()
        order.status = Order.STATUS_EXCEPTION
        order.shipment_requested_at = timezone.now()
        order.save(update_fields=["status", "shipment_requested_at", "updated_at"])
        return shipment

    unique_source = str(order.widget_order_id or order.id)
    payload = _freightcom_rate_payload_for_order(order)
    details = payload.get("details") if isinstance(payload.get("details"), dict) else {}
    shipment_payload = {
        "unique_id": unique_source[:120],
        "payment_method_id": payment_method_id,
        "service_id": service_id,
        "details": details,
    }

    code, response_payload = _freightcom_post_json("/shipment", shipment_payload)
    shipment = existing or Shipment(order=order)
    shipment.carrier = ShippingProviderSettings.PROVIDER_FREIGHTCOM
    shipment.request_payload = shipment_payload
    shipment.response_payload = response_payload if isinstance(response_payload, dict) else {"raw": response_payload}
    shipment.last_error = ""
    order.shipment_requested_at = timezone.now()

    if code < 200 or code >= 300:
        shipment.status = Shipment.STATUS_FAILED
        shipment.package_count = 0
        shipment.tracking_numbers = []
        shipment.last_error = _find_first_value(response_payload, {"message", "detail", "error"}) or (
            f"Freightcom shipment failed ({code})"
        )
        shipment.save()
        order.status = Order.STATUS_EXCEPTION
        order.save(update_fields=["status", "shipment_requested_at", "updated_at"])
        return shipment

    shipment_id = str(response_payload.get("id") or "") if isinstance(response_payload, dict) else ""
    poll_code, poll_payload = _freightcom_poll_shipment_result(shipment_id)
    if poll_code < 200 or poll_code >= 300:
        shipment.status = Shipment.STATUS_FAILED
        shipment.package_count = 0
        shipment.tracking_numbers = []
        shipment.last_error = _find_first_value(poll_payload, {"message", "detail", "error"}) or (
            f"Freightcom shipment poll failed ({poll_code})"
        )
        shipment.response_payload = poll_payload if isinstance(poll_payload, dict) else shipment.response_payload
        shipment.save()
        order.status = Order.STATUS_EXCEPTION
        order.save(update_fields=["status", "shipment_requested_at", "updated_at"])
        return shipment

    final_payload = poll_payload if isinstance(poll_payload, dict) else {}
    shipment_data = final_payload.get("shipment") if isinstance(final_payload.get("shipment"), dict) else {}
    tracking_numbers_raw = shipment_data.get("tracking_numbers") if isinstance(shipment_data.get("tracking_numbers"), list) else []
    tracking_numbers = [str(item).strip() for item in tracking_numbers_raw if str(item).strip()]
    tracking_number = str(shipment_data.get("primary_tracking_number") or "").strip()
    if tracking_number and tracking_number not in tracking_numbers:
        tracking_numbers.insert(0, tracking_number)
    if tracking_numbers and not tracking_number:
        tracking_number = tracking_numbers[0]

    label_data, label_format = _freightcom_label_base64(final_payload)
    ship_date = _freightcom_date_to_datetime(
        ((shipment_data.get("details") or {}) if isinstance(shipment_data.get("details"), dict) else {}).get(
            "expected_ship_date"
        )
    )
    eta_dt = _freightcom_estimated_delivery_to_datetime(
        _find_first_value(shipment_data.get("rate"), {"estimateddeliverytime"})
    )

    shipment.response_payload = final_payload
    shipment.freightcom_shipment_id = str(shipment_data.get("id") or shipment_id).strip()
    shipment.freightcom_transaction_number = str(shipment_data.get("transaction_number") or "").strip()
    shipment.tracking_number = tracking_number
    shipment.tracking_numbers = tracking_numbers
    shipment.package_count = max(len(tracking_numbers), 1 if tracking_number else 0, _package_count_for_order(order))
    shipment.tracking_url = str(shipment_data.get("tracking_url") or "").strip()
    shipment.service_type = str(selected_rate.get("serviceType") or "").strip()
    shipment.packaging_type = "package"
    shipment.label_data_base64 = label_data
    shipment.label_format = label_format
    shipment.status = _freightcom_state_to_status(str(shipment_data.get("state") or ""))
    if ship_date:
        shipment.ship_date = ship_date.date()
    if eta_dt:
        shipment.eta_date = eta_dt.date()
    shipment.save()

    order.status = Order.STATUS_SHIPMENT_CREATED if tracking_number else Order.STATUS_EXCEPTION
    order.shipment_created_at = timezone.now() if tracking_number else order.shipment_created_at
    order.save(update_fields=["status", "shipment_requested_at", "shipment_created_at", "updated_at"])

    if tracking_number:
        _sync_freightcom_shipment_tracking(shipment)
        if not _has_order_email_flag(order, "tracking_notified"):
            if _send_order_preparation_email(order, shipment, "freightcom.shipment.created", final_payload):
                _mark_order_email_flag(order, "tracking_notified")
    return shipment


def _safe_attachment_filename(value: str, fallback: str) -> str:
    text = re.sub(r"[^a-zA-Z0-9._-]+", "_", str(value or "")).strip("._")
    return text or fallback


def _decode_base64_payload(value: str) -> bytes | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    try:
        decoded = base64.b64decode(raw)
    except (ValueError, TypeError):
        return None
    return decoded if decoded else None


def _extract_pdf_label_attachments(shipment: Shipment | None, order_ref: str) -> list[tuple[str, bytes]]:
    if not shipment:
        return []

    attachments: list[tuple[str, bytes]] = []
    carrier_prefix = _safe_attachment_filename(str(shipment.carrier or "shipment"), "shipment")
    seen_hashes: set[str] = set()
    response_payload = shipment.response_payload if isinstance(shipment.response_payload, dict) else {}
    transaction_shipment = _extract_transaction_shipment(response_payload)
    piece_responses = transaction_shipment.get("pieceResponses")

    if isinstance(piece_responses, list):
        for piece_index, piece in enumerate(piece_responses, start=1):
            if not isinstance(piece, dict):
                continue
            tracking = str(
                piece.get("trackingNumber")
                or piece.get("masterTrackingNumber")
                or shipment.tracking_number
                or ""
            ).strip()
            package_documents = piece.get("packageDocuments")
            if not isinstance(package_documents, list):
                continue

            for doc_index, document in enumerate(package_documents, start=1):
                if not isinstance(document, dict):
                    continue
                encoded = _find_first_value(
                    document,
                    {"encodedlabel", "label", "labeldata", "labelimage", "imagestream"},
                )
                label_bytes = _decode_base64_payload(encoded)
                if not label_bytes:
                    continue

                content_hint = str(document.get("contentType") or shipment.label_format or "").upper()
                is_pdf = "PDF" in content_hint or label_bytes.startswith(b"%PDF")
                if not is_pdf:
                    continue

                checksum = hashlib.sha1(label_bytes).hexdigest()
                if checksum in seen_hashes:
                    continue
                seen_hashes.add(checksum)

                suffix = _safe_attachment_filename(
                    tracking or f"{piece_index}_{doc_index}",
                    f"{piece_index}_{doc_index}",
                )
                attachments.append((f"{carrier_prefix}_label_{suffix}.pdf", label_bytes))

    if attachments:
        return attachments

    fallback_bytes = _decode_base64_payload(shipment.label_data_base64)
    if fallback_bytes and (
        "PDF" in str(shipment.label_format or "").upper() or fallback_bytes.startswith(b"%PDF")
    ):
        fallback_suffix = _safe_attachment_filename(
            shipment.tracking_number or order_ref,
            _safe_attachment_filename(order_ref, str(shipment.id)),
        )
        attachments.append((f"{carrier_prefix}_label_{fallback_suffix}.pdf", fallback_bytes))
    return attachments


def _order_capture_context(order: Order) -> dict:
    payload = _checkout_payload_dict(order)
    context = payload.get("_capture_context") if isinstance(payload.get("_capture_context"), dict) else {}
    return context if isinstance(context, dict) else {}


def _extract_checkout_link_from_context_value(value: object) -> str:
    if isinstance(value, dict):
        return _first_non_empty(
            str(value.get("checkoutLink") or ""),
            str(value.get("fullUrl") or ""),
        )

    if not isinstance(value, str):
        return ""

    text = str(value).strip()
    if not text:
        return ""
    if text.startswith("http://") or text.startswith("https://"):
        return text

    try:
        parsed = json.loads(text)
    except (TypeError, ValueError, json.JSONDecodeError):
        return ""
    if not isinstance(parsed, dict):
        return ""
    return _first_non_empty(
        str(parsed.get("checkoutLink") or ""),
        str(parsed.get("fullUrl") or ""),
    )


def _order_checkout_link(order: Order) -> str:
    context = _order_capture_context(order)
    product = context.get("product") if isinstance(context.get("product"), dict) else {}
    summary = context.get("summary") if isinstance(context.get("summary"), dict) else {}

    return _first_non_empty(
        str(product.get("checkoutLink") or ""),
        str(summary.get("checkoutLink") or ""),
        _extract_checkout_link_from_context_value(product.get("checkoutContext")),
        _extract_checkout_link_from_context_value(summary.get("checkoutContext")),
    )


def _clean_tire_name(value: str) -> str:
    text = str(value or "").replace("\n", " ").strip()
    if not text:
        return ""

    text = re.sub(r"\s+", " ", text).strip()
    split_match = re.search(
        r"(?i)(category|size|price summary|tire total|sub-?total|taxes|total price|payment due)",
        text,
    )
    if split_match:
        text = text[: split_match.start()].strip()

    text = re.sub(r"\b\d{3}/\d{2}(?:ZR|R)\d{2}\b.*$", "", text, flags=re.IGNORECASE).strip()
    text = re.sub(r"\s{2,}", " ", text).strip(" -|,")
    return text


def _order_tire_name(order: Order) -> str:
    context = _order_capture_context(order)
    product = context.get("product") if isinstance(context.get("product"), dict) else {}
    summary = context.get("summary") if isinstance(context.get("summary"), dict) else {}
    widget_details = _capture_widget_details(product)

    candidates = [
        str(product.get("product_model") or ""),
        str(widget_details.get("product_model") or ""),
        str(product.get("product") or ""),
        str(widget_details.get("product_name") or ""),
        str(summary.get("Tire Set") or ""),
        str(product.get("tire_set") or ""),
        str(widget_details.get("tire_set") or ""),
        _first_line_item_description(order),
    ]

    for candidate in candidates:
        name = _clean_tire_name(candidate)
        if not name:
            continue
        if name.lower() in {"tire", "tires"}:
            continue
        return name[:140]
    return ""


def _order_tire_details(order: Order) -> dict[str, str]:
    context = _order_capture_context(order)
    product = context.get("product") if isinstance(context.get("product"), dict) else {}
    summary = context.get("summary") if isinstance(context.get("summary"), dict) else {}
    widget_details = _capture_widget_details(product)

    quantity = _package_count_for_order(order)
    base_description = _first_non_empty(
        str(widget_details.get("tire_set") or ""),
        str(widget_details.get("product_model") or ""),
        str(widget_details.get("product_name") or ""),
        str(product.get("tire_set") or ""),
        str(product.get("product") or ""),
        str(product.get("product_model") or ""),
        str(summary.get("Tire Set") or ""),
    )
    description = _first_non_empty(
        _clean_tire_description(base_description),
        _first_line_item_description(order),
    )

    raw_size = _first_non_empty(
        str(product.get("size") or ""),
        str(product.get("tire_size") or ""),
        str(summary.get("size") or ""),
        str(widget_details.get("size") or ""),
    )
    if not raw_size:
        match = re.search(r"\b\d{3}/\d{2}R\d{2}\b", description, flags=re.IGNORECASE)
        if not match:
            widget_tire_set = str(widget_details.get("tire_set") or "")
            match = re.search(r"\b\d{3}/\d{2}R\d{2}\b", widget_tire_set, flags=re.IGNORECASE)
        raw_size = str(match.group(0) or "") if match else ""

    raw_type = _first_non_empty(
        str(product.get("category") or ""),
        str(product.get("type") or ""),
        str(summary.get("category") or ""),
        str(widget_details.get("category") or ""),
    )
    if not raw_type:
        lowered = f"{description} {widget_details.get('tire_set', '')}".lower()
        if "all season" in lowered:
            raw_type = "All Season"
        elif "winter" in lowered:
            raw_type = "Winter"
        elif "performance" in lowered:
            raw_type = "Performance"

    return {
        "quantity": str(max(1, quantity)),
        "type": raw_type,
        "size": raw_size,
        "description": description if description and description != "Tires" else "",
    }


def _send_order_preparation_email(
    order: Order,
    shipment: Shipment | None,
    event_type: str,
    event_payload: dict,
) -> bool:
    recipients = [email.strip() for email in _setting("ORDER_PREP_EMAIL_TO", "mohamed@icollector.ai").split(",") if email.strip()]
    if not recipients:
        return False

    order_ref = order.widget_order_id or order.stripe_session_id or str(order.id)
    tracking_number = str(shipment.tracking_number or "").strip() if shipment else ""
    tracking_numbers = (
        [str(item).strip() for item in (shipment.tracking_numbers if shipment else []) if str(item).strip()]
    )
    if tracking_number and tracking_number not in tracking_numbers:
        tracking_numbers.insert(0, tracking_number)
    package_count = max(len(tracking_numbers), _safe_int(getattr(shipment, "package_count", 0)) or 0, 1 if tracking_number else 0)
    tire_details = _order_tire_details(order)
    tire_name = _order_tire_name(order)
    carrier_key = str(getattr(shipment, "carrier", "") or "").strip().lower()
    carrier_label = "Freightcom" if carrier_key == ShippingProviderSettings.PROVIDER_FREIGHTCOM else "FedEx"
    label_attachments = _extract_pdf_label_attachments(shipment, order_ref)
    label_count = len(label_attachments)

    logo_url = _setting(
        "ORDER_PREP_LOGO_URL",
        "https://www.simplytires.ca/assets/simply-tires-logo-DOjT9jmP.svg",
    ).strip()

    order_ref_html = html_escape(order_ref)
    tire_name_html = html_escape(tire_name or "-")
    tire_qty_html = html_escape(str(tire_details.get("quantity") or "-"))
    tire_type_html = html_escape(str(tire_details.get("type") or "-"))
    tire_size_html = html_escape(str(tire_details.get("size") or "-"))

    cards = [
        ("Order", order_ref_html),
        ("Tire", tire_name_html),
        ("Packages", str(package_count if package_count > 0 else label_count)),
        ("Labels Attached", str(label_count)),
        ("Qty", tire_qty_html),
        ("Type", tire_type_html),
        ("Size", tire_size_html),
    ]
    card_cells = [
        (
            '<td class="card-wrap" style="width:50%;padding:6px;vertical-align:top;">'
            f'<div class="card"><div class="label">{title}</div><div class="value">{value}</div></div>'
            "</td>"
        )
        for title, value in cards
    ]
    if len(card_cells) % 2 != 0:
        card_cells.append('<td class="card-wrap" style="width:50%;padding:6px;vertical-align:top;"></td>')

    rows: list[str] = []
    for index in range(0, len(card_cells), 2):
        rows.append(f"<tr>{card_cells[index]}{card_cells[index + 1]}</tr>")
    cards_markup = "".join(rows)

    logo_markup = (
        f'<img src="{html_escape(logo_url)}" alt="Simply Tires" style="max-width:220px;width:100%;height:auto;display:block;margin:0 auto 18px;" />'
        if logo_url
        else '<div style="text-align:center;font-size:24px;font-weight:800;letter-spacing:0.04em;color:#111827;margin-bottom:16px;">SIMPLY TIRES</div>'
    )

    message_html = (
        '<!doctype html><html><body style="margin:0;padding:24px;background:#f4f5f7;'
        'font-family:Arial,Helvetica,sans-serif;color:#111827;">'
        '<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">'
        '<table role="presentation" width="680" cellspacing="0" cellpadding="0" '
        'style="max-width:680px;background:#ffffff;border-radius:14px;overflow:hidden;'
        'box-shadow:0 10px 30px rgba(15,23,42,0.08);">'
        '<tr><td style="padding:22px 24px;background:linear-gradient(90deg,#111827,#1f2937);">'
        f'<div style="font-size:20px;font-weight:800;color:#ffffff;letter-spacing:0.03em;">{carrier_label} Shipment Ready</div>'
        '</td></tr>'
        f'<tr><td style="padding:24px;">{logo_markup}'
        '<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#374151;">'
        f'Your shipment labels are ready. The {carrier_label} label PDFs are attached to this email.'
        '</p>'
        '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;">'
        f'{cards_markup}'
        '</table>'
        '</td></tr>'
        '</table></td></tr></table>'
        '<style>.card{background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;padding:10px 12px;}'
        '.label{font-size:11px;color:#6b7280;text-transform:uppercase;letter-spacing:.08em;font-weight:700;margin-bottom:4px;}'
        '.value{font-size:14px;color:#111827;font-weight:700;word-break:break-word;}'
        '@media (max-width:600px){.card-wrap{display:block!important;width:100%!important;padding:6px 0!important}.card{padding:10px}.value{font-size:13px}}</style>'
        '</body></html>'
    )

    subject_prefix = "Simply Tires Order Ready" if tracking_number else "Simply Tires Order Action Needed"
    subject = f"{subject_prefix}: {order_ref}"
    from_email = _setting("ORDER_PREP_FROM_EMAIL", _setting("DEFAULT_FROM_EMAIL", "no-reply@simplytires.ca"))
    message = EmailMessage(
        subject=subject,
        body=message_html,
        from_email=from_email or None,
        to=recipients,
    )
    message.content_subtype = "html"

    for filename, payload in label_attachments:
        message.attach(filename, payload, "application/pdf")

    try:
        message.send(fail_silently=False)
    except Exception:  # noqa: BLE001
        logger.exception("Failed to send order preparation email for order %s", order.id)
        return False
    return True


def _process_paid_order_for_shipment(order: Order, event_type: str, event_payload: dict) -> None:
    _apply_shipping_fallback_from_captures(order)
    _ensure_customer_user_for_order(order)

    if order.status not in {
        Order.STATUS_SHIPMENT_CREATED,
        Order.STATUS_IN_TRANSIT,
        Order.STATUS_OUT_FOR_DELIVERY,
        Order.STATUS_DELIVERED,
    }:
        order.status = Order.STATUS_SHIPMENT_PENDING
        order.save(update_fields=["status", "updated_at"])

    existing = getattr(order, "shipment", None)
    had_tracking = bool(existing and existing.tracking_number)

    if not _order_ready_for_shipment(order):
        if not _has_order_email_flag(order, "missing_shipping_notified"):
            if _send_order_preparation_email(order, existing, event_type, event_payload):
                _mark_order_email_flag(order, "missing_shipping_notified")
        return

    shipment = _ensure_fedex_shipment(order)
    if shipment and shipment.tracking_number and not had_tracking and not _has_order_email_flag(order, "tracking_notified"):
        if _send_order_preparation_email(order, shipment, event_type, event_payload):
            _mark_order_email_flag(order, "tracking_notified")
        return

    if shipment and shipment.status == Shipment.STATUS_FAILED and not _has_order_email_flag(order, "shipment_failed_notified"):
        if _send_order_preparation_email(order, shipment, event_type, event_payload):
            _mark_order_email_flag(order, "shipment_failed_notified")


def _process_paid_checkout_session(event_id: str, raw_session: dict, event_payload: dict | None = None, event_type: str = "") -> None:
    session_id = str(raw_session.get("id") or "").strip()
    if not session_id:
        return

    expanded_session, line_items_payload = _stripe_expand_checkout_session(session_id)
    session = expanded_session or raw_session
    line_items = line_items_payload or _line_items_from_session(session)

    order = _build_order_from_session(event_id, session, line_items)
    if not order:
        return

    payment_status = str(session.get("payment_status") or "").strip().lower()
    if payment_status != "paid":
        order.status = Order.STATUS_PENDING
        order.save(update_fields=["status", "updated_at"])
        return

    _process_paid_order_for_shipment(order, event_type or "checkout.session.completed", event_payload or {})


def _process_paid_charge(event_id: str, raw_charge: dict, event_payload: dict | None = None, event_type: str = "") -> None:
    order = _build_order_from_charge(event_id, raw_charge)
    if not order:
        return

    _process_paid_order_for_shipment(order, event_type or "charge.succeeded", event_payload or {})


def _refresh_tracking_if_needed(order: Order) -> None:
    shipment = getattr(order, "shipment", None)
    if not shipment or not shipment.tracking_number:
        return
    if shipment.status in {Shipment.STATUS_DELIVERED, Shipment.STATUS_CANCELLED}:
        return

    min_interval = (
        _safe_int(_setting("SHIPPING_TRACK_SYNC_MINUTES", ""))
        or _safe_int(_setting("FEDEX_TRACK_SYNC_MINUTES", "90"))
        or 90
    )
    now = timezone.now()
    if shipment.last_tracking_at and (now - shipment.last_tracking_at).total_seconds() < (min_interval * 60):
        return

    _sync_shipment_tracking(shipment)


def _mark_order_payment_failed(event_id: str, session_payload: dict) -> None:
    session_id = str(session_payload.get("id") or "").strip()
    if not session_id:
        return

    order = Order.objects.filter(stripe_session_id=session_id).first()
    if not order:
        order = _build_order_from_session(event_id, session_payload, {})
        if not order:
            return

    order.stripe_event_id = event_id
    order.status = Order.STATUS_PAYMENT_FAILED
    order.save(update_fields=["stripe_event_id", "status", "updated_at"])


def _mark_order_refunded(event_id: str, charge_payload: dict) -> None:
    payment_intent = str(charge_payload.get("payment_intent") or "").strip()
    if not payment_intent:
        return
    order = Order.objects.filter(stripe_payment_intent_id=payment_intent).first()
    if not order:
        return
    order.stripe_event_id = event_id
    order.status = Order.STATUS_CANCELLED
    order.save(update_fields=["stripe_event_id", "status", "updated_at"])


def _send_to_lendstack(application: FinanceApplication) -> None:
    base_url = _setting("LENDSTACK_BRIDGE_BASE_URL") or _setting("LENDSTACK_API_BASE_URL")
    token = _setting("LENDSTACK_INTEGRATION_TOKEN") or _setting("FIXED_API_TOKEN")
    if not base_url or not token or not application.flinks_login_id:
        return

    endpoint = urllib.parse.urljoin(base_url.rstrip("/") + "/", "api/integrations/lendstack/ibv/requests/")

    pricing = application.pricing or {}
    payload = {
        "external_application_id": str(application.id),
        "login_id": application.flinks_login_id,
        "requested_amount": _to_two_decimal_amount(pricing.get("financedTotal") or pricing.get("cashTotal")),
        "payment_frequency": application.preferred_payment_frequency or "biweekly",
        "tag": "SimplyTires",
        "idempotency_key": f"simplytires-{application.id}-{application.flinks_login_id}",
    }
    callback_url = _setting("SIMPLYTIRES_LENDSTACK_CALLBACK_URL")
    if callback_url:
        payload["callback_url"] = callback_url

    headers = {
        "X-API-KEY": token,
        "Idempotency-Key": payload["idempotency_key"],
    }

    code, response_payload = _post_json(endpoint, payload, headers=headers)
    application.lendstack_request_payload = {
        "request": payload,
        "response_status": code,
        "response": response_payload,
    }
    if isinstance(response_payload, dict) and response_payload:
        application.lendstack_status_payload = response_payload
        _merge_lendstack_result_into_ibv(application, response_payload)


def _fetch_lendstack_status(application: FinanceApplication) -> None:
    base_url = _setting("LENDSTACK_BRIDGE_BASE_URL") or _setting("LENDSTACK_API_BASE_URL")
    token = _setting("LENDSTACK_INTEGRATION_TOKEN") or _setting("FIXED_API_TOKEN")
    if not base_url or not token or not application.flinks_login_id:
        return

    endpoint = urllib.parse.urljoin(
        base_url.rstrip("/") + "/",
        f"api/integrations/lendstack/ibv/requests/{application.id}/",
    )
    query = urllib.parse.urlencode({"login_id": application.flinks_login_id})
    url = f"{endpoint}?{query}"

    headers = {
        "X-API-KEY": token,
    }
    code, response_payload = _get_json(url, headers=headers)
    if not isinstance(response_payload, dict):
        return

    application.lendstack_status_payload = {
        "response_status": code,
        "response": response_payload,
    }
    _merge_lendstack_result_into_ibv(application, response_payload)


def _sync_ibv_from_lendstack(application: FinanceApplication, force: bool = False) -> bool:
    if not application.flinks_login_id:
        return False
    had_banking = _has_banking_fields(application.ibv_payload if isinstance(application.ibv_payload, dict) else {})
    if had_banking and not force:
        return False

    _send_to_lendstack(application)
    _fetch_lendstack_status(application)

    has_banking = _has_banking_fields(application.ibv_payload if isinstance(application.ibv_payload, dict) else {})
    return has_banking or (application.status == FinanceApplication.STATUS_IBV_COMPLETED)


def _lendstack_bridge_configured() -> bool:
    base_url = _setting("LENDSTACK_BRIDGE_BASE_URL") or _setting("LENDSTACK_API_BASE_URL")
    token = _setting("LENDSTACK_INTEGRATION_TOKEN") or _setting("FIXED_API_TOKEN")
    return bool(base_url and token)


def _lendstack_loan_bypass_enabled() -> bool:
    return str(_setting("LENDSTACK_LOAN_BYPASS") or "").strip().lower() in {"1", "true", "yes"}


def _finance_application_financed_amount(application: FinanceApplication) -> float | None:
    pricing = application.pricing if isinstance(application.pricing, dict) else {}
    for key in ("financedTotal", "cashTotal"):
        value = pricing.get(key)
        if value is not None:
            return _to_two_decimal_amount(value)
    return None


def _normalize_payment_schedule(raw_schedule: object) -> list[dict]:
    if not isinstance(raw_schedule, list):
        if isinstance(raw_schedule, dict):
            nested = raw_schedule.get("installments") or raw_schedule.get("payments") or raw_schedule.get("schedule")
            if isinstance(nested, list):
                raw_schedule = nested
            else:
                return []
        else:
            return []

    normalized: list[dict] = []
    for index, item in enumerate(raw_schedule, start=1):
        if not isinstance(item, dict):
            continue
        normalized.append(
            {
                "installmentNumber": _safe_int(item.get("installmentNumber") or item.get("installment_number") or index) or index,
                "dueDate": str(item.get("dueDate") or item.get("due_date") or item.get("date") or "").strip(),
                "amount": _to_two_decimal_amount(item.get("amount") or item.get("payment_amount")),
                "status": str(item.get("status") or item.get("payment_status") or "scheduled").strip().lower(),
            }
        )
    return normalized


def _apply_lendstack_loan_response(application: FinanceApplication, response_payload: dict) -> None:
    if not isinstance(response_payload, dict):
        return

    loan_id = str(
        response_payload.get("loan_id")
        or response_payload.get("loanId")
        or response_payload.get("id")
        or ""
    ).strip()
    if loan_id:
        application.lendstack_loan_id = loan_id

    raw_status = str(response_payload.get("status") or response_payload.get("loan_status") or "").strip().lower()
    status_map = {
        "pending": FinanceApplication.LENDSTACK_LOAN_PENDING,
        "created": FinanceApplication.LENDSTACK_LOAN_CREATED,
        "funded": FinanceApplication.LENDSTACK_LOAN_FUNDED,
        "active": FinanceApplication.LENDSTACK_LOAN_ACTIVE,
        "failed": FinanceApplication.LENDSTACK_LOAN_FAILED,
        "success": FinanceApplication.LENDSTACK_LOAN_FUNDED,
    }
    if raw_status in status_map:
        application.lendstack_loan_status = status_map[raw_status]

    schedule = response_payload.get("payment_schedule") or response_payload.get("paymentSchedule") or response_payload.get("schedule")
    normalized_schedule = _normalize_payment_schedule(schedule)
    if normalized_schedule:
        application.payment_schedule = normalized_schedule


def _create_lendstack_loan(application: FinanceApplication) -> bool:
    if not _lendstack_bridge_configured():
        if _lendstack_loan_bypass_enabled():
            application.lendstack_loan_status = FinanceApplication.LENDSTACK_LOAN_FUNDED
            application.save(update_fields=["lendstack_loan_status", "updated_at"])
            return True
        return False

    base_url = _setting("LENDSTACK_BRIDGE_BASE_URL") or _setting("LENDSTACK_API_BASE_URL")
    token = _setting("LENDSTACK_INTEGRATION_TOKEN") or _setting("FIXED_API_TOKEN")
    endpoint = urllib.parse.urljoin(base_url.rstrip("/") + "/", "api/integrations/lendstack/loans/")

    pricing = application.pricing if isinstance(application.pricing, dict) else {}
    financed_amount = _finance_application_financed_amount(application)
    payload = {
        "external_application_id": str(application.id),
        "login_id": application.flinks_login_id,
        "requested_amount": financed_amount,
        "financed_amount": financed_amount,
        "payment_frequency": application.approved_payment_frequency or application.preferred_payment_frequency or "biweekly",
        "installments": application.approved_installments,
        "first_withdrawal_date": (
            application.approved_first_withdrawal_date.isoformat()
            if application.approved_first_withdrawal_date
            else None
        ),
        "tag": "SimplyTires",
        "idempotency_key": f"simplytires-loan-{application.id}",
    }
    callback_url = _setting("SIMPLYTIRES_LENDSTACK_LOAN_CALLBACK_URL") or _setting("SIMPLYTIRES_LENDSTACK_CALLBACK_URL")
    if callback_url:
        payload["callback_url"] = callback_url

    headers = {
        "X-API-KEY": token,
        "Idempotency-Key": payload["idempotency_key"],
    }

    code, response_payload = _post_json(endpoint, payload, headers=headers)
    application.lendstack_loan_request_payload = {
        "request": payload,
        "response_status": code,
        "response": response_payload,
    }
    if isinstance(response_payload, dict) and response_payload:
        application.lendstack_loan_status_payload = response_payload
        _apply_lendstack_loan_response(application, response_payload)

    if code >= 400 or not isinstance(response_payload, dict):
        application.lendstack_loan_status = FinanceApplication.LENDSTACK_LOAN_FAILED
        application.save(
            update_fields=[
                "lendstack_loan_request_payload",
                "lendstack_loan_status_payload",
                "lendstack_loan_status",
                "lendstack_loan_id",
                "payment_schedule",
                "updated_at",
            ]
        )
        return False

    if not application.lendstack_loan_status:
        application.lendstack_loan_status = FinanceApplication.LENDSTACK_LOAN_CREATED
    application.save(
        update_fields=[
            "lendstack_loan_request_payload",
            "lendstack_loan_status_payload",
            "lendstack_loan_status",
            "lendstack_loan_id",
            "payment_schedule",
            "updated_at",
        ]
    )
    return application.lendstack_loan_status != FinanceApplication.LENDSTACK_LOAN_FAILED


def _fund_lendstack_loan(application: FinanceApplication) -> bool:
    if not application.lendstack_loan_id:
        if _lendstack_loan_bypass_enabled() and not _lendstack_bridge_configured():
            application.lendstack_loan_status = FinanceApplication.LENDSTACK_LOAN_FUNDED
            application.save(update_fields=["lendstack_loan_status", "updated_at"])
            return True
        return False

    if not _lendstack_bridge_configured():
        if _lendstack_loan_bypass_enabled():
            application.lendstack_loan_status = FinanceApplication.LENDSTACK_LOAN_FUNDED
            application.save(update_fields=["lendstack_loan_status", "updated_at"])
            return True
        return False

    base_url = _setting("LENDSTACK_BRIDGE_BASE_URL") or _setting("LENDSTACK_API_BASE_URL")
    token = _setting("LENDSTACK_INTEGRATION_TOKEN") or _setting("FIXED_API_TOKEN")
    loan_id = urllib.parse.quote(application.lendstack_loan_id, safe="")
    endpoint = urllib.parse.urljoin(
        base_url.rstrip("/") + "/",
        f"api/integrations/lendstack/loans/{loan_id}/fund/",
    )

    payload = {
        "external_application_id": str(application.id),
        "loan_id": application.lendstack_loan_id,
        "idempotency_key": f"simplytires-loan-fund-{application.id}",
    }
    headers = {
        "X-API-KEY": token,
        "Idempotency-Key": payload["idempotency_key"],
    }

    code, response_payload = _post_json(endpoint, payload, headers=headers)
    status_payload = application.lendstack_loan_status_payload if isinstance(application.lendstack_loan_status_payload, dict) else {}
    status_payload = {
        **status_payload,
        "fund_response_status": code,
        "fund_response": response_payload,
    }
    application.lendstack_loan_status_payload = status_payload

    if isinstance(response_payload, dict) and response_payload:
        _apply_lendstack_loan_response(application, response_payload)

    if code >= 400:
        application.lendstack_loan_status = FinanceApplication.LENDSTACK_LOAN_FAILED
        application.save(
            update_fields=["lendstack_loan_status_payload", "lendstack_loan_status", "payment_schedule", "updated_at"]
        )
        return False

    application.lendstack_loan_status = FinanceApplication.LENDSTACK_LOAN_FUNDED
    application.save(
        update_fields=[
            "lendstack_loan_status_payload",
            "lendstack_loan_status",
            "payment_schedule",
            "updated_at",
        ]
    )
    return True


def _fetch_lendstack_loan_status(application: FinanceApplication) -> None:
    if not application.lendstack_loan_id or not _lendstack_bridge_configured():
        return

    base_url = _setting("LENDSTACK_BRIDGE_BASE_URL") or _setting("LENDSTACK_API_BASE_URL")
    token = _setting("LENDSTACK_INTEGRATION_TOKEN") or _setting("FIXED_API_TOKEN")
    loan_id = urllib.parse.quote(application.lendstack_loan_id, safe="")
    endpoint = urllib.parse.urljoin(
        base_url.rstrip("/") + "/",
        f"api/integrations/lendstack/loans/{loan_id}/",
    )
    query = urllib.parse.urlencode({"external_application_id": str(application.id)})
    url = f"{endpoint}?{query}"

    code, response_payload = _get_json(url, headers={"X-API-KEY": token})
    if not isinstance(response_payload, dict):
        return

    application.lendstack_loan_status_payload = {
        "response_status": code,
        "response": response_payload,
    }
    _apply_lendstack_loan_response(application, response_payload)
    application.save(
        update_fields=[
            "lendstack_loan_status_payload",
            "lendstack_loan_status",
            "lendstack_loan_id",
            "payment_schedule",
            "updated_at",
        ]
    )


def _process_lendstack_loan_for_approved_application(application: FinanceApplication) -> bool:
    if application.lendstack_loan_status in {
        FinanceApplication.LENDSTACK_LOAN_FUNDED,
        FinanceApplication.LENDSTACK_LOAN_ACTIVE,
    }:
        return True

    if not _create_lendstack_loan(application):
        return False
    if application.lendstack_loan_status == FinanceApplication.LENDSTACK_LOAN_FUNDED:
        return True
    if not _fund_lendstack_loan(application):
        return False
    _fetch_lendstack_loan_status(application)
    return application.lendstack_loan_status in {
        FinanceApplication.LENDSTACK_LOAN_FUNDED,
        FinanceApplication.LENDSTACK_LOAN_ACTIVE,
    }


def _merge_lendstack_loan_callback(application: FinanceApplication, payload: dict) -> None:
    application.lendstack_loan_status_payload = payload
    _apply_lendstack_loan_response(application, payload)


class HealthView(APIView):
    permission_classes = [permissions.AllowAny]

    def get(self, _request):
        return Response({"ok": True, "service": "simplytires-back"})


class SignupView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        serializer = SignupSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        _link_guest_finance_to_user(user)
        _link_guest_orders_to_user(user)
        token, _ = Token.objects.get_or_create(user=user)
        return Response({"token": token.key, "user": UserSerializer(user).data}, status=status.HTTP_201_CREATED)


class LoginView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"]
        password = serializer.validated_data["password"]

        user = authenticate(request=request, username=email, password=password)
        if not user:
            existing = User.objects.filter(username=email).first()
            if existing and not existing.has_usable_password():
                return Response(
                    {
                        "detail": "Account setup is required before first login.",
                        "code": "password_setup_required",
                        "setupPath": f"/forgot-password?email={urllib.parse.quote(email)}",
                    },
                    status=status.HTTP_409_CONFLICT,
                )
            return Response({"detail": "Invalid email or password."}, status=status.HTTP_401_UNAUTHORIZED)

        _link_guest_finance_to_user(user)
        _link_guest_orders_to_user(user)

        token, _ = Token.objects.get_or_create(user=user)
        return Response({"token": token.key, "user": UserSerializer(user).data})


class AccountPasswordSetupView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        serializer = AccountPasswordSetupSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        email = _normalize_email(data.get("email"))
        phone = _normalize_phone(data.get("phone"))
        password = str(data.get("password") or "")

        user = User.objects.filter(username=email).first()
        if not user:
            return Response({"detail": "Account was not found for this email."}, status=status.HTTP_404_NOT_FOUND)

        profile, _ = CustomerProfile.objects.get_or_create(user=user)
        profile_phone = _normalize_phone(profile.phone)
        if profile_phone and phone != profile_phone:
            return Response({"detail": "Phone number does not match this account."}, status=status.HTTP_403_FORBIDDEN)
        if not profile_phone:
            if not phone:
                return Response({"detail": "Phone number is required for account verification."}, status=status.HTTP_400_BAD_REQUEST)
            profile.phone = str(data.get("phone") or "").strip()
            profile.save(update_fields=["phone", "updated_at"])

        try:
            validate_password(password, user=user)
        except DjangoValidationError as exc:
            message = str(exc.messages[0]) if getattr(exc, "messages", None) else "Password does not meet requirements."
            return Response({"detail": message}, status=status.HTTP_400_BAD_REQUEST)

        user.set_password(password)
        user.save(update_fields=["password"])

        _link_guest_finance_to_user(user)
        _link_guest_orders_to_user(user)
        token, _ = Token.objects.get_or_create(user=user)
        return Response(
            {
                "ok": True,
                "token": token.key,
                "user": UserSerializer(user).data,
            }
        )


class MeView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        _link_guest_finance_to_user(request.user)
        _link_guest_orders_to_user(request.user)
        return Response({"user": UserSerializer(request.user).data})


class FinanceContactCheckView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        serializer = FinanceContactCheckSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        email = _normalize_email(data.get("email"))
        phone = str(data.get("phone") or "").strip()

        email_user = User.objects.filter(username=email).first() if email else None
        phone_user = _user_by_phone(phone) if phone else None
        current_user = request.user if getattr(request.user, "is_authenticated", False) else None
        identity_user = current_user or email_user or phone_user

        email_conflict = bool(
            email_user and (not current_user or email_user.id != current_user.id)
        )
        phone_conflict = bool(
            phone_user and (not current_user or phone_user.id != current_user.id)
        )
        existing_finance = _latest_finance_application_for_identity(email, phone, identity_user)
        finance_conflict = bool(existing_finance)

        return Response(
            {
                "emailExists": email_conflict,
                "phoneExists": phone_conflict,
                "hasExistingFinance": finance_conflict,
                "existingFinanceStatus": existing_finance.status if existing_finance else "",
                "canProceed": not email_conflict and not phone_conflict and not finance_conflict,
                "loginPath": "/login",
                "email": email,
            }
        )


class ShippingEstimateView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        serializer = ShippingEstimateSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        tire_quantity = int(data.get("tireQuantity") or 1)
        sub_total = float(data.get("subTotal") or 0.0)
        tax_total = float(data.get("taxTotal") or 0.0)
        tire_size = str(data.get("tireSize") or "").strip()
        tire_description = str(data.get("tireDescription") or "").strip()
        shipping_country = str(data.get("shippingCountry") or "CA")
        shipping_state = str(data.get("shippingState") or "")
        shipping_postal_code = str(data.get("shippingPostalCode") or "")
        shipping_city = str(data.get("shippingCity") or "")

        provider = _active_shipping_provider()
        allow_fallback = _setting("SHIPPING_ESTIMATE_ALLOW_HEURISTIC_FALLBACK", "false").lower() in {
            "1",
            "true",
            "yes",
        }
        preferred_service = (
            _setting("FREIGHTCOM_SERVICE_ID", "")
            if provider == ShippingProviderSettings.PROVIDER_FREIGHTCOM
            else _setting("FEDEX_SERVICE_TYPE", "FEDEX_GROUND")
        )
        cache_key = _shipping_estimate_cache_key(
            provider=provider,
            tire_quantity=tire_quantity,
            sub_total=sub_total,
            tax_total=tax_total,
            tire_size=tire_size,
            tire_description=tire_description,
            shipping_country=shipping_country,
            shipping_state=shipping_state,
            shipping_postal_code=shipping_postal_code,
            shipping_city=shipping_city,
            preferred_service=preferred_service,
            finance_markup=_safe_float(_setting("FINANCE_MARKUP_MULTIPLIER", "1.55"), 1.55),
            finance_per_tire=_safe_float(_setting("FINANCE_PER_TIRE_FEE_CAD", "15"), 15.0),
            allow_fallback=allow_fallback,
        )

        cached_response = _shipping_estimate_cache_get(cache_key)
        if cached_response:
            return Response(cached_response)

        def calculated_totals(shipping_fee: float) -> tuple[float, float]:
            cash_total_value = round(max(0.0, sub_total) + max(0.0, tax_total) + shipping_fee, 2)
            finance_markup = _safe_float(_setting("FINANCE_MARKUP_MULTIPLIER", "1.55"), 1.55)
            finance_per_tire = _safe_float(_setting("FINANCE_PER_TIRE_FEE_CAD", "15"), 15.0)
            financed_total_value = round(cash_total_value * finance_markup + max(1, tire_quantity) * finance_per_tire, 2)
            return cash_total_value, financed_total_value

        def respond(payload: dict, *, status_code: int = status.HTTP_200_OK):
            if status_code == status.HTTP_200_OK and bool(payload.get("ok")):
                ttl_seconds = (
                    _SHIPPING_ESTIMATE_CACHE_FALLBACK_TTL_SECONDS
                    if str(payload.get("source") or "").endswith("_heuristic_fallback")
                    else _SHIPPING_ESTIMATE_CACHE_TTL_SECONDS
                )
                _shipping_estimate_cache_set(cache_key, payload, ttl_seconds=ttl_seconds)
            return Response(payload, status=status_code)

        def heuristic_fallback_response(source: str):
            shipping_fee, breakdown = _estimate_shipping_fee_cad(
                tire_quantity=tire_quantity,
                country=shipping_country,
                state=shipping_state,
                postal_code=shipping_postal_code,
            )
            cash_total, financed_total = calculated_totals(shipping_fee)
            return respond(
                {
                    "ok": True,
                    "currency": "CAD",
                    "shippingFee": shipping_fee,
                    "cashTotal": cash_total,
                    "financedTotal": financed_total,
                    "source": source,
                    "provider": provider,
                    "computedAt": timezone.now().isoformat(),
                    "breakdown": {
                        **breakdown,
                        "shipping_city": shipping_city,
                        "shipping_state": _normalize_state_code(shipping_state),
                    },
                }
            )

        if provider == ShippingProviderSettings.PROVIDER_FREIGHTCOM:
            rate_payload = _freightcom_rate_payload(
                tire_quantity=tire_quantity,
                country=shipping_country,
                state=shipping_state,
                postal_code=shipping_postal_code,
                city=shipping_city,
                tire_size=tire_size,
                tire_description=tire_description,
            )

            code, freightcom_payload = _freightcom_post_json("/rate", rate_payload)
            rate_result_payload = freightcom_payload if isinstance(freightcom_payload, dict) else {"raw": freightcom_payload}
            poll_code = code
            if 200 <= code < 300:
                request_id = str(rate_result_payload.get("request_id") or "").strip()
                if request_id:
                    poll_code, poll_payload = _freightcom_poll_rate_result(request_id)
                    rate_result_payload = poll_payload if isinstance(poll_payload, dict) else {"raw": poll_payload}

            quotes = []
            selected_quote = None
            if 200 <= code < 300 and 200 <= poll_code < 300:
                quotes = _freightcom_extract_rate_quotes(rate_result_payload)
                preferred_service = _setting("FREIGHTCOM_SERVICE_ID", "")
                selected_quote = _preferred_freightcom_rate_quote(quotes, preferred_service)

            if not selected_quote:
                if allow_fallback or code in {0, 503} or poll_code in {0, 202, 503} or not quotes:
                    return heuristic_fallback_response(f"{provider}_heuristic_fallback")

                message = (
                    _find_first_value(rate_result_payload, {"message", "detail", "error", "errors"})
                    or _find_first_value(freightcom_payload, {"message", "detail", "error", "errors"})
                    or f"Freightcom rates unavailable ({poll_code or code})"
                )
                return Response(
                    {
                        "ok": False,
                        "detail": message,
                        "code": "freightcom_rate_unavailable",
                        "provider": provider,
                        "freightcomStatus": poll_code or code,
                    },
                    status=status.HTTP_502_BAD_GATEWAY,
                )

            shipping_fee = round(float(selected_quote.get("amount") or 0.0), 2)
            currency = str(selected_quote.get("currency") or "").upper() or "CAD"
            cash_total, financed_total = calculated_totals(shipping_fee)

            return respond(
                {
                    "ok": True,
                    "currency": currency,
                    "shippingFee": shipping_fee,
                    "cashTotal": cash_total,
                    "financedTotal": financed_total,
                    "serviceType": selected_quote.get("serviceType") or "",
                    "serviceId": selected_quote.get("serviceId") or "",
                    "carrierName": selected_quote.get("carrierName") or "",
                    "delivery": selected_quote.get("delivery") or "",
                    "source": "freightcom_rate_api",
                    "provider": provider,
                    "computedAt": timezone.now().isoformat(),
                    "freightcomStatus": poll_code,
                    "quoteCount": len(quotes),
                }
            )

        rate_payload = _fedex_rate_payload(
            tire_quantity=tire_quantity,
            country=shipping_country,
            state=shipping_state,
            postal_code=shipping_postal_code,
            city=shipping_city,
            tire_size=tire_size,
            tire_description=tire_description,
        )
        if not rate_payload:
            return Response(
                {
                    "ok": False,
                    "detail": "FedEx account settings are incomplete for rate estimation.",
                    "code": "fedex_rate_config_missing",
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        code, fedex_payload = _fedex_post_json("/rate/v1/rates/quotes", rate_payload, context="ship")
        quotes = _extract_fedex_rate_quotes(fedex_payload if isinstance(fedex_payload, dict) else {})
        preferred_service = _setting("FEDEX_SERVICE_TYPE", "FEDEX_GROUND")
        selected_quote = _preferred_rate_quote(quotes, preferred_service)

        if not selected_quote:
            # Optional explicit fallback only when enabled in config.
            if allow_fallback or code in {0, 503}:
                return heuristic_fallback_response(f"{provider}_heuristic_fallback")

            message = _find_first_value(
                fedex_payload,
                {"message", "detail", "error", "errors"},
            ) or f"FedEx rates unavailable ({code})"
            if "authorize your credentials" in message.lower():
                message = (
                    f"{message} "
                    "Enable the FedEx Rates and Transit Times API for this project and retry."
                )
            return Response(
                {
                    "ok": False,
                    "detail": message,
                    "code": "fedex_rate_unavailable",
                    "fedexStatus": code,
                },
                status=status.HTTP_502_BAD_GATEWAY,
            )

        shipping_fee = round(float(selected_quote.get("amount") or 0.0), 2)
        currency = str(selected_quote.get("currency") or "").upper() or "CAD"
        cash_total, financed_total = calculated_totals(shipping_fee)

        return respond(
            {
                "ok": True,
                "currency": currency,
                "shippingFee": shipping_fee,
                "cashTotal": cash_total,
                "financedTotal": financed_total,
                "serviceType": selected_quote.get("serviceType") or preferred_service,
                "delivery": selected_quote.get("delivery") or "",
                "source": "fedex_rate_api",
                "provider": provider,
                "computedAt": timezone.now().isoformat(),
                "fedexStatus": code,
                "quoteCount": len(quotes),
            }
        )


def _create_checkout_capture_from_data(request, data: dict) -> CheckoutCapture:
    form_fields, contact, email_normalized, checkout, summary, product, pricing = _normalize_capture_payload(data)
    linked_user = _resolve_capture_user(request, email_normalized, contact["phone"])

    capture = CheckoutCapture.objects.create(
        user=linked_user,
        captured_at=data.get("capturedAt", timezone.now()),
        source_path=data.get("path", ""),
        form_fields=form_fields,
        summary=summary,
        product=product,
        pricing=pricing,
        checkout=checkout,
        applicant_email=contact["email"],
        applicant_email_normalized=email_normalized,
        applicant_first_name=contact["first_name"],
        applicant_last_name=contact["last_name"],
        applicant_phone=contact["phone"],
        applicant_address=contact["address"],
    )
    _reconcile_orders_from_checkout_capture(capture)
    return capture


class OrderCaptureView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        serializer = FinanceCaptureSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        capture = _create_checkout_capture_from_data(request, data)
        return Response(
            {
                "ok": True,
                "id": str(capture.id),
                "createdAt": capture.created_at.isoformat(),
            },
            status=status.HTTP_201_CREATED,
        )


class FinanceCaptureView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        serializer = FinanceCaptureSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        capture_intent = str(request.query_params.get("intent") or "").strip().lower()
        if capture_intent in {"checkout", "order", "pay_now", "paynow", "direct"}:
            capture = _create_checkout_capture_from_data(request, data)
            return Response(
                {
                    "ok": True,
                    "id": str(capture.id),
                    "createdAt": capture.created_at.isoformat(),
                },
                status=status.HTTP_201_CREATED,
            )

        form_fields, contact, email_normalized, _checkout, summary, product, pricing = _normalize_capture_payload(data)
        linked_user = _resolve_capture_user(request, email_normalized, contact["phone"])
        existing_finance = _latest_finance_application_for_identity(
            contact["email"],
            contact["phone"],
            linked_user,
        )
        if existing_finance:
            login_path = f"/login?email={urllib.parse.quote(email_normalized)}" if email_normalized else "/login"
            return Response(
                {
                    "detail": "A financing application already exists for this client. A second financing order is not allowed.",
                    "code": "finance_exists",
                    "hasExistingFinance": True,
                    "existingFinanceStatus": existing_finance.status,
                    "loginPath": login_path,
                },
                status=status.HTTP_409_CONFLICT,
            )

        application = FinanceApplication.objects.create(
            user=linked_user,
            captured_at=data.get("capturedAt", timezone.now()),
            source_path=data.get("path", ""),
            finance_redirect_path=data.get("financeRedirectPath", ""),
            form_fields=form_fields,
            summary=summary,
            product=product,
            pricing=pricing,
            status=FinanceApplication.STATUS_CAPTURED,
            applicant_email=contact["email"],
            applicant_email_normalized=email_normalized,
            applicant_first_name=contact["first_name"],
            applicant_last_name=contact["last_name"],
            applicant_phone=contact["phone"],
            applicant_address=contact["address"],
        )
        _reconcile_orders_from_capture(application)

        return Response(
            {
                "ok": True,
                "id": str(application.id),
                "publicToken": str(application.public_token),
                "createdAt": application.created_at.isoformat(),
            },
            status=status.HTTP_201_CREATED,
        )


class FinanceApplicationDetailView(APIView):
    permission_classes = [permissions.AllowAny]

    def get(self, request, application_id: str):
        application = _find_application_or_404(request, application_id)
        if not application:
            return Response({"detail": "Finance application not found."}, status=status.HTTP_404_NOT_FOUND)

        if application.status in {
            FinanceApplication.STATUS_IBV_STARTED,
            FinanceApplication.STATUS_IBV_COMPLETED,
            FinanceApplication.STATUS_CONTRACT_SIGNED,
            FinanceApplication.STATUS_UNDER_REVIEW,
            FinanceApplication.STATUS_APPROVED,
            FinanceApplication.STATUS_DECLINED,
        }:
            changed = _sync_ibv_from_lendstack(application, force=False)
            if changed:
                application.save()

        return Response({"application": FinanceApplicationSerializer(application).data})


class FinanceApplicationProfileView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request, application_id: str):
        application = _find_application_or_404(request, application_id)
        if not application:
            return Response({"detail": "Finance application not found."}, status=status.HTTP_404_NOT_FOUND)

        serializer = FinanceProfileSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        email = _normalize_email(data.get("email") or application.applicant_email)
        phone = str(data.get("phone") or application.applicant_phone or "").strip()

        current_user = request.user if getattr(request.user, "is_authenticated", False) else None
        if current_user and not application.user_id:
            application.user = current_user

        existing_email_user = User.objects.filter(username=email).first() if email else None
        existing_phone_user = _user_by_phone(phone) if phone else None

        if existing_email_user and (not application.user_id or existing_email_user.id != application.user_id):
            return Response(
                {
                    "detail": "This email already exists. You can login instead.",
                    "code": "email_exists",
                    "loginPath": f"/login?email={urllib.parse.quote(email)}",
                    "emailExists": True,
                    "phoneExists": False,
                },
                status=status.HTTP_409_CONFLICT,
            )

        if existing_phone_user and (not application.user_id or existing_phone_user.id != application.user_id):
            return Response(
                {
                    "detail": "This phone number already exists. You can login instead.",
                    "code": "phone_exists",
                    "loginPath": "/login",
                    "emailExists": False,
                    "phoneExists": True,
                },
                status=status.HTTP_409_CONFLICT,
            )

        account_created = False
        created_user_token = ""
        if not application.user_id:
            if not email:
                return Response({"detail": "Email is required."}, status=status.HTTP_400_BAD_REQUEST)
            password = str(data.get("password") or "").strip()
            confirm_password = str(data.get("confirmPassword") or "").strip()
            if not password or not confirm_password:
                return Response(
                    {"detail": "Password and confirm password are required to create your account."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if password != confirm_password:
                return Response(
                    {"detail": "Password and confirm password must match."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            created_user = User.objects.create_user(
                username=email,
                email=email,
                first_name=str(data.get("firstName") or "").strip(),
                last_name=str(data.get("lastName") or "").strip(),
                password=password,
            )
            CustomerProfile.objects.create(user=created_user, phone=phone)
            token, _ = Token.objects.get_or_create(user=created_user)
            created_user_token = token.key
            application.user = created_user
            account_created = True

        application.applicant_first_name = data.get("firstName", application.applicant_first_name).strip()
        application.applicant_last_name = data.get("lastName", application.applicant_last_name).strip()
        application.applicant_email = data.get("email", application.applicant_email).strip()
        application.applicant_email_normalized = email
        application.applicant_phone = phone

        shipping_line1 = str(data.get("shippingAddressLine1") or "").strip()
        shipping_line2 = str(data.get("shippingAddressLine2") or "").strip()
        shipping_city = str(data.get("shippingCity") or "").strip()
        shipping_state = str(data.get("shippingState") or "").strip()
        shipping_postal_code = str(data.get("shippingPostalCode") or "").strip()
        shipping_country = _normalize_country(str(data.get("shippingCountry") or ""), "")

        city_state = ", ".join(part for part in [shipping_city, shipping_state] if part)
        city_state_postal = " ".join(part for part in [city_state, shipping_postal_code] if part)
        shipping_parts = [shipping_line1, shipping_line2, city_state_postal, shipping_country]
        composed_shipping_address = ", ".join(part for part in shipping_parts if part)
        profile_address = str(data.get("address") or "").strip()
        application.applicant_address = _first_non_empty(
            composed_shipping_address,
            profile_address,
            application.applicant_address,
        )

        form_fields = application.form_fields if isinstance(application.form_fields, dict) else {}
        updated_form_fields = dict(form_fields)

        def _set_form_value(key: str, value: str) -> None:
            if value:
                updated_form_fields[key] = value
            else:
                updated_form_fields.pop(key, None)

        _set_form_value("shipping_address_line1", shipping_line1)
        _set_form_value("shipping_address_line2", shipping_line2)
        _set_form_value("shipping_city", shipping_city)
        _set_form_value("shipping_state", shipping_state)
        _set_form_value("shipping_postal_code", shipping_postal_code)
        _set_form_value("shipping_country", shipping_country)
        if updated_form_fields != form_fields:
            application.form_fields = updated_form_fields

        application.employment_title = data.get("jobTitle", application.employment_title).strip()
        application.employment_company = data.get("employer", application.employment_company).strip()
        application.employment_phone = data.get("jobPhone", application.employment_phone).strip()
        application.employment_duration_months = data.get("jobDurationMonths")

        application.reference1_name = data.get("reference1Name", application.reference1_name).strip()
        application.reference1_relation = data.get("reference1Relation", application.reference1_relation).strip()
        application.reference1_phone = data.get("reference1Phone", application.reference1_phone).strip()
        application.reference2_name = data.get("reference2Name", application.reference2_name).strip()
        application.reference2_relation = data.get("reference2Relation", application.reference2_relation).strip()
        application.reference2_phone = data.get("reference2Phone", application.reference2_phone).strip()

        application.preferred_payment_frequency = data.get("preferredFrequency", application.preferred_payment_frequency).strip()
        application.preferred_start_date = data.get("preferredStartDate")
        application.reference_consent = bool(data.get("referenceConsent", False))

        if application.user_id and phone:
            profile, _ = CustomerProfile.objects.get_or_create(user=application.user)
            if profile.phone != phone:
                profile.phone = phone
                profile.save(update_fields=["phone", "updated_at"])

        if application.status == FinanceApplication.STATUS_CAPTURED:
            application.status = FinanceApplication.STATUS_PROFILE_COMPLETED

        application.save()

        return Response(
            {
                "ok": True,
                "application": FinanceApplicationSerializer(application).data,
                "accountCreated": account_created,
                "loginPath": f"/login?email={urllib.parse.quote(email)}" if email else "/login",
                "token": created_user_token,
            }
        )


class FinanceIbvStartView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request, application_id: str):
        application = _find_application_or_404(request, application_id)
        if not application:
            return Response({"detail": "Finance application not found."}, status=status.HTTP_404_NOT_FOUND)

        application.status = FinanceApplication.STATUS_IBV_STARTED
        application.save(update_fields=["status", "updated_at"])

        widget_url = _setting(
            "FINANCE_WIDGET_URL",
            "https://alphaloans-ca-iframe.private.fin.ag/v2/?accountSelectorEnable=false&confirmationTitle=Please+wait+for+the+next+step&demo=true&tag=SimplyTires.ca",
        )

        return Response({"ok": True, "ibvUrl": widget_url, "application": FinanceApplicationSerializer(application).data})


class FinanceIbvView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        serializer = IbvUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        application_id = data.get("applicationId")
        if not application_id:
            return Response({"detail": "applicationId is required."}, status=status.HTTP_400_BAD_REQUEST)

        application = _find_application_or_404(request, str(application_id))
        if not application:
            return Response({"detail": "Finance application not found."}, status=status.HTTP_404_NOT_FOUND)

        flinks_login_id = (data.get("flinksLoginId") or "").strip()
        if flinks_login_id:
            application.flinks_login_id = flinks_login_id
            application.status = FinanceApplication.STATUS_IBV_COMPLETED
            application.ibv_completed_at = timezone.now()
        else:
            application.status = FinanceApplication.STATUS_IBV_STARTED

        payload = data.get("payload", {})
        if isinstance(payload, dict):
            application.ibv_payload = payload

        if flinks_login_id:
            _sync_ibv_from_lendstack(application, force=True)

        application.save()

        return Response(
            {
                "ok": True,
                "nextPath": f"/finance/contract?applicationId={application.id}&t={application.public_token}",
                "application": FinanceApplicationSerializer(application).data,
            }
        )


class FinanceLendstackCallbackView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        if not _integration_token_valid(request):
            return Response({"detail": "Unauthorized integration callback."}, status=status.HTTP_401_UNAUTHORIZED)

        payload = request.data if isinstance(request.data, dict) else {}
        external_application_id = str(payload.get("external_application_id") or payload.get("application_id") or "").strip()
        if not external_application_id:
            return Response({"detail": "external_application_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        application = FinanceApplication.objects.filter(id=external_application_id).first()
        if not application:
            return Response({"detail": "Finance application not found."}, status=status.HTTP_404_NOT_FOUND)

        application.lendstack_status_payload = payload
        _merge_lendstack_result_into_ibv(application, payload)
        raw_status = str(payload.get("status") or "").strip().lower()
        if raw_status in {"completed", "success", "approved"} and application.status == FinanceApplication.STATUS_IBV_STARTED:
            application.status = FinanceApplication.STATUS_IBV_COMPLETED
            if not application.ibv_completed_at:
                application.ibv_completed_at = timezone.now()
        elif raw_status in {"failed", "declined"} and application.status not in {
            FinanceApplication.STATUS_APPROVED,
            FinanceApplication.STATUS_DECLINED,
        }:
            application.status = FinanceApplication.STATUS_UNDER_REVIEW
        application.save()

        return Response({"ok": True})


class FinanceLendstackLoanCallbackView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        if not _integration_token_valid(request):
            return Response({"detail": "Unauthorized integration callback."}, status=status.HTTP_401_UNAUTHORIZED)

        payload = request.data if isinstance(request.data, dict) else {}
        external_application_id = str(payload.get("external_application_id") or payload.get("application_id") or "").strip()
        if not external_application_id:
            return Response({"detail": "external_application_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        application = FinanceApplication.objects.filter(id=external_application_id).first()
        if not application:
            return Response({"detail": "Finance application not found."}, status=status.HTTP_404_NOT_FOUND)

        _merge_lendstack_loan_callback(application, payload)
        application.save(
            update_fields=[
                "lendstack_loan_status_payload",
                "lendstack_loan_status",
                "lendstack_loan_id",
                "payment_schedule",
                "updated_at",
            ]
        )
        return Response({"ok": True})


class FinanceContractSignView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request, application_id: str):
        application = _find_application_or_404(request, application_id)
        if not application:
            return Response({"detail": "Finance application not found."}, status=status.HTTP_404_NOT_FOUND)

        _sync_ibv_from_lendstack(application, force=False)

        if application.status not in {
            FinanceApplication.STATUS_IBV_COMPLETED,
            FinanceApplication.STATUS_CONTRACT_SIGNED,
            FinanceApplication.STATUS_UNDER_REVIEW,
            FinanceApplication.STATUS_APPROVED,
            FinanceApplication.STATUS_DECLINED,
        } or not application.flinks_login_id:
            return Response(
                {"detail": "IBV must be completed before signing the contract."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        serializer = ContractSignSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        application.contract_signer_name = data["signerName"].strip()
        application.contract_signature_text = data["signatureText"].strip()
        application.contract_signed_at = timezone.now()
        application.contract_signed_ip = _remote_ip(request)
        application.contract_snapshot = data.get("contractSnapshot", {})

        if application.status in {
            FinanceApplication.STATUS_IBV_COMPLETED,
            FinanceApplication.STATUS_PROFILE_COMPLETED,
            FinanceApplication.STATUS_IBV_STARTED,
        }:
            application.status = FinanceApplication.STATUS_CONTRACT_SIGNED

        application.save()

        return Response({"ok": True, "application": FinanceApplicationSerializer(application).data})


class StripeWebhookView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        webhook_secret = _setting("STRIPE_WEBHOOK_SECRET")
        if not webhook_secret:
            return Response({"detail": "Stripe webhook secret is not configured."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

        payload_bytes = request.body or b""
        signature = str(request.headers.get("Stripe-Signature") or "").strip()
        if not _stripe_signature_valid(payload_bytes, signature, webhook_secret):
            return Response({"detail": "Invalid Stripe signature."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            event_payload = json.loads(payload_bytes.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return Response({"detail": "Invalid webhook payload."}, status=status.HTTP_400_BAD_REQUEST)

        event_id = str(event_payload.get("id") or "").strip()
        event_type = str(event_payload.get("type") or "").strip()
        livemode = bool(event_payload.get("livemode"))
        if not event_id:
            return Response({"detail": "Missing Stripe event ID."}, status=status.HTTP_400_BAD_REQUEST)

        record = StripeWebhookEvent.objects.filter(event_id=event_id).first()
        if record and record.processed:
            return Response({"ok": True, "duplicate": True})

        if not record:
            try:
                record = StripeWebhookEvent.objects.create(
                    event_id=event_id,
                    event_type=event_type,
                    livemode=livemode,
                    payload=event_payload,
                    processed=False,
                )
            except IntegrityError:
                record = StripeWebhookEvent.objects.filter(event_id=event_id).first()
                if record and record.processed:
                    return Response({"ok": True, "duplicate": True})

        if not record:
            return Response({"detail": "Could not persist webhook event."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        record.event_type = event_type
        record.livemode = livemode
        record.payload = event_payload
        record.error_message = ""
        record.save(update_fields=["event_type", "livemode", "payload", "error_message"])

        data_object = {}
        data = event_payload.get("data")
        if isinstance(data, dict):
            candidate = data.get("object")
            if isinstance(candidate, dict):
                data_object = candidate

        try:
            if event_type in {"checkout.session.completed", "checkout.session.async_payment_succeeded"}:
                _process_paid_checkout_session(event_id, data_object, event_payload=event_payload, event_type=event_type)
            elif event_type == "charge.succeeded":
                _process_paid_charge(event_id, data_object, event_payload=event_payload, event_type=event_type)
            elif event_type == "checkout.session.async_payment_failed":
                _mark_order_payment_failed(event_id, data_object)
            elif event_type == "charge.refunded":
                _mark_order_refunded(event_id, data_object)

            record.processed = True
            record.processed_at = timezone.now()
            record.save(update_fields=["processed", "processed_at"])
            return Response({"ok": True})
        except Exception as exc:  # noqa: BLE001
            record.processed = False
            record.error_message = str(exc)
            record.save(update_fields=["processed", "error_message"])
            return Response({"detail": "Webhook processing failed."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class LoanOverviewView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        _link_guest_finance_to_user(request.user)
        _link_guest_orders_to_user(request.user)
        applications = list(
            FinanceApplication.objects.filter(user=request.user)
            .select_related("fulfillment_order__shipment")
            .order_by("-created_at")
        )
        for application in applications:
            fulfillment_order = getattr(application, "fulfillment_order", None)
            if fulfillment_order:
                _refresh_tracking_if_needed(fulfillment_order)
        loans = LoanOverviewSerializer(applications, many=True).data

        orders_qs = (
            Order.objects.filter(user=request.user, order_type=Order.ORDER_TYPE_CASH)
            .select_related("shipment")
            .order_by("-created_at")
        )
        serialized_orders = OrderOverviewSerializer(list(orders_qs), many=True).data

        return Response(
            {
                "user": UserSerializer(request.user).data,
                "hasFinance": len(loans) > 0,
                "loanCount": len(loans),
                "loans": loans,
                "hasOrders": len(serialized_orders) > 0,
                "orderCount": len(serialized_orders),
                "orders": serialized_orders,
            }
        )


class StaffOnlyPermission(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and (request.user.is_staff or request.user.is_superuser))


class ShipmentTrackingSyncView(APIView):
    permission_classes = [StaffOnlyPermission]

    def post(self, _request):
        synced = 0
        failed = 0
        shipments = Shipment.objects.exclude(tracking_number="").all()[:200]
        for shipment in shipments:
            try:
                _sync_shipment_tracking(shipment)
                synced += 1
            except Exception:  # noqa: BLE001
                failed += 1
        return Response({"ok": True, "synced": synced, "failed": failed})


class StaffLoanQueueView(APIView):
    permission_classes = [StaffOnlyPermission]

    def get(self, request):
        status_filter = str(request.query_params.get("status") or "").strip().lower()
        search = str(request.query_params.get("search") or "").strip()

        qs = FinanceApplication.objects.all().order_by("-created_at")
        if status_filter:
            qs = qs.filter(status=status_filter)
        if search:
            qs = qs.filter(
                Q(applicant_email_normalized__icontains=search.lower())
                | Q(applicant_first_name__icontains=search)
                | Q(applicant_last_name__icontains=search)
                | Q(flinks_login_id__icontains=search)
            )

        serializer = FinanceApplicationSerializer(qs[:300], many=True)
        return Response({"loans": serializer.data})


class StaffLoanDetailView(APIView):
    permission_classes = [StaffOnlyPermission]

    def get(self, _request, application_id: str):
        application = FinanceApplication.objects.filter(id=application_id).first()
        if not application:
            return Response({"detail": "Finance application not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response({"loan": FinanceApplicationSerializer(application).data})


class StaffLoanDecisionView(APIView):
    permission_classes = [StaffOnlyPermission]

    def patch(self, request, application_id: str):
        application = FinanceApplication.objects.filter(id=application_id).first()
        if not application:
            return Response({"detail": "Finance application not found."}, status=status.HTTP_404_NOT_FOUND)

        serializer = StaffDecisionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        status_value = data.get("status")
        if status_value:
            application.status = status_value
        if "approvedFrequency" in data:
            application.approved_payment_frequency = (data.get("approvedFrequency") or "").strip()
        if "approvedFirstWithdrawalDate" in data:
            application.approved_first_withdrawal_date = data.get("approvedFirstWithdrawalDate")
        if "approvedInstallments" in data:
            application.approved_installments = data.get("approvedInstallments")
        if "staffNotes" in data:
            application.staff_notes = (data.get("staffNotes") or "").strip()

        application.decided_at = timezone.now()
        application.decided_by = request.user
        application.save()

        lendstack_error: str | None = None
        if application.status == FinanceApplication.STATUS_APPROVED:
            loan_ready = _process_lendstack_loan_for_approved_application(application)
            if not loan_ready:
                lendstack_error = "Lendstack loan could not be created or funded. Shipment was not triggered."
            else:
                try:
                    _trigger_shipping_for_approved_finance_application(
                        application,
                        event_type="finance.staff.decision.approved",
                    )
                except Exception:  # noqa: BLE001
                    logger.exception(
                        "Failed to trigger shipment for approved finance application %s",
                        application.id,
                    )

        response_payload = {"ok": True, "loan": FinanceApplicationSerializer(application).data}
        if lendstack_error:
            response_payload["lendstackError"] = lendstack_error
        return Response(response_payload)

