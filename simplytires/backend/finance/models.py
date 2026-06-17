import uuid

from django.conf import settings
from django.db import models


class CustomerProfile(models.Model):
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="profile",
    )
    phone = models.CharField(max_length=40, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"Profile<{self.user.email}>"


class FinanceApplication(models.Model):
    STATUS_CAPTURED = "captured"
    STATUS_PROFILE_COMPLETED = "profile_completed"
    STATUS_IBV_STARTED = "ibv_started"
    STATUS_IBV_COMPLETED = "ibv_completed"
    STATUS_CONTRACT_SIGNED = "contract_signed"
    STATUS_UNDER_REVIEW = "under_review"
    STATUS_APPROVED = "approved"
    STATUS_DECLINED = "declined"

    STATUS_CHOICES = [
        (STATUS_CAPTURED, "Captured"),
        (STATUS_PROFILE_COMPLETED, "Profile Completed"),
        (STATUS_IBV_STARTED, "IBV Started"),
        (STATUS_IBV_COMPLETED, "IBV Completed"),
        (STATUS_CONTRACT_SIGNED, "Contract Signed"),
        (STATUS_UNDER_REVIEW, "Under Review"),
        (STATUS_APPROVED, "Approved"),
        (STATUS_DECLINED, "Declined"),
    ]

    PAYMENT_WEEKLY = "weekly"
    PAYMENT_BIWEEKLY = "biweekly"
    PAYMENT_CHOICES = [
        (PAYMENT_WEEKLY, "Weekly"),
        (PAYMENT_BIWEEKLY, "Bi-weekly"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    public_token = models.UUIDField(default=uuid.uuid4, editable=False, db_index=True)

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name="finance_applications",
        null=True,
        blank=True,
    )

    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default=STATUS_CAPTURED)

    applicant_email = models.EmailField(blank=True)
    applicant_email_normalized = models.CharField(max_length=255, blank=True, db_index=True)
    applicant_first_name = models.CharField(max_length=120, blank=True)
    applicant_last_name = models.CharField(max_length=120, blank=True)
    applicant_phone = models.CharField(max_length=40, blank=True)
    applicant_address = models.CharField(max_length=255, blank=True)

    captured_at = models.DateTimeField(null=True, blank=True)
    source_path = models.CharField(max_length=255, blank=True)
    finance_redirect_path = models.CharField(max_length=255, blank=True)

    form_fields = models.JSONField(default=dict, blank=True)
    summary = models.JSONField(default=dict, blank=True)
    product = models.JSONField(default=dict, blank=True)
    pricing = models.JSONField(default=dict, blank=True)

    employment_title = models.CharField(max_length=120, blank=True)
    employment_company = models.CharField(max_length=160, blank=True)
    employment_phone = models.CharField(max_length=40, blank=True)
    employment_duration_months = models.PositiveIntegerField(null=True, blank=True)

    reference1_name = models.CharField(max_length=120, blank=True)
    reference1_relation = models.CharField(max_length=120, blank=True)
    reference1_phone = models.CharField(max_length=40, blank=True)
    reference2_name = models.CharField(max_length=120, blank=True)
    reference2_relation = models.CharField(max_length=120, blank=True)
    reference2_phone = models.CharField(max_length=40, blank=True)

    preferred_payment_frequency = models.CharField(
        max_length=16,
        choices=PAYMENT_CHOICES,
        blank=True,
    )
    preferred_start_date = models.DateField(null=True, blank=True)
    reference_consent = models.BooleanField(default=False)

    flinks_login_id = models.CharField(max_length=128, blank=True)
    ibv_payload = models.JSONField(default=dict, blank=True)
    ibv_completed_at = models.DateTimeField(null=True, blank=True)

    lendstack_request_payload = models.JSONField(default=dict, blank=True)
    lendstack_status_payload = models.JSONField(default=dict, blank=True)

    LENDSTACK_LOAN_PENDING = "pending"
    LENDSTACK_LOAN_CREATED = "created"
    LENDSTACK_LOAN_FUNDED = "funded"
    LENDSTACK_LOAN_ACTIVE = "active"
    LENDSTACK_LOAN_FAILED = "failed"
    LENDSTACK_LOAN_STATUS_CHOICES = [
        (LENDSTACK_LOAN_PENDING, "Pending"),
        (LENDSTACK_LOAN_CREATED, "Created"),
        (LENDSTACK_LOAN_FUNDED, "Funded"),
        (LENDSTACK_LOAN_ACTIVE, "Active"),
        (LENDSTACK_LOAN_FAILED, "Failed"),
    ]

    lendstack_loan_id = models.CharField(max_length=255, blank=True, db_index=True)
    lendstack_loan_status = models.CharField(
        max_length=32,
        choices=LENDSTACK_LOAN_STATUS_CHOICES,
        blank=True,
        default="",
    )
    lendstack_loan_request_payload = models.JSONField(default=dict, blank=True)
    lendstack_loan_status_payload = models.JSONField(default=dict, blank=True)
    payment_schedule = models.JSONField(default=list, blank=True)

    contract_signer_name = models.CharField(max_length=255, blank=True)
    contract_signature_text = models.TextField(blank=True)
    contract_signed_ip = models.CharField(max_length=64, blank=True)
    contract_signed_at = models.DateTimeField(null=True, blank=True)
    contract_version = models.CharField(max_length=40, default="v1")
    contract_snapshot = models.JSONField(default=dict, blank=True)

    approved_payment_frequency = models.CharField(
        max_length=16,
        choices=PAYMENT_CHOICES,
        blank=True,
    )
    approved_first_withdrawal_date = models.DateField(null=True, blank=True)
    approved_installments = models.PositiveIntegerField(null=True, blank=True)
    staff_notes = models.TextField(blank=True)
    decided_at = models.DateTimeField(null=True, blank=True)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name="finance_decisions",
        null=True,
        blank=True,
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"FinanceApplication<{self.id}>"


class CheckoutCapture(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name="checkout_captures",
        null=True,
        blank=True,
    )
    captured_at = models.DateTimeField(null=True, blank=True)
    source_path = models.CharField(max_length=255, blank=True)
    form_fields = models.JSONField(default=dict, blank=True)
    summary = models.JSONField(default=dict, blank=True)
    product = models.JSONField(default=dict, blank=True)
    pricing = models.JSONField(default=dict, blank=True)
    checkout = models.JSONField(default=dict, blank=True)

    applicant_email = models.EmailField(blank=True)
    applicant_email_normalized = models.CharField(max_length=255, blank=True, db_index=True)
    applicant_first_name = models.CharField(max_length=120, blank=True)
    applicant_last_name = models.CharField(max_length=120, blank=True)
    applicant_phone = models.CharField(max_length=40, blank=True)
    applicant_address = models.CharField(max_length=255, blank=True)

    matched_order = models.ForeignKey(
        "Order",
        on_delete=models.SET_NULL,
        related_name="checkout_captures",
        null=True,
        blank=True,
    )
    matched_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"CheckoutCapture<{self.id}>"


class Order(models.Model):
    STATUS_PENDING = "pending"
    STATUS_PAID = "paid"
    STATUS_PAYMENT_FAILED = "payment_failed"
    STATUS_SHIPMENT_PENDING = "shipment_pending"
    STATUS_SHIPMENT_CREATED = "shipment_created"
    STATUS_IN_TRANSIT = "in_transit"
    STATUS_OUT_FOR_DELIVERY = "out_for_delivery"
    STATUS_DELIVERED = "delivered"
    STATUS_EXCEPTION = "exception"
    STATUS_CANCELLED = "cancelled"

    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_PAID, "Paid"),
        (STATUS_PAYMENT_FAILED, "Payment Failed"),
        (STATUS_SHIPMENT_PENDING, "Shipment Pending"),
        (STATUS_SHIPMENT_CREATED, "Shipment Created"),
        (STATUS_IN_TRANSIT, "In Transit"),
        (STATUS_OUT_FOR_DELIVERY, "Out for Delivery"),
        (STATUS_DELIVERED, "Delivered"),
        (STATUS_EXCEPTION, "Exception"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    SOURCE_STRIPE_WEBHOOK = "stripe_webhook"
    SOURCE_FINANCE_APPROVAL = "finance_approval"
    SOURCE_CHOICES = [
        (SOURCE_STRIPE_WEBHOOK, "Stripe Webhook"),
        (SOURCE_FINANCE_APPROVAL, "Finance Approval"),
    ]

    ORDER_TYPE_CASH = "cash"
    ORDER_TYPE_FINANCE = "finance"
    ORDER_TYPE_CHOICES = [
        (ORDER_TYPE_CASH, "Cash"),
        (ORDER_TYPE_FINANCE, "Finance"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name="orders",
        null=True,
        blank=True,
    )

    source = models.CharField(max_length=32, choices=SOURCE_CHOICES, default=SOURCE_STRIPE_WEBHOOK)
    order_type = models.CharField(
        max_length=16,
        choices=ORDER_TYPE_CHOICES,
        default=ORDER_TYPE_CASH,
        db_index=True,
    )
    finance_application = models.OneToOneField(
        FinanceApplication,
        on_delete=models.SET_NULL,
        related_name="fulfillment_order",
        null=True,
        blank=True,
    )
    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default=STATUS_PENDING)

    stripe_event_id = models.CharField(max_length=255, blank=True, db_index=True)
    stripe_session_id = models.CharField(max_length=255, unique=True, db_index=True)
    stripe_payment_intent_id = models.CharField(max_length=255, blank=True, db_index=True)
    stripe_customer_id = models.CharField(max_length=255, blank=True, db_index=True)

    widget_order_id = models.CharField(max_length=255, blank=True, db_index=True)
    checkout_payload = models.JSONField(default=dict, blank=True)
    line_items_payload = models.JSONField(default=dict, blank=True)

    currency = models.CharField(max_length=12, blank=True, default="cad")
    subtotal_amount_cents = models.IntegerField(null=True, blank=True)
    shipping_amount_cents = models.IntegerField(null=True, blank=True)
    tax_amount_cents = models.IntegerField(null=True, blank=True)
    total_amount_cents = models.IntegerField(null=True, blank=True)

    customer_email = models.EmailField(blank=True)
    customer_email_normalized = models.CharField(max_length=255, blank=True, db_index=True)
    customer_name = models.CharField(max_length=255, blank=True)
    customer_phone = models.CharField(max_length=64, blank=True)

    shipping_name = models.CharField(max_length=255, blank=True)
    shipping_phone = models.CharField(max_length=64, blank=True)
    shipping_address_line1 = models.CharField(max_length=255, blank=True)
    shipping_address_line2 = models.CharField(max_length=255, blank=True)
    shipping_city = models.CharField(max_length=120, blank=True)
    shipping_state = models.CharField(max_length=120, blank=True)
    shipping_postal_code = models.CharField(max_length=40, blank=True)
    shipping_country = models.CharField(max_length=3, blank=True)

    paid_at = models.DateTimeField(null=True, blank=True)
    shipment_requested_at = models.DateTimeField(null=True, blank=True)
    shipment_created_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"Order<{self.stripe_session_id}>"


class ShippingProviderSettings(models.Model):
    PROVIDER_FEDEX = "fedex"
    PROVIDER_FREIGHTCOM = "freightcom"
    PROVIDER_CHOICES = [
        (PROVIDER_FEDEX, "FedEx"),
        (PROVIDER_FREIGHTCOM, "Freightcom"),
    ]

    active_provider = models.CharField(
        max_length=24,
        choices=PROVIDER_CHOICES,
        default=PROVIDER_FEDEX,
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Shipping Provider Settings"
        verbose_name_plural = "Shipping Provider Settings"

    def __str__(self) -> str:
        return f"ShippingProviderSettings<{self.active_provider}>"


class Shipment(models.Model):
    STATUS_PENDING = "pending"
    STATUS_LABEL_CREATED = "label_created"
    STATUS_IN_TRANSIT = "in_transit"
    STATUS_OUT_FOR_DELIVERY = "out_for_delivery"
    STATUS_DELIVERED = "delivered"
    STATUS_EXCEPTION = "exception"
    STATUS_CANCELLED = "cancelled"
    STATUS_FAILED = "failed"
    STATUS_UNKNOWN = "unknown"

    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_LABEL_CREATED, "Label Created"),
        (STATUS_IN_TRANSIT, "In Transit"),
        (STATUS_OUT_FOR_DELIVERY, "Out for Delivery"),
        (STATUS_DELIVERED, "Delivered"),
        (STATUS_EXCEPTION, "Exception"),
        (STATUS_CANCELLED, "Cancelled"),
        (STATUS_FAILED, "Failed"),
        (STATUS_UNKNOWN, "Unknown"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    order = models.OneToOneField(
        Order,
        on_delete=models.CASCADE,
        related_name="shipment",
    )

    carrier = models.CharField(max_length=40, default="fedex")
    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default=STATUS_PENDING)

    tracking_number = models.CharField(max_length=120, blank=True, db_index=True)
    tracking_numbers = models.JSONField(default=list, blank=True)
    package_count = models.PositiveIntegerField(default=1)
    tracking_url = models.URLField(blank=True)
    service_type = models.CharField(max_length=120, blank=True)
    packaging_type = models.CharField(max_length=120, blank=True)
    fedex_shipment_id = models.CharField(max_length=255, blank=True, db_index=True)
    fedex_transaction_id = models.CharField(max_length=255, blank=True)
    freightcom_shipment_id = models.CharField(max_length=255, blank=True, db_index=True)
    freightcom_transaction_number = models.CharField(max_length=255, blank=True)

    label_format = models.CharField(max_length=40, blank=True)
    label_data_base64 = models.TextField(blank=True)

    ship_date = models.DateField(null=True, blank=True)
    eta_date = models.DateField(null=True, blank=True)

    request_payload = models.JSONField(default=dict, blank=True)
    response_payload = models.JSONField(default=dict, blank=True)
    last_tracking_payload = models.JSONField(default=dict, blank=True)
    last_tracking_at = models.DateTimeField(null=True, blank=True)
    last_error = models.TextField(blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"Shipment<{self.tracking_number or self.id}>"


class StripeWebhookEvent(models.Model):
    event_id = models.CharField(max_length=255, unique=True, db_index=True)
    event_type = models.CharField(max_length=120, blank=True)
    livemode = models.BooleanField(default=False)
    processed = models.BooleanField(default=False)
    payload = models.JSONField(default=dict, blank=True)
    error_message = models.TextField(blank=True)
    received_at = models.DateTimeField(auto_now_add=True)
    processed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-received_at"]

    def __str__(self) -> str:
        return f"StripeWebhookEvent<{self.event_id}>"

