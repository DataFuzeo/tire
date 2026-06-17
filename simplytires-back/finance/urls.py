from django.urls import path

from .views import (
    AccountPasswordSetupView,
    FinanceApplicationDetailView,
    FinanceApplicationProfileView,
    FinanceCaptureView,
    FinanceContactCheckView,
    FinanceContractSignView,
    FinanceIbvStartView,
    FinanceIbvView,
    FinanceLendstackCallbackView,
    FinanceLendstackLoanCallbackView,
    HealthView,
    LoanOverviewView,
    LoginView,
    MeView,
    OrderCaptureView,
    ShippingEstimateView,
    ShipmentTrackingSyncView,
    SignupView,
    StripeWebhookView,
    StaffLoanDecisionView,
    StaffLoanDetailView,
    StaffLoanQueueView,
)

urlpatterns = [
    path("health/", HealthView.as_view(), name="health"),
    path("auth/signup/", SignupView.as_view(), name="auth-signup"),
    path("auth/login/", LoginView.as_view(), name="auth-login"),
    path("auth/account-setup/", AccountPasswordSetupView.as_view(), name="auth-account-setup"),
    path("auth/me/", MeView.as_view(), name="auth-me"),

    path("finance/captures/", FinanceCaptureView.as_view(), name="finance-captures"),
    path("orders/captures/", OrderCaptureView.as_view(), name="order-captures"),
    path("shipping/estimate/", ShippingEstimateView.as_view(), name="shipping-estimate"),
    path("finance/contact-check/", FinanceContactCheckView.as_view(), name="finance-contact-check"),
    path("finance/ibv/", FinanceIbvView.as_view(), name="finance-ibv"),
    path("finance/lendstack/callback/", FinanceLendstackCallbackView.as_view(), name="finance-lendstack-callback"),
    path("finance/lendstack/loan-callback/", FinanceLendstackLoanCallbackView.as_view(), name="finance-lendstack-loan-callback"),
    path("finance/applications/<uuid:application_id>/", FinanceApplicationDetailView.as_view(), name="finance-application-detail"),
    path("finance/applications/<uuid:application_id>/profile/", FinanceApplicationProfileView.as_view(), name="finance-application-profile"),
    path("finance/applications/<uuid:application_id>/ibv/start/", FinanceIbvStartView.as_view(), name="finance-application-ibv-start"),
    path("finance/applications/<uuid:application_id>/contract/sign/", FinanceContractSignView.as_view(), name="finance-application-contract-sign"),

    path("dashboard/loan-overview/", LoanOverviewView.as_view(), name="dashboard-loan-overview"),
    path("dashboard/orders/", LoanOverviewView.as_view(), name="dashboard-orders"),
    path("integrations/stripe/webhook/", StripeWebhookView.as_view(), name="integrations-stripe-webhook"),
    path("integrations/fedex/track/sync/", ShipmentTrackingSyncView.as_view(), name="integrations-fedex-track-sync"),

    path("staff/loans/", StaffLoanQueueView.as_view(), name="staff-loans"),
    path("staff/loans/<uuid:application_id>/", StaffLoanDetailView.as_view(), name="staff-loan-detail"),
    path("staff/loans/<uuid:application_id>/decision/", StaffLoanDecisionView.as_view(), name="staff-loan-decision"),
]

