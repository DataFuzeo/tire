from django.contrib.auth.models import User
from rest_framework import serializers

from .models import CustomerProfile, FinanceApplication, Order, Shipment


def _normalize_phone(value: str | None) -> str:
    return "".join(ch for ch in str(value or "") if ch.isdigit())


def _phone_in_use(phone: str, exclude_user_id: int | None = None) -> bool:
    normalized = _normalize_phone(phone)
    if not normalized:
        return False

    qs = CustomerProfile.objects.exclude(phone="")
    if exclude_user_id:
        qs = qs.exclude(user_id=exclude_user_id)

    for profile_phone in qs.values_list("phone", flat=True):
        if _normalize_phone(profile_phone) == normalized:
            return True
    return False


def _sanitize_client_product_payload(product: object) -> dict:
    if not isinstance(product, dict):
        return {}

    cleaned: dict = {}
    for key, value in product.items():
        key_text = str(key or "").strip()
        if not key_text:
            continue

        value_text = str(value or "").strip()
        key_lower = key_text.lower()
        value_lower = value_text.lower()

        if "flinks" in key_lower or "flinks" in value_lower:
            continue
        if "login" in key_lower and "id" in key_lower:
            continue
        if "login id" in value_lower:
            continue

        cleaned[key_text] = value

    return cleaned


class UserSerializer(serializers.ModelSerializer):
    role = serializers.SerializerMethodField()
    phone = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "email", "first_name", "last_name", "role", "phone"]

    def get_role(self, obj: User) -> str:
        if obj.is_superuser:
            return "superadmin"
        if obj.is_staff:
            return "staff"
        return "customer"

    def get_phone(self, obj: User) -> str:
        profile = getattr(obj, "profile", None)
        return profile.phone if profile else ""


class SignupSerializer(serializers.Serializer):
    firstName = serializers.CharField(max_length=150)
    lastName = serializers.CharField(max_length=150)
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(min_length=6, max_length=128, write_only=True)
    phone = serializers.CharField(max_length=40, required=False, allow_blank=True)

    def validate_email(self, value: str) -> str:
        email = value.lower().strip()
        if User.objects.filter(username=email).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return email

    def validate_phone(self, value: str) -> str:
        phone = (value or "").strip()
        if phone and _phone_in_use(phone):
            raise serializers.ValidationError("This phone number is already used by another account.")
        return phone

    def create(self, validated_data: dict) -> User:
        user = User.objects.create_user(
            username=validated_data["email"],
            email=validated_data["email"],
            first_name=validated_data["firstName"].strip(),
            last_name=validated_data["lastName"].strip(),
            password=validated_data["password"],
        )
        CustomerProfile.objects.create(user=user, phone=validated_data.get("phone", "").strip())
        return user


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(max_length=128, write_only=True)

    def validate_email(self, value: str) -> str:
        return value.lower().strip()


class AccountPasswordSetupSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254)
    phone = serializers.CharField(max_length=40)
    password = serializers.CharField(min_length=8, max_length=128, write_only=True)
    confirmPassword = serializers.CharField(min_length=8, max_length=128, write_only=True)

    def validate_email(self, value: str) -> str:
        return value.lower().strip()

    def validate_phone(self, value: str) -> str:
        return (value or "").strip()

    def validate(self, attrs):
        if attrs.get("password") != attrs.get("confirmPassword"):
            raise serializers.ValidationError({"confirmPassword": "Passwords do not match."})
        return attrs


class FinanceCaptureSerializer(serializers.Serializer):
    capturedAt = serializers.DateTimeField(required=False)
    path = serializers.CharField(max_length=255, required=False, allow_blank=True)
    financeRedirectPath = serializers.CharField(max_length=255, required=False, allow_blank=True)
    formFields = serializers.JSONField(required=False)
    summary = serializers.JSONField(required=False)
    product = serializers.JSONField(required=False)
    pricing = serializers.JSONField(required=False)
    checkout = serializers.JSONField(required=False)


class FinanceContactCheckSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254, required=False, allow_blank=True)
    phone = serializers.CharField(max_length=40, required=False, allow_blank=True)

    def validate_email(self, value: str) -> str:
        return (value or "").strip().lower()

    def validate_phone(self, value: str) -> str:
        return (value or "").strip()


class ShippingEstimateSerializer(serializers.Serializer):
    tireQuantity = serializers.IntegerField(required=False, min_value=1, max_value=20)
    subTotal = serializers.FloatField(required=False, min_value=0)
    taxTotal = serializers.FloatField(required=False, min_value=0)
    tireSize = serializers.CharField(max_length=64, required=False, allow_blank=True)
    tireDescription = serializers.CharField(max_length=255, required=False, allow_blank=True)
    shippingCountry = serializers.CharField(max_length=12, required=False, allow_blank=True)
    shippingState = serializers.CharField(max_length=120, required=False, allow_blank=True)
    shippingPostalCode = serializers.CharField(max_length=40, required=False, allow_blank=True)
    shippingCity = serializers.CharField(max_length=120, required=False, allow_blank=True)


class ApplicationAccessSerializer(serializers.Serializer):
    applicationId = serializers.UUIDField()
    publicToken = serializers.CharField(required=False, allow_blank=True)


class FinanceProfileSerializer(serializers.Serializer):
    firstName = serializers.CharField(max_length=120)
    lastName = serializers.CharField(max_length=120)
    email = serializers.EmailField(max_length=254)
    phone = serializers.CharField(max_length=40)
    address = serializers.CharField(max_length=255, required=False, allow_blank=True)
    shippingAddressLine1 = serializers.CharField(max_length=255, required=False, allow_blank=True)
    shippingAddressLine2 = serializers.CharField(max_length=255, required=False, allow_blank=True)
    shippingCity = serializers.CharField(max_length=120, required=False, allow_blank=True)
    shippingState = serializers.CharField(max_length=120, required=False, allow_blank=True)
    shippingPostalCode = serializers.CharField(max_length=40, required=False, allow_blank=True)
    shippingCountry = serializers.CharField(max_length=120, required=False, allow_blank=True)

    jobTitle = serializers.CharField(max_length=120)
    employer = serializers.CharField(max_length=160, required=False, allow_blank=True)
    jobPhone = serializers.CharField(max_length=40)
    jobDurationMonths = serializers.IntegerField(min_value=0, max_value=900, required=False, allow_null=True)

    reference1Name = serializers.CharField(max_length=120)
    reference1Relation = serializers.CharField(max_length=120, required=False, allow_blank=True)
    reference1Phone = serializers.CharField(max_length=40)
    reference2Name = serializers.CharField(max_length=120)
    reference2Relation = serializers.CharField(max_length=120, required=False, allow_blank=True)
    reference2Phone = serializers.CharField(max_length=40)

    preferredFrequency = serializers.ChoiceField(choices=["weekly", "biweekly"])
    preferredStartDate = serializers.DateField()
    referenceConsent = serializers.BooleanField()
    password = serializers.CharField(min_length=6, max_length=128, required=False, allow_blank=True, write_only=True)
    confirmPassword = serializers.CharField(min_length=6, max_length=128, required=False, allow_blank=True, write_only=True)


class IbvUpdateSerializer(serializers.Serializer):
    applicationId = serializers.UUIDField(required=False)
    publicToken = serializers.CharField(max_length=128, required=False, allow_blank=True)
    flinksLoginId = serializers.CharField(max_length=128, required=False, allow_blank=True)
    payload = serializers.JSONField(required=False)


class ContractSignSerializer(serializers.Serializer):
    signerName = serializers.CharField(max_length=255)
    signatureText = serializers.CharField(max_length=4000)
    contractSnapshot = serializers.JSONField(required=False)


class StaffDecisionSerializer(serializers.Serializer):
    status = serializers.ChoiceField(
        choices=[
            FinanceApplication.STATUS_UNDER_REVIEW,
            FinanceApplication.STATUS_APPROVED,
            FinanceApplication.STATUS_DECLINED,
            FinanceApplication.STATUS_CONTRACT_SIGNED,
            FinanceApplication.STATUS_IBV_COMPLETED,
        ],
        required=False,
    )
    approvedFrequency = serializers.ChoiceField(choices=["weekly", "biweekly"], required=False, allow_blank=True)
    approvedFirstWithdrawalDate = serializers.DateField(required=False, allow_null=True)
    approvedInstallments = serializers.IntegerField(required=False, allow_null=True, min_value=1, max_value=120)
    staffNotes = serializers.CharField(required=False, allow_blank=True)


class FinanceApplicationSerializer(serializers.ModelSerializer):
    class Meta:
        model = FinanceApplication
        fields = [
            "id",
            "public_token",
            "status",
            "captured_at",
            "source_path",
            "finance_redirect_path",
            "applicant_email",
            "applicant_first_name",
            "applicant_last_name",
            "applicant_phone",
            "applicant_address",
            "form_fields",
            "summary",
            "product",
            "pricing",
            "employment_title",
            "employment_company",
            "employment_phone",
            "employment_duration_months",
            "reference1_name",
            "reference1_relation",
            "reference1_phone",
            "reference2_name",
            "reference2_relation",
            "reference2_phone",
            "preferred_payment_frequency",
            "preferred_start_date",
            "reference_consent",
            "flinks_login_id",
            "ibv_payload",
            "ibv_completed_at",
            "lendstack_request_payload",
            "lendstack_status_payload",
            "lendstack_loan_id",
            "lendstack_loan_status",
            "lendstack_loan_request_payload",
            "lendstack_loan_status_payload",
            "payment_schedule",
            "contract_signer_name",
            "contract_signature_text",
            "contract_signed_ip",
            "contract_signed_at",
            "contract_version",
            "contract_snapshot",
            "approved_payment_frequency",
            "approved_first_withdrawal_date",
            "approved_installments",
            "staff_notes",
            "decided_at",
            "decided_by",
            "created_at",
            "updated_at",
        ]


def _finance_client_status(status: str) -> str:
    if status in {
        FinanceApplication.STATUS_CAPTURED,
        FinanceApplication.STATUS_PROFILE_COMPLETED,
        FinanceApplication.STATUS_IBV_STARTED,
        FinanceApplication.STATUS_IBV_COMPLETED,
        FinanceApplication.STATUS_CONTRACT_SIGNED,
    }:
        return "in_progress"
    if status == FinanceApplication.STATUS_UNDER_REVIEW:
        return "under_review"
    if status == FinanceApplication.STATUS_APPROVED:
        return "approved"
    if status == FinanceApplication.STATUS_DECLINED:
        return "declined"
    return "in_progress"


def _payment_schedule_summary(schedule: object) -> dict:
    normalized = schedule if isinstance(schedule, list) else []
    paid_statuses = {"paid", "completed", "success"}
    paid_count = 0
    next_payment = None
    for item in normalized:
        if not isinstance(item, dict):
            continue
        item_status = str(item.get("status") or "").strip().lower()
        if item_status in paid_statuses:
            paid_count += 1
        elif next_payment is None and item_status in {"", "scheduled", "pending", "upcoming"}:
            next_payment = {
                "dueDate": str(item.get("dueDate") or item.get("due_date") or "").strip(),
                "amount": item.get("amount"),
                "installmentNumber": item.get("installmentNumber") or item.get("installment_number"),
            }
    return {
        "paymentsMade": paid_count,
        "paymentsRemaining": max(len(normalized) - paid_count, 0),
        "nextPayment": next_payment,
    }


class LoanOverviewSerializer(serializers.ModelSerializer):
    capturedAt = serializers.DateTimeField(source="captured_at")
    createdAt = serializers.DateTimeField(source="created_at")
    orderType = serializers.SerializerMethodField()
    clientStatus = serializers.SerializerMethodField()
    paymentSchedule = serializers.JSONField(source="payment_schedule")
    nextPayment = serializers.SerializerMethodField()
    paymentsMade = serializers.SerializerMethodField()
    paymentsRemaining = serializers.SerializerMethodField()
    shipment = serializers.SerializerMethodField()
    lendstackLoanStatus = serializers.CharField(source="lendstack_loan_status", read_only=True)

    class Meta:
        model = FinanceApplication
        fields = [
            "id",
            "status",
            "orderType",
            "clientStatus",
            "capturedAt",
            "createdAt",
            "pricing",
            "product",
            "preferred_payment_frequency",
            "preferred_start_date",
            "approved_payment_frequency",
            "approved_first_withdrawal_date",
            "approved_installments",
            "contract_signed_at",
            "paymentSchedule",
            "nextPayment",
            "paymentsMade",
            "paymentsRemaining",
            "shipment",
            "lendstackLoanStatus",
        ]

    def get_orderType(self, _obj: FinanceApplication) -> str:
        return "finance"

    def get_clientStatus(self, obj: FinanceApplication) -> str:
        return _finance_client_status(obj.status)

    def _schedule_summary(self, obj: FinanceApplication) -> dict:
        return _payment_schedule_summary(obj.payment_schedule)

    def get_nextPayment(self, obj: FinanceApplication):
        return self._schedule_summary(obj).get("nextPayment")

    def get_paymentsMade(self, obj: FinanceApplication) -> int:
        return int(self._schedule_summary(obj).get("paymentsMade") or 0)

    def get_paymentsRemaining(self, obj: FinanceApplication) -> int:
        return int(self._schedule_summary(obj).get("paymentsRemaining") or 0)

    def get_shipment(self, obj: FinanceApplication):
        fulfillment_order = getattr(obj, "fulfillment_order", None)
        if not fulfillment_order:
            return None
        shipment = getattr(fulfillment_order, "shipment", None)
        if not shipment:
            return None
        return ShipmentOverviewSerializer(shipment).data

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["product"] = _sanitize_client_product_payload(data.get("product"))
        return data


class ShipmentOverviewSerializer(serializers.ModelSerializer):
    createdAt = serializers.DateTimeField(source="created_at")
    updatedAt = serializers.DateTimeField(source="updated_at")
    lastTrackingAt = serializers.DateTimeField(source="last_tracking_at", allow_null=True)

    class Meta:
        model = Shipment
        fields = [
            "carrier",
            "status",
            "tracking_number",
            "tracking_numbers",
            "package_count",
            "tracking_url",
            "service_type",
            "packaging_type",
            "ship_date",
            "eta_date",
            "lastTrackingAt",
            "createdAt",
            "updatedAt",
        ]


class OrderOverviewSerializer(serializers.ModelSerializer):
    createdAt = serializers.DateTimeField(source="created_at")
    paidAt = serializers.DateTimeField(source="paid_at", allow_null=True)
    shipmentCreatedAt = serializers.DateTimeField(source="shipment_created_at", allow_null=True)
    shipment = ShipmentOverviewSerializer(read_only=True)

    class Meta:
        model = Order
        fields = [
            "id",
            "status",
            "order_type",
            "stripe_session_id",
            "stripe_payment_intent_id",
            "widget_order_id",
            "currency",
            "subtotal_amount_cents",
            "shipping_amount_cents",
            "tax_amount_cents",
            "total_amount_cents",
            "customer_email",
            "customer_name",
            "shipping_name",
            "shipping_city",
            "shipping_state",
            "shipping_postal_code",
            "shipping_country",
            "createdAt",
            "paidAt",
            "shipmentCreatedAt",
            "shipment",
        ]
