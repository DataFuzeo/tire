import hashlib
import hmac
import json
import os
import time
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth.models import User
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone
from rest_framework.authtoken.models import Token

from .models import CheckoutCapture, CustomerProfile, FinanceApplication, Order, Shipment, StripeWebhookEvent
from .views import _ensure_fedex_shipment, _fedex_scope_hint, _fedex_shipment_payload, _fedex_token, _sync_shipment_tracking


class StripeWebhookTests(TestCase):
    def setUp(self):
        self.webhook_secret = "whsec_test_secret"
        os.environ["STRIPE_WEBHOOK_SECRET"] = self.webhook_secret

    def tearDown(self):
        os.environ.pop("STRIPE_WEBHOOK_SECRET", None)

    def _signed_headers(self, payload: bytes) -> dict[str, str]:
        timestamp = str(int(time.time()))
        signed_payload = f"{timestamp}.{payload.decode('utf-8')}".encode("utf-8")
        signature = hmac.new(self.webhook_secret.encode("utf-8"), signed_payload, hashlib.sha256).hexdigest()
        return {"HTTP_STRIPE_SIGNATURE": f"t={timestamp},v1={signature}"}

    def _base_session(self) -> dict:
        return {
            "id": "cs_test_123",
            "payment_status": "paid",
            "currency": "cad",
            "amount_subtotal": 40000,
            "amount_total": 45000,
            "customer": "cus_123",
            "payment_intent": "pi_123",
            "created": int(time.time()),
            "shipping_cost": {"amount_total": 4000},
            "total_details": {"amount_tax": 1000},
            "customer_details": {
                "email": "customer@example.com",
                "name": "Test Customer",
                "phone": "5145551000",
                "address": {
                    "line1": "123 Main St",
                    "city": "Montreal",
                    "state": "QC",
                    "postal_code": "H1A1A1",
                    "country": "CA",
                },
            },
            "shipping_details": {
                "name": "Test Customer",
                "phone": "5145551000",
                "address": {
                    "line1": "123 Main St",
                    "city": "Montreal",
                    "state": "QC",
                    "postal_code": "H1A1A1",
                    "country": "CA",
                },
            },
            "metadata": {
                "order_id": "ORDER-1001",
            },
        }

    def _base_charge(self, *, include_address: bool = True) -> dict:
        address = {
            "line1": "123 Main St",
            "line2": "",
            "city": "Montreal",
            "state": "QC",
            "postal_code": "H1A1A1",
            "country": "CA",
        }
        billing_address = address if include_address else {}
        return {
            "id": "ch_test_123",
            "object": "charge",
            "status": "succeeded",
            "paid": True,
            "amount": 8360,
            "currency": "cad",
            "customer": "cus_123",
            "payment_intent": "pi_123",
            "description": "Tireconnect: Order #38774 - Simply Tires",
            "created": int(time.time()),
            "metadata": {},
            "billing_details": {
                "name": "Tina Cheung",
                "email": "customer@example.com",
                "phone": "5145551000",
                "address": billing_address,
            },
            "shipping": {},
        }

    @patch("finance.views._ensure_fedex_shipment")
    @patch("finance.views._stripe_expand_checkout_session")
    def test_checkout_completed_creates_order(self, mock_expand_session, mock_ensure_fedex):
        session = self._base_session()
        line_items = {
            "data": [
                {"description": "Winter Tire", "quantity": 4},
            ]
        }
        mock_expand_session.return_value = (session, line_items)
        mock_ensure_fedex.return_value = None

        event_payload = {
            "id": "evt_test_001",
            "type": "checkout.session.completed",
            "livemode": False,
            "data": {"object": {"id": session["id"], "payment_status": "paid"}},
        }

        body = json.dumps(event_payload).encode("utf-8")
        response = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            **self._signed_headers(body),
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(Order.objects.count(), 1)
        order = Order.objects.first()
        assert order is not None
        self.assertEqual(order.stripe_session_id, "cs_test_123")
        self.assertEqual(order.order_type, Order.ORDER_TYPE_CASH)
        self.assertEqual(order.status, Order.STATUS_SHIPMENT_PENDING)
        self.assertEqual(order.widget_order_id, "ORDER-1001")
        self.assertEqual(StripeWebhookEvent.objects.count(), 1)
        event = StripeWebhookEvent.objects.first()
        assert event is not None
        self.assertTrue(event.processed)

    @patch("finance.views._ensure_fedex_shipment")
    @patch("finance.views._stripe_expand_checkout_session")
    def test_duplicate_webhook_event_is_idempotent(self, mock_expand_session, mock_ensure_fedex):
        session = self._base_session()
        mock_expand_session.return_value = (session, {"data": []})
        mock_ensure_fedex.return_value = None

        event_payload = {
            "id": "evt_test_duplicate",
            "type": "checkout.session.completed",
            "livemode": False,
            "data": {"object": {"id": session["id"], "payment_status": "paid"}},
        }
        body = json.dumps(event_payload).encode("utf-8")
        headers = self._signed_headers(body)

        first = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            **headers,
        )
        second = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            **headers,
        )

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(Order.objects.count(), 1)
        self.assertEqual(StripeWebhookEvent.objects.count(), 1)
        second_payload = second.json()
        self.assertTrue(second_payload.get("duplicate"))

    def test_invalid_signature_rejected(self):
        event_payload = {
            "id": "evt_bad_sig",
            "type": "checkout.session.completed",
            "livemode": False,
            "data": {"object": {"id": "cs_bad", "payment_status": "paid"}},
        }
        body = json.dumps(event_payload).encode("utf-8")
        response = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE="t=1,v1=bad",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(Order.objects.count(), 0)

    @patch("finance.views._ensure_fedex_shipment")
    @patch("finance.views._stripe_expand_charge")
    def test_charge_succeeded_creates_order_and_requests_shipment(self, mock_expand_charge, mock_ensure_fedex):
        charge = self._base_charge(include_address=True)
        mock_expand_charge.return_value = charge
        mock_ensure_fedex.return_value = None

        event_payload = {
            "id": "evt_charge_001",
            "type": "charge.succeeded",
            "livemode": False,
            "data": {"object": charge},
        }
        body = json.dumps(event_payload).encode("utf-8")
        response = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            **self._signed_headers(body),
        )

        self.assertEqual(response.status_code, 200)
        order = Order.objects.filter(stripe_session_id="ch_test_123").first()
        self.assertIsNotNone(order)
        assert order is not None
        self.assertEqual(order.status, Order.STATUS_SHIPMENT_PENDING)
        self.assertEqual(order.widget_order_id, "38774")
        self.assertEqual(order.shipping_address_line1, "123 Main St")
        self.assertEqual(order.shipping_city, "Montreal")
        self.assertEqual(order.shipping_state, "QC")
        self.assertEqual(order.shipping_postal_code, "H1A1A1")
        self.assertEqual(order.shipping_country, "CA")
        mock_ensure_fedex.assert_called_once()

    @patch("finance.views._ensure_fedex_shipment")
    @patch("finance.views._stripe_expand_charge")
    def test_charge_succeeded_without_shipping_address_does_not_create_shipment(self, mock_expand_charge, mock_ensure_fedex):
        charge = self._base_charge(include_address=False)
        mock_expand_charge.return_value = charge
        mock_ensure_fedex.return_value = None

        event_payload = {
            "id": "evt_charge_002",
            "type": "charge.succeeded",
            "livemode": False,
            "data": {"object": charge},
        }
        body = json.dumps(event_payload).encode("utf-8")
        response = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            **self._signed_headers(body),
        )

        self.assertEqual(response.status_code, 200)
        order = Order.objects.filter(stripe_session_id="ch_test_123").first()
        self.assertIsNotNone(order)
        assert order is not None
        self.assertEqual(order.status, Order.STATUS_SHIPMENT_PENDING)
        self.assertEqual(order.shipping_address_line1, "")
        mock_ensure_fedex.assert_not_called()

    @patch("finance.views._ensure_fedex_shipment")
    @patch("finance.views._stripe_expand_charge")
    def test_charge_succeeded_with_metadata_shipping_address_requests_shipment(self, mock_expand_charge, mock_ensure_fedex):
        charge = self._base_charge(include_address=False)
        charge["metadata"] = {
            "shipping address line 1": "200 Maple Rd",
            "shipping address line 2": "Unit 9",
            "shipping city": "Laval",
            "shipping province": "QC",
            "shipping postal code": "H7L3N3",
            "shipping country": "Canada",
        }
        mock_expand_charge.return_value = charge
        mock_ensure_fedex.return_value = None

        event_payload = {
            "id": "evt_charge_003",
            "type": "charge.succeeded",
            "livemode": False,
            "data": {"object": charge},
        }
        body = json.dumps(event_payload).encode("utf-8")
        response = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            **self._signed_headers(body),
        )

        self.assertEqual(response.status_code, 200)
        order = Order.objects.filter(stripe_session_id="ch_test_123").first()
        self.assertIsNotNone(order)
        assert order is not None
        self.assertEqual(order.shipping_address_line1, "200 Maple Rd")
        self.assertEqual(order.shipping_address_line2, "Unit 9")
        self.assertEqual(order.shipping_city, "Laval")
        self.assertEqual(order.shipping_state, "QC")
        self.assertEqual(order.shipping_postal_code, "H7L3N3")
        self.assertEqual(order.shipping_country, "CA")
        mock_ensure_fedex.assert_called_once()

    @patch("finance.views.EmailMessage.send")
    @patch("finance.views._ensure_fedex_shipment")
    @patch("finance.views._stripe_expand_charge")
    def test_charge_without_shipping_sends_manual_follow_up_email(self, mock_expand_charge, mock_ensure_fedex, mock_send):
        charge = self._base_charge(include_address=False)
        mock_expand_charge.return_value = charge
        mock_ensure_fedex.return_value = None
        mock_send.return_value = 1

        event_payload = {
            "id": "evt_charge_004",
            "type": "charge.succeeded",
            "livemode": False,
            "data": {"object": charge},
        }
        body = json.dumps(event_payload).encode("utf-8")
        response = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            **self._signed_headers(body),
        )

        self.assertEqual(response.status_code, 200)
        order = Order.objects.filter(stripe_session_id="ch_test_123").first()
        self.assertIsNotNone(order)
        assert order is not None
        self.assertGreaterEqual(mock_send.call_count, 1)
        flags = (order.checkout_payload or {}).get("_simplytires_email_flags", {})
        self.assertTrue(flags.get("missing_shipping_notified"))

    @patch("finance.views.EmailMessage.send")
    @patch("finance.views._ensure_fedex_shipment")
    @patch("finance.views._stripe_expand_charge")
    def test_charge_without_shipping_does_not_mark_email_flag_when_send_fails(self, mock_expand_charge, mock_ensure_fedex, mock_send):
        charge = self._base_charge(include_address=False)
        charge["billing_details"]["email"] = ""
        charge["billing_details"]["phone"] = ""
        mock_expand_charge.return_value = charge
        mock_ensure_fedex.return_value = None
        mock_send.side_effect = RuntimeError("smtp down")

        event_payload = {
            "id": "evt_charge_004b",
            "type": "charge.succeeded",
            "livemode": False,
            "data": {"object": charge},
        }
        body = json.dumps(event_payload).encode("utf-8")
        response = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            **self._signed_headers(body),
        )

        self.assertEqual(response.status_code, 200)
        order = Order.objects.filter(stripe_session_id="ch_test_123").first()
        self.assertIsNotNone(order)
        assert order is not None
        flags = (order.checkout_payload or {}).get("_simplytires_email_flags", {})
        self.assertFalse(flags.get("missing_shipping_notified"))

    @patch("finance.views._ensure_fedex_shipment")
    @patch("finance.views._stripe_expand_charge")
    def test_charge_succeeded_uses_widget_order_capture_fallback_for_shipping(self, mock_expand_charge, mock_ensure_fedex):
        CheckoutCapture.objects.create(
            applicant_email="widgetbuyer@example.com",
            applicant_email_normalized="widgetbuyer@example.com",
            applicant_first_name="Widget",
            applicant_last_name="Buyer",
            applicant_phone="5145552222",
            applicant_address="4100 Saint-Laurent Blvd, Montreal, QC H2W1Y7, CA",
            form_fields={
                "widget_order_id": "38774",
                "shipping_name": "Widget Buyer",
                "shipping_phone": "5145552222",
                "shipping_email": "widgetbuyer@example.com",
                "shipping_address_line1": "4100 Saint-Laurent Blvd",
                "shipping_city": "Montreal",
                "shipping_state": "QC",
                "shipping_postal_code": "H2W1Y7",
                "shipping_country": "CA",
            },
            summary={"orderReference": "38774"},
            pricing={"cashTotal": 83.60, "tireQuantity": 1},
            checkout={"tireQuantity": 1},
        )

        charge = self._base_charge(include_address=False)
        charge["billing_details"]["email"] = ""
        charge["billing_details"]["phone"] = ""
        charge["billing_details"]["name"] = ""
        mock_expand_charge.return_value = charge
        mock_ensure_fedex.return_value = None

        event_payload = {
            "id": "evt_charge_004c",
            "type": "charge.succeeded",
            "livemode": False,
            "data": {"object": charge},
        }
        body = json.dumps(event_payload).encode("utf-8")
        response = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            **self._signed_headers(body),
        )

        self.assertEqual(response.status_code, 200)
        order = Order.objects.filter(stripe_session_id="ch_test_123").first()
        self.assertIsNotNone(order)
        assert order is not None
        self.assertEqual(order.widget_order_id, "38774")
        self.assertEqual(order.shipping_name, "Widget Buyer")
        self.assertEqual(order.shipping_phone, "5145552222")
        self.assertEqual(order.shipping_address_line1, "4100 Saint-Laurent Blvd")
        self.assertEqual(order.shipping_city, "Montreal")
        self.assertEqual(order.shipping_state, "QC")
        self.assertEqual(order.shipping_postal_code, "H2W1Y7")
        self.assertEqual(order.shipping_country, "CA")
        self.assertEqual(order.customer_email, "widgetbuyer@example.com")
        mock_ensure_fedex.assert_called_once()

    @patch("finance.views._ensure_fedex_shipment")
    @patch("finance.views._stripe_expand_charge")
    def test_charge_succeeded_uses_amount_time_capture_fallback_when_reference_is_invalid(
        self,
        mock_expand_charge,
        mock_ensure_fedex,
    ):
        CheckoutCapture.objects.create(
            applicant_email="timefallback@example.com",
            applicant_email_normalized="timefallback@example.com",
            applicant_first_name="Time",
            applicant_last_name="Fallback",
            applicant_phone="5145559191",
            form_fields={
                "shipping_name": "Time Fallback",
                "shipping_phone": "5145559191",
                "shipping_email": "timefallback@example.com",
                "shipping_address_line1": "901 Example Ave",
                "shipping_city": "Montreal",
                "shipping_state": "QC",
                "shipping_postal_code": "H2H2H2",
                "shipping_country": "CA",
            },
            # Intentionally invalid order reference value.
            summary={"orderReference": "First", "Total Price": "$83.60"},
            pricing={"cashTotal": 83.60, "tireQuantity": 1},
            checkout={"tireQuantity": 1},
        )

        charge = self._base_charge(include_address=False)
        charge["billing_details"]["email"] = ""
        charge["billing_details"]["phone"] = ""
        charge["billing_details"]["name"] = ""
        mock_expand_charge.return_value = charge
        mock_ensure_fedex.return_value = None

        event_payload = {
            "id": "evt_charge_004d",
            "type": "charge.succeeded",
            "livemode": False,
            "data": {"object": charge},
        }
        body = json.dumps(event_payload).encode("utf-8")
        response = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            **self._signed_headers(body),
        )

        self.assertEqual(response.status_code, 200)
        order = Order.objects.filter(stripe_session_id="ch_test_123").first()
        self.assertIsNotNone(order)
        assert order is not None
        self.assertEqual(order.shipping_name, "Time Fallback")
        self.assertEqual(order.shipping_phone, "5145559191")
        self.assertEqual(order.shipping_address_line1, "901 Example Ave")
        self.assertEqual(order.shipping_city, "Montreal")
        self.assertEqual(order.shipping_state, "QC")
        self.assertEqual(order.shipping_postal_code, "H2H2H2")
        self.assertEqual(order.shipping_country, "CA")
        self.assertEqual(order.customer_email, "timefallback@example.com")
        mock_ensure_fedex.assert_called_once()

    @patch("finance.views._ensure_fedex_shipment")
    @patch("finance.views._stripe_expand_charge")
    def test_charge_succeeded_chooses_nearest_capture_when_amount_fallback_is_ambiguous(
        self,
        mock_expand_charge,
        mock_ensure_fedex,
    ):
        older_capture = CheckoutCapture.objects.create(
            applicant_email="paj@distributionfp.com",
            applicant_email_normalized="paj@distributionfp.com",
            applicant_first_name="P-A",
            applicant_last_name="Jolicoeur",
            applicant_phone="4506024524",
            applicant_address="3 rue miramont",
            captured_at=timezone.now() - timedelta(minutes=10),
            form_fields={
                "shipping_name": "P-A Jolicoeur",
                "shipping_phone": "4506024524",
                "shipping_email": "paj@distributionfp.com",
                "shipping_address_line1": "100 Old Road",
                "shipping_city": "Longueuil",
                "shipping_state": "QC",
                "shipping_postal_code": "J4R2J8",
                "shipping_country": "CA",
            },
            summary={"Total Price": "$334.39"},
            pricing={"cashTotal": 334.39, "tireQuantity": 4},
            checkout={"tireQuantity": 4},
        )
        newer_capture = CheckoutCapture.objects.create(
            applicant_email="paj@distributionfp.com",
            applicant_email_normalized="paj@distributionfp.com",
            applicant_first_name="P-A",
            applicant_last_name="Jolicoeur",
            applicant_phone="4506024524",
            applicant_address="3 rue miramont",
            captured_at=timezone.now() - timedelta(minutes=1),
            form_fields={
                "shipping_name": "P-A Jolicoeur",
                "shipping_phone": "4506024524",
                "shipping_email": "paj@distributionfp.com",
                "shipping_address_line1": "200 New Road",
                "shipping_city": "Longueuil",
                "shipping_state": "QC",
                "shipping_postal_code": "J4R2J8",
                "shipping_country": "CA",
            },
            summary={"Total Price": "$334.39"},
            pricing={"cashTotal": 334.39, "tireQuantity": 4},
            checkout={"tireQuantity": 4},
        )

        charge = self._base_charge(include_address=False)
        charge["id"] = "ch_test_46552"
        charge["amount"] = 33439
        charge["amount_captured"] = 33439
        charge["billing_details"]["email"] = ""
        charge["billing_details"]["phone"] = ""
        charge["billing_details"]["name"] = "P-A Jolicoeur"
        charge["description"] = "Tireconnect: Order #46552 - Simply Tires"
        mock_expand_charge.return_value = charge
        mock_ensure_fedex.return_value = None

        event_payload = {
            "id": "evt_charge_004e",
            "type": "charge.succeeded",
            "livemode": False,
            "data": {"object": charge},
        }
        body = json.dumps(event_payload).encode("utf-8")
        response = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            **self._signed_headers(body),
        )

        self.assertEqual(response.status_code, 200)
        order = Order.objects.filter(stripe_session_id="ch_test_46552").first()
        self.assertIsNotNone(order)
        assert order is not None
        self.assertEqual(order.shipping_address_line1, "200 New Road")
        self.assertEqual(order.shipping_name, "P-A Jolicoeur")
        self.assertEqual(order.customer_phone, "4506024524")
        self.assertEqual(older_capture.matched_order_id, None)
        newer_capture.refresh_from_db()
        self.assertEqual(newer_capture.matched_order_id, order.id)
        mock_ensure_fedex.assert_called_once()

    @patch("finance.views.EmailMessage.send")
    @patch("finance.views._ensure_fedex_shipment")
    @patch("finance.views._stripe_expand_charge")
    def test_charge_succeeded_creates_customer_account_and_links_order(self, mock_expand_charge, mock_ensure_fedex, mock_send):
        charge = self._base_charge(include_address=True)
        charge["billing_details"]["email"] = "newbuyer@example.com"
        charge["billing_details"]["phone"] = "5145557878"
        charge["billing_details"]["name"] = "New Buyer"
        mock_expand_charge.return_value = charge
        mock_ensure_fedex.return_value = None
        mock_send.return_value = 1

        event_payload = {
            "id": "evt_charge_005",
            "type": "charge.succeeded",
            "livemode": False,
            "data": {"object": charge},
        }
        body = json.dumps(event_payload).encode("utf-8")
        response = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            **self._signed_headers(body),
        )

        self.assertEqual(response.status_code, 200)
        created_user = User.objects.filter(username="newbuyer@example.com").first()
        self.assertIsNotNone(created_user)
        assert created_user is not None
        profile = CustomerProfile.objects.filter(user=created_user).first()
        self.assertIsNotNone(profile)
        assert profile is not None
        self.assertEqual(profile.phone, "5145557878")

        order = Order.objects.filter(stripe_session_id="ch_test_123").first()
        self.assertIsNotNone(order)
        assert order is not None
        self.assertEqual(order.user_id, created_user.id)


class FinanceContactCheckTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="existing@example.com",
            email="existing@example.com",
            password="password123",
            first_name="Existing",
            last_name="User",
        )
        CustomerProfile.objects.create(user=self.user, phone="5145550000")
        self.token = Token.objects.create(user=self.user)

    def test_contact_check_blocks_existing_contact_for_guest(self):
        response = self.client.post(
            "/api/v1/finance/contact-check/",
            data={"email": "existing@example.com", "phone": "5145550000"},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload.get("emailExists"))
        self.assertTrue(payload.get("phoneExists"))
        self.assertFalse(payload.get("canProceed"))

    def test_contact_check_allows_existing_contact_for_authenticated_owner(self):
        response = self.client.post(
            "/api/v1/finance/contact-check/",
            data={"email": "existing@example.com", "phone": "5145550000"},
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Token {self.token.key}",
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertFalse(payload.get("emailExists"))
        self.assertFalse(payload.get("phoneExists"))
        self.assertTrue(payload.get("canProceed"))

    def test_contact_check_blocks_second_financing_for_existing_client(self):
        FinanceApplication.objects.create(
            applicant_email="existing@example.com",
            applicant_email_normalized="existing@example.com",
            applicant_phone="5145550000",
            status=FinanceApplication.STATUS_APPROVED,
            user=self.user,
        )

        response = self.client.post(
            "/api/v1/finance/contact-check/",
            data={"email": "existing@example.com", "phone": "5145550000"},
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Token {self.token.key}",
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload.get("hasExistingFinance"))
        self.assertFalse(payload.get("canProceed"))

    def test_profile_submit_links_guest_application_to_authenticated_owner(self):
        application = FinanceApplication.objects.create(
            applicant_email="existing@example.com",
            applicant_email_normalized="existing@example.com",
            applicant_phone="5145550000",
            status=FinanceApplication.STATUS_CAPTURED,
        )

        response = self.client.post(
            f"/api/v1/finance/applications/{application.id}/profile/?t={application.public_token}",
            data={
                "firstName": "Existing",
                "lastName": "User",
                "email": "existing@example.com",
                "phone": "5145550000",
                "address": "123 Main",
                "jobTitle": "Driver",
                "employer": "Simply Tires",
                "jobPhone": "5145551111",
                "jobDurationMonths": 24,
                "reference1Name": "Ref One",
                "reference1Relation": "Friend",
                "reference1Phone": "5145552222",
                "reference2Name": "Ref Two",
                "reference2Relation": "Family",
                "reference2Phone": "5145553333",
                "preferredFrequency": "weekly",
                "preferredStartDate": "2026-05-20",
                "referenceConsent": True,
                "password": "",
                "confirmPassword": "",
            },
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Token {self.token.key}",
        )

        self.assertEqual(response.status_code, 200)
        application.refresh_from_db()
        self.assertEqual(application.user_id, self.user.id)

    def test_profile_submit_persists_shipping_fields_for_shipment_fallback(self):
        application = FinanceApplication.objects.create(
            applicant_email="existing@example.com",
            applicant_email_normalized="existing@example.com",
            applicant_phone="5145550000",
            status=FinanceApplication.STATUS_CAPTURED,
            form_fields={"field_1": "keep"},
        )

        response = self.client.post(
            f"/api/v1/finance/applications/{application.id}/profile/?t={application.public_token}",
            data={
                "firstName": "Existing",
                "lastName": "User",
                "email": "existing@example.com",
                "phone": "5145550000",
                "address": "",
                "shippingAddressLine1": "123 Main St",
                "shippingAddressLine2": "Unit 4",
                "shippingCity": "Montreal",
                "shippingState": "QC",
                "shippingPostalCode": "H1A1A1",
                "shippingCountry": "Canada",
                "jobTitle": "Driver",
                "employer": "Simply Tires",
                "jobPhone": "5145551111",
                "jobDurationMonths": 24,
                "reference1Name": "Ref One",
                "reference1Relation": "Friend",
                "reference1Phone": "5145552222",
                "reference2Name": "Ref Two",
                "reference2Relation": "Family",
                "reference2Phone": "5145553333",
                "preferredFrequency": "weekly",
                "preferredStartDate": "2026-05-20",
                "referenceConsent": True,
                "password": "",
                "confirmPassword": "",
            },
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Token {self.token.key}",
        )

        self.assertEqual(response.status_code, 200)
        application.refresh_from_db()
        self.assertEqual(application.form_fields.get("shipping_address_line1"), "123 Main St")
        self.assertEqual(application.form_fields.get("shipping_address_line2"), "Unit 4")
        self.assertEqual(application.form_fields.get("shipping_city"), "Montreal")
        self.assertEqual(application.form_fields.get("shipping_state"), "QC")
        self.assertEqual(application.form_fields.get("shipping_postal_code"), "H1A1A1")
        self.assertEqual(application.form_fields.get("shipping_country"), "CA")
        self.assertEqual(
            application.applicant_address,
            "123 Main St, Unit 4, Montreal, QC H1A1A1, CA",
        )


class FinanceApprovalShipmentTriggerTests(TestCase):
    def setUp(self):
        os.environ["LENDSTACK_LOAN_BYPASS"] = "true"
        self.staff_user = User.objects.create_user(
            username="staff@example.com",
            email="staff@example.com",
            password="password123",
            is_staff=True,
        )
        self.staff_token = Token.objects.create(user=self.staff_user)
        self.customer_user = User.objects.create_user(
            username="finance.customer@example.com",
            email="finance.customer@example.com",
            password="password123",
            first_name="Finance",
            last_name="Customer",
        )
        CustomerProfile.objects.create(user=self.customer_user, phone="5145714835")

    def tearDown(self):
        os.environ.pop("LENDSTACK_LOAN_BYPASS", None)

    def _finance_application(self) -> FinanceApplication:
        return FinanceApplication.objects.create(
            user=self.customer_user,
            status=FinanceApplication.STATUS_CONTRACT_SIGNED,
            applicant_email="finance.customer@example.com",
            applicant_email_normalized="finance.customer@example.com",
            applicant_first_name="Finance",
            applicant_last_name="Customer",
            applicant_phone="5145714835",
            form_fields={
                "shipping_name": "Finance Customer",
                "shipping_phone": "5145714835",
                "shipping_email": "finance.customer@example.com",
                "shipping_address_line1": "20 Rue Rene-Philippe #4",
                "shipping_city": "Lemoyne",
                "shipping_state": "QC",
                "shipping_postal_code": "J4R2J8",
                "shipping_country": "CA",
            },
            summary={
                "Sub-total": "$3356.16",
                "Shipping fees": "$244.04",
                "Taxes": "$167.81",
                "Payment Due": "$3,768.01",
                "Total Price": "$3,768.01",
                "tireQuantity": "4",
            },
            product={
                "product": "Scorpion Winter 2",
                "size": "285/40R22 110V XL",
                "tireQuantity": "4",
            },
            pricing={
                "cashTotal": 3768.01,
                "tireQuantity": 4,
                "financedTotal": 5900.42,
            },
        )

    @patch("finance.views._ensure_fedex_shipment")
    def test_staff_approval_creates_finance_order_and_requests_shipment(self, mock_ensure_fedex):
        mock_ensure_fedex.return_value = None
        application = self._finance_application()

        response = self.client.patch(
            f"/api/v1/staff/loans/{application.id}/decision/",
            data=json.dumps({"status": FinanceApplication.STATUS_APPROVED, "staffNotes": "Approved"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Token {self.staff_token.key}",
        )

        self.assertEqual(response.status_code, 200)
        application.refresh_from_db()
        self.assertEqual(application.status, FinanceApplication.STATUS_APPROVED)

        order = Order.objects.filter(stripe_session_id=f"finance_app_{application.id}").first()
        self.assertIsNotNone(order)
        assert order is not None
        self.assertEqual(order.user_id, self.customer_user.id)
        self.assertEqual(order.order_type, Order.ORDER_TYPE_FINANCE)
        self.assertEqual(order.source, Order.SOURCE_FINANCE_APPROVAL)
        self.assertEqual(order.finance_application_id, application.id)
        self.assertEqual(order.status, Order.STATUS_SHIPMENT_PENDING)
        self.assertEqual(order.customer_email, "finance.customer@example.com")
        self.assertEqual(order.shipping_postal_code, "J4R2J8")
        self.assertEqual(
            (order.checkout_payload or {}).get("_capture_context", {}).get("application_id"),
            str(application.id),
        )
        mock_ensure_fedex.assert_called_once()

    @patch("finance.views._ensure_fedex_shipment")
    def test_staff_decision_without_approval_does_not_trigger_finance_shipment(self, mock_ensure_fedex):
        mock_ensure_fedex.return_value = None
        application = self._finance_application()

        response = self.client.patch(
            f"/api/v1/staff/loans/{application.id}/decision/",
            data=json.dumps({"status": FinanceApplication.STATUS_UNDER_REVIEW, "staffNotes": "Pending docs"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Token {self.staff_token.key}",
        )

        self.assertEqual(response.status_code, 200)
        application.refresh_from_db()
        self.assertEqual(application.status, FinanceApplication.STATUS_UNDER_REVIEW)
        self.assertFalse(Order.objects.filter(stripe_session_id=f"finance_app_{application.id}").exists())
        mock_ensure_fedex.assert_not_called()


class AccountSetupTests(TestCase):
    def test_login_requires_password_setup_for_unusable_account(self):
        user = User.objects.create(username="newbuyer@example.com", email="newbuyer@example.com")
        user.set_unusable_password()
        user.save(update_fields=["password"])
        CustomerProfile.objects.create(user=user, phone="5145551010")

        response = self.client.post(
            "/api/v1/auth/login/",
            data={"email": "newbuyer@example.com", "password": "whatever123"},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 409)
        payload = response.json()
        self.assertEqual(payload.get("code"), "password_setup_required")

    def test_account_setup_sets_password_and_returns_token(self):
        user = User.objects.create(username="newbuyer@example.com", email="newbuyer@example.com")
        user.set_unusable_password()
        user.save(update_fields=["password"])
        CustomerProfile.objects.create(user=user, phone="5145551010")

        setup_response = self.client.post(
            "/api/v1/auth/account-setup/",
            data={
                "email": "newbuyer@example.com",
                "phone": "5145551010",
                "password": "StrongPass123!",
                "confirmPassword": "StrongPass123!",
            },
            content_type="application/json",
        )
        self.assertEqual(setup_response.status_code, 200)
        setup_payload = setup_response.json()
        self.assertTrue(setup_payload.get("ok"))
        self.assertTrue(setup_payload.get("token"))

        login_response = self.client.post(
            "/api/v1/auth/login/",
            data={"email": "newbuyer@example.com", "password": "StrongPass123!"},
            content_type="application/json",
        )
        self.assertEqual(login_response.status_code, 200)


class FinanceCaptureAndFedExTests(TestCase):
    def setUp(self):
        self.original_env = {
            "FEDEX_ACCOUNT_NUMBER": os.environ.get("FEDEX_ACCOUNT_NUMBER"),
            "FEDEX_CLIENT_ID": os.environ.get("FEDEX_CLIENT_ID"),
            "FEDEX_CLIENT_SECRET": os.environ.get("FEDEX_CLIENT_SECRET"),
            "FEDEX_SHIP_CLIENT_ID": os.environ.get("FEDEX_SHIP_CLIENT_ID"),
            "FEDEX_SHIP_CLIENT_SECRET": os.environ.get("FEDEX_SHIP_CLIENT_SECRET"),
            "FEDEX_TRACK_CLIENT_ID": os.environ.get("FEDEX_TRACK_CLIENT_ID"),
            "FEDEX_TRACK_CLIENT_SECRET": os.environ.get("FEDEX_TRACK_CLIENT_SECRET"),
            "FEDEX_OAUTH_GRANT_TYPE": os.environ.get("FEDEX_OAUTH_GRANT_TYPE"),
            "FEDEX_SHIP_OAUTH_GRANT_TYPE": os.environ.get("FEDEX_SHIP_OAUTH_GRANT_TYPE"),
            "FEDEX_TRACK_OAUTH_GRANT_TYPE": os.environ.get("FEDEX_TRACK_OAUTH_GRANT_TYPE"),
            "FEDEX_CHILD_KEY": os.environ.get("FEDEX_CHILD_KEY"),
            "FEDEX_CHILD_ID": os.environ.get("FEDEX_CHILD_ID"),
            "FEDEX_CHILD_SECRET": os.environ.get("FEDEX_CHILD_SECRET"),
            "FEDEX_SHIP_CHILD_KEY": os.environ.get("FEDEX_SHIP_CHILD_KEY"),
            "FEDEX_SHIP_CHILD_ID": os.environ.get("FEDEX_SHIP_CHILD_ID"),
            "FEDEX_SHIP_CHILD_SECRET": os.environ.get("FEDEX_SHIP_CHILD_SECRET"),
            "FEDEX_TRACK_CHILD_KEY": os.environ.get("FEDEX_TRACK_CHILD_KEY"),
            "FEDEX_TRACK_CHILD_ID": os.environ.get("FEDEX_TRACK_CHILD_ID"),
            "FEDEX_TRACK_CHILD_SECRET": os.environ.get("FEDEX_TRACK_CHILD_SECRET"),
        }
        os.environ["FEDEX_ACCOUNT_NUMBER"] = "123456789"

    def tearDown(self):
        for key, value in self.original_env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value

    def _base_order(
        self,
        session_id: str,
        quantity: int = 1,
        line_items_payload: dict | None = None,
        checkout_payload: dict | None = None,
    ) -> Order:
        payload = line_items_payload if line_items_payload is not None else {
            "data": [
                {"description": "Tire", "quantity": quantity},
            ]
        }
        return Order.objects.create(
            stripe_session_id=session_id,
            line_items_payload=payload,
            checkout_payload=checkout_payload or {},
            total_amount_cents=40000,
            currency="cad",
            customer_email="customer@example.com",
            customer_phone="5145551212",
            shipping_name="Test Customer",
            shipping_phone="5145551212",
            shipping_address_line1="123 Main St",
            shipping_city="Montreal",
            shipping_state="QC",
            shipping_postal_code="H1A1A1",
            shipping_country="CA",
        )

    def test_capture_accepts_generic_field_keys_and_checkout_quantity(self):
        response = self.client.post(
            "/api/v1/finance/captures/?intent=finance",
            data={
                "path": "/checkout",
                "financeRedirectPath": "/finance/apply",
                "formFields": {
                    "field_1": "Mohamed",
                    "field_2": "Ghanem",
                    "field_3": "mohamed.ghanem.1@outlook.com",
                    "field_4": "5145714834",
                },
                "summary": {},
                "product": {},
                "pricing": {"cashTotal": 130.66},
                "checkout": {
                    "fullUrl": "https://example.com/checkout",
                    "tireQuantity": 2,
                    "inference": {
                        "qtyFromSelect": 2,
                        "qtyFromFields": 0,
                        "qtyFromAmount": 2,
                        "qtyFromRecycling": 2,
                        "qtyFromText": 0,
                    },
                },
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 201)
        payload = response.json()
        application = FinanceApplication.objects.get(id=payload["id"])
        self.assertEqual(application.applicant_email, "mohamed.ghanem.1@outlook.com")
        self.assertEqual(application.applicant_phone, "5145714834")
        self.assertEqual(application.product.get("tireQuantity"), "2")
        self.assertEqual(application.pricing.get("tireQuantity"), 2)

    def test_capture_ignores_invalid_email_field_value(self):
        response = self.client.post(
            "/api/v1/finance/captures/?intent=finance",
            data={
                "capturedAt": "2026-05-12T12:00:00Z",
                "path": "/checkout",
                "financeRedirectPath": "/finance/apply",
                "formFields": {
                    "email": "phone",
                    "phone": "5145714834",
                    "field_3": "mohamed.ghanem.1@outlook.com",
                },
                "summary": {},
                "product": {},
                "pricing": {"cashTotal": 130.66},
                "checkout": {"tireQuantity": 1},
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 201)
        payload = response.json()
        application = FinanceApplication.objects.get(id=payload["id"])
        self.assertEqual(application.applicant_email, "mohamed.ghanem.1@outlook.com")
        self.assertEqual(application.applicant_phone, "5145714834")

    def test_order_capture_creates_checkout_capture_without_finance_application(self):
        response = self.client.post(
            "/api/v1/orders/captures/",
            data={
                "capturedAt": "2026-05-12T12:00:00Z",
                "path": "/checkout",
                "formFields": {
                    "first name": "Mohamed",
                    "last name": "Ghanem",
                    "email": "mohamed.ghanem.1@outlook.com",
                    "phone": "5145714834",
                    "shipping_address_line1": "20 Rue Rene-Philippe #4",
                    "shipping_city": "Lemoyne",
                    "shipping_state": "QC",
                    "shipping_postal_code": "J4R2J8",
                    "shipping_country": "CA",
                },
                "summary": {"Payment Due": "$83.60"},
                "product": {"tire_set": "Ex-Comfort 175/70R14"},
                "pricing": {"cashTotal": 83.60, "tireQuantity": 1},
                "checkout": {"tireQuantity": 1},
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(FinanceApplication.objects.count(), 0)
        self.assertEqual(CheckoutCapture.objects.count(), 1)

    def test_finance_capture_checkout_intent_routes_to_checkout_capture(self):
        response = self.client.post(
            "/api/v1/finance/captures/?intent=checkout",
            data={
                "capturedAt": "2026-05-12T12:00:00Z",
                "path": "/checkout",
                "formFields": {
                    "first name": "Mohamed",
                    "last name": "Ghanem",
                    "email": "mohamed.ghanem.1@outlook.com",
                    "phone": "5145714834",
                },
                "summary": {"Payment Due": "$83.60"},
                "product": {"tire_set": "Ex-Comfort 175/70R14"},
                "pricing": {"cashTotal": 83.60, "tireQuantity": 1},
                "checkout": {"tireQuantity": 1},
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(FinanceApplication.objects.count(), 0)
        self.assertEqual(CheckoutCapture.objects.count(), 1)

    def test_capture_with_finance_intent_blocks_second_financing_for_same_client(self):
        FinanceApplication.objects.create(
            applicant_email="mohamed.ghanem.1@outlook.com",
            applicant_email_normalized="mohamed.ghanem.1@outlook.com",
            applicant_phone="5145714834",
            status=FinanceApplication.STATUS_CAPTURED,
        )

        response = self.client.post(
            "/api/v1/finance/captures/?intent=finance",
            data={
                "path": "/checkout",
                "financeRedirectPath": "/finance/apply",
                "formFields": {
                    "first name": "Mohamed",
                    "last name": "Ghanem",
                    "email": "mohamed.ghanem.1@outlook.com",
                    "phone": "5145714834",
                    "shipping_address_line1": "20 Rue Rene-Philippe #4",
                    "shipping_city": "Lemoyne",
                    "shipping_state": "QC",
                    "shipping_postal_code": "J4R2J8",
                    "shipping_country": "CA",
                },
                "summary": {"Payment Due": "$83.60"},
                "product": {"tire_set": "Ex-Comfort 175/70R14"},
                "pricing": {"cashTotal": 83.60, "tireQuantity": 1},
                "checkout": {"tireQuantity": 1},
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 409)
        payload = response.json()
        self.assertEqual(payload.get("code"), "finance_exists")
        self.assertTrue(payload.get("hasExistingFinance"))

    @patch("finance.views._ensure_fedex_shipment")
    def test_capture_reconciles_matching_order_and_populates_shipping(self, mock_ensure_fedex):
        mock_ensure_fedex.return_value = None
        captured_at = timezone.now().isoformat()
        order = Order.objects.create(
            stripe_session_id="ch_capture_reconcile",
            widget_order_id="38815",
            status=Order.STATUS_SHIPMENT_PENDING,
            total_amount_cents=8360,
            currency="cad",
            customer_name="",
            customer_phone="",
            customer_email="",
        )

        response = self.client.post(
            "/api/v1/orders/captures/",
            data={
                "capturedAt": captured_at,
                "path": "/checkout",
                "financeRedirectPath": "/finance/apply",
                "formFields": {
                    "widget_order_id": "38815",
                    "shipping_name": "Tina Cheung",
                    "shipping_phone": "5145714834",
                    "shipping_email": "tina@example.com",
                    "shipping_address_line1": "1000 Sherbrooke St W",
                    "shipping_city": "Montreal",
                    "shipping_state": "QC",
                    "shipping_postal_code": "H3A3G4",
                    "shipping_country": "CA",
                },
                "summary": {"orderReference": "38815"},
                "product": {},
                "pricing": {"cashTotal": 83.60},
                "checkout": {"tireQuantity": 1},
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(FinanceApplication.objects.count(), 0)
        self.assertEqual(CheckoutCapture.objects.count(), 1)
        order.refresh_from_db()
        self.assertEqual(order.shipping_name, "Tina Cheung")
        self.assertEqual(order.shipping_phone, "5145714834")
        self.assertEqual(order.shipping_address_line1, "1000 Sherbrooke St W")
        self.assertEqual(order.shipping_city, "Montreal")
        self.assertEqual(order.shipping_state, "QC")
        self.assertEqual(order.shipping_postal_code, "H3A3G4")
        self.assertEqual(order.shipping_country, "CA")
        self.assertEqual(order.customer_email, "tina@example.com")
        mock_ensure_fedex.assert_called_once()

    @patch("finance.views._ensure_fedex_shipment")
    def test_capture_reconciles_by_amount_and_time_when_reference_is_invalid(self, mock_ensure_fedex):
        mock_ensure_fedex.return_value = None
        captured_at = timezone.now().isoformat()
        order = Order.objects.create(
            stripe_session_id="ch_capture_reconcile_amount",
            widget_order_id="38821",
            status=Order.STATUS_SHIPMENT_PENDING,
            total_amount_cents=8360,
            currency="cad",
            customer_name="Tina Cheung",
            customer_phone="",
            customer_email="",
        )

        response = self.client.post(
            "/api/v1/orders/captures/",
            data={
                "capturedAt": captured_at,
                "path": "/checkout",
                "financeRedirectPath": "/finance/apply",
                "formFields": {
                    "widget_order_id": "First",
                    "shipping_name": "Mohamed Ghanem",
                    "shipping_phone": "5145714834",
                    "shipping_email": "mohamed.ghanem.1@outlook.com",
                    "shipping_address_line1": "20 Rue René-Philippe #4",
                    "shipping_city": "Lemoyne",
                    "shipping_state": "QC",
                    "shipping_postal_code": "J4R2J8",
                    "shipping_country": "CA",
                },
                "summary": {"orderReference": "First", "Payment Due": "$83.60"},
                "product": {"tire_set": "Ex-Comfort 175/70R14"},
                "pricing": {"cashTotal": 83.60, "tireQuantity": 1},
                "checkout": {"tireQuantity": 1},
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(FinanceApplication.objects.count(), 0)
        self.assertEqual(CheckoutCapture.objects.count(), 1)
        order.refresh_from_db()
        self.assertEqual(order.widget_order_id, "38821")
        self.assertEqual(order.shipping_phone, "5145714834")
        self.assertEqual(order.shipping_address_line1, "20 Rue René-Philippe #4")
        self.assertEqual(order.shipping_city, "Lemoyne")
        self.assertEqual(order.shipping_state, "QC")
        self.assertEqual(order.shipping_postal_code, "J4R2J8")
        self.assertEqual(order.shipping_country, "CA")
        self.assertEqual(order.customer_email, "mohamed.ghanem.1@outlook.com")
        mock_ensure_fedex.assert_called_once()

    def test_fedex_payload_creates_one_package_per_tire(self):
        order = self._base_order("cs_test_payload", quantity=4)
        payload = _fedex_shipment_payload(order)
        requested = payload.get("requestedShipment", {})

        self.assertEqual(requested.get("totalPackageCount"), 4)
        package_items = requested.get("requestedPackageLineItems", [])
        self.assertEqual(len(package_items), 4)
        self.assertEqual(package_items[0].get("sequenceNumber"), 1)
        self.assertEqual(package_items[-1].get("sequenceNumber"), 4)

    def test_fedex_payload_uses_metadata_package_count_when_line_items_missing(self):
        order = self._base_order(
            "cs_test_metadata_pkg_count",
            line_items_payload={},
            checkout_payload={
                "metadata": {
                    "package_count": "4",
                    "mps": "true",
                }
            },
        )
        payload = _fedex_shipment_payload(order)
        requested = payload.get("requestedShipment", {})

        self.assertEqual(requested.get("totalPackageCount"), 4)
        package_items = requested.get("requestedPackageLineItems", [])
        self.assertEqual(len(package_items), 4)
        refs = [((item.get("customerReferences") or [{}])[0]).get("value") for item in package_items]
        self.assertTrue(any(str(ref).endswith("-1of4") for ref in refs))
        self.assertTrue(any(str(ref).endswith("-4of4") for ref in refs))

    @patch("finance.views._send_order_preparation_email")
    @patch("finance.views._sync_shipment_tracking")
    @patch("finance.views._fedex_post_json")
    def test_ensure_shipment_saves_master_and_piece_tracking_numbers(self, mock_fedex_post, mock_sync, mock_send):
        order = self._base_order("cs_test_tracking", quantity=4)
        order.status = Order.STATUS_SHIPMENT_PENDING
        order.save(update_fields=["status"])

        mock_sync.return_value = None
        mock_send.return_value = True
        mock_fedex_post.return_value = (
            200,
            {
                "transactionId": "txn_123",
                "output": {
                    "transactionShipments": [
                        {
                            "masterTrackingNumber": "794894589430",
                            "pieceCount": 4,
                            "pieceResponses": [
                                {"trackingNumber": "794894589430"},
                                {"trackingNumber": "794894589431"},
                                {"trackingNumber": "794894589432"},
                                {"trackingNumber": "794894589433"},
                            ],
                        }
                    ]
                },
            },
        )

        shipment = _ensure_fedex_shipment(order)
        self.assertIsNotNone(shipment)
        assert shipment is not None
        shipment.refresh_from_db()

        self.assertEqual(shipment.tracking_number, "794894589430")
        self.assertEqual(
            shipment.tracking_numbers,
            ["794894589430", "794894589431", "794894589432", "794894589433"],
        )
        self.assertEqual(shipment.package_count, 4)

        order.refresh_from_db()
        self.assertEqual(order.status, Order.STATUS_SHIPMENT_CREATED)
        self.assertTrue((order.checkout_payload or {}).get("_simplytires_email_flags", {}).get("tracking_notified"))

    @patch("finance.views.urllib.request.urlopen")
    def test_fedex_token_supports_child_credentials_oauth_modes(self, mock_urlopen):
        os.environ["FEDEX_CLIENT_ID"] = "project_test_key"
        os.environ["FEDEX_CLIENT_SECRET"] = "project_test_secret"
        os.environ["FEDEX_OAUTH_GRANT_TYPE"] = "csp_credentials"
        os.environ["FEDEX_CHILD_KEY"] = "child_test_key"
        os.environ["FEDEX_CHILD_SECRET"] = "child_test_secret"
        from finance import views as finance_views
        finance_views._FEDEX_TOKEN_CACHE["token"] = ""
        finance_views._FEDEX_TOKEN_CACHE["expires_at"] = 0.0
        finance_views._FEDEX_TOKEN_CACHE["scope"] = ""

        class _MockResponse:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc_val, exc_tb):
                return False

            def read(self):
                return json.dumps(
                    {
                        "access_token": "token_abc",
                        "expires_in": 3600,
                        "scope": "CXS",
                    }
                ).encode("utf-8")

        mock_urlopen.return_value = _MockResponse()

        token = _fedex_token()
        self.assertEqual(token, "token_abc")

        request_obj = mock_urlopen.call_args.args[0]
        body = request_obj.data.decode("utf-8")
        self.assertIn("grant_type=csp_credentials", body)
        self.assertIn("child_key=child_test_key", body)
        self.assertIn("child_id=child_test_key", body)
        self.assertIn("child_secret=child_test_secret", body)

    @patch("finance.views.urllib.request.urlopen")
    def test_fedex_track_token_prefers_track_credentials(self, mock_urlopen):
        os.environ["FEDEX_CLIENT_ID"] = "ship_project_key"
        os.environ["FEDEX_CLIENT_SECRET"] = "ship_project_secret"
        os.environ["FEDEX_TRACK_CLIENT_ID"] = "track_project_key"
        os.environ["FEDEX_TRACK_CLIENT_SECRET"] = "track_project_secret"

        from finance import views as finance_views
        finance_views._FEDEX_TOKEN_CACHE["token"] = ""
        finance_views._FEDEX_TOKEN_CACHE["expires_at"] = 0.0
        finance_views._FEDEX_TOKEN_CACHE["scope"] = ""
        finance_views._FEDEX_TOKEN_CACHE["track_token"] = ""
        finance_views._FEDEX_TOKEN_CACHE["track_expires_at"] = 0.0
        finance_views._FEDEX_TOKEN_CACHE["track_scope"] = ""

        class _MockResponse:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc_val, exc_tb):
                return False

            def read(self):
                return json.dumps(
                    {
                        "access_token": "track_token_abc",
                        "expires_in": 3600,
                        "scope": "CXS-TP",
                    }
                ).encode("utf-8")

        mock_urlopen.return_value = _MockResponse()

        token = _fedex_token(context="track")
        self.assertEqual(token, "track_token_abc")

        request_obj = mock_urlopen.call_args.args[0]
        body = request_obj.data.decode("utf-8")
        self.assertIn("client_id=track_project_key", body)
        self.assertIn("client_secret=track_project_secret", body)
        self.assertNotIn("client_id=ship_project_key", body)

    def test_fedex_scope_hint_for_track_oriented_scope(self):
        from finance import views as finance_views

        finance_views._FEDEX_TOKEN_CACHE["scope"] = "CXS-TP"
        hint = _fedex_scope_hint()
        self.assertIn("tracking-oriented", hint)

    @patch("finance.views._fedex_post_json")
    def test_sync_tracking_maps_virtual_response_status(self, mock_fedex_post):
        order = self._base_order("cs_test_tracking_sync_virtual", quantity=1)
        order.status = Order.STATUS_SHIPMENT_CREATED
        order.save(update_fields=["status"])
        shipment = Shipment.objects.create(
            order=order,
            carrier="fedex",
            status=Shipment.STATUS_LABEL_CREATED,
            tracking_number="794819392296",
            tracking_numbers=["794819392296"],
            package_count=1,
        )

        mock_fedex_post.return_value = (
            200,
            {
                "output": {
                    "completeTrackResults": [
                        {
                            "trackResults": [
                                {
                                    "scanEvents": [
                                        {
                                            "derivedStatus": "In transit",
                                            "eventDescription": "Ready for recipient pickup",
                                            "derivedStatusCode": "IT",
                                        }
                                    ]
                                }
                            ]
                        }
                    ]
                }
            },
        )

        _sync_shipment_tracking(shipment)

        shipment.refresh_from_db()
        order.refresh_from_db()
        self.assertEqual(shipment.status, Shipment.STATUS_IN_TRANSIT)
        self.assertEqual(order.status, Order.STATUS_IN_TRANSIT)


class FedexTestOrderCommandTests(TestCase):
    @patch("finance.management.commands.create_fedex_test_order._process_paid_order_for_shipment")
    def test_create_fedex_test_order_command_creates_orders_and_calls_shipping_flow(self, mock_process):
        call_command(
            "create_fedex_test_order",
            "--email=lu.test@example.com",
            "--count=2",
            "--qty=3",
            "--service-type=FEDEX_GROUND",
        )

        self.assertEqual(Order.objects.count(), 2)
        self.assertEqual(mock_process.call_count, 2)

        user = User.objects.filter(username="lu.test@example.com").first()
        self.assertIsNotNone(user)
        profile = CustomerProfile.objects.filter(user=user).first()
        self.assertIsNotNone(profile)

        first_order = Order.objects.order_by("created_at").first()
        self.assertIsNotNone(first_order)
        assert first_order is not None
        self.assertEqual(first_order.customer_email, "lu.test@example.com")
        self.assertEqual(first_order.shipping_country, "CA")
        self.assertEqual(first_order.status, Order.STATUS_PENDING)
        self.assertEqual(first_order.line_items_payload.get("data", [{}])[0].get("quantity"), 3)
        self.assertTrue(str(first_order.stripe_session_id).startswith("ch_test_fedex_"))

    @patch("finance.management.commands.create_fedex_test_order._process_paid_order_for_shipment")
    def test_create_fedex_test_order_command_dry_run_skips_shipping_call(self, mock_process):
        call_command(
            "create_fedex_test_order",
            "--email=dry.run@example.com",
            "--dry-run",
        )

        self.assertEqual(Order.objects.count(), 1)
        mock_process.assert_not_called()


class ShippingEstimateApiTests(TestCase):
    def setUp(self):
        self._original_fedex_account = os.environ.get("FEDEX_ACCOUNT_NUMBER")
        self._original_shipper_postal = os.environ.get("FEDEX_SHIPPER_POSTAL_CODE")
        self._original_shipping_provider = os.environ.get("SHIPPING_PROVIDER")
        self._original_rate_destination = {
            key: os.environ.get(key)
            for key in (
                "FREIGHTCOM_RATE_DESTINATION_ADDRESS1",
                "FREIGHTCOM_RATE_DESTINATION_ADDRESS2",
                "FREIGHTCOM_RATE_DESTINATION_COUNTRY",
                "FREIGHTCOM_RATE_DESTINATION_STATE",
                "FREIGHTCOM_RATE_DESTINATION_POSTAL_CODE",
                "FREIGHTCOM_RATE_DESTINATION_CITY",
            )
        }
        os.environ["FEDEX_ACCOUNT_NUMBER"] = "130125136"
        os.environ["FEDEX_SHIPPER_POSTAL_CODE"] = "H1A1A1"
        os.environ["SHIPPING_PROVIDER"] = "fedex"
        from finance import views as finance_views

        finance_views._SHIPPING_ESTIMATE_CACHE.clear()
        finance_views._FREIGHTCOM_PAYMENT_METHOD_CACHE["value"] = ""
        finance_views._FREIGHTCOM_PAYMENT_METHOD_CACHE["expires_at"] = 0.0

    def tearDown(self):
        if self._original_fedex_account is None:
            os.environ.pop("FEDEX_ACCOUNT_NUMBER", None)
        else:
            os.environ["FEDEX_ACCOUNT_NUMBER"] = self._original_fedex_account

        if self._original_shipper_postal is None:
            os.environ.pop("FEDEX_SHIPPER_POSTAL_CODE", None)
        else:
            os.environ["FEDEX_SHIPPER_POSTAL_CODE"] = self._original_shipper_postal
        if self._original_shipping_provider is None:
            os.environ.pop("SHIPPING_PROVIDER", None)
        else:
            os.environ["SHIPPING_PROVIDER"] = self._original_shipping_provider
        for key, value in self._original_rate_destination.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        from finance import views as finance_views

        finance_views._SHIPPING_ESTIMATE_CACHE.clear()
        finance_views._FREIGHTCOM_PAYMENT_METHOD_CACHE["value"] = ""
        finance_views._FREIGHTCOM_PAYMENT_METHOD_CACHE["expires_at"] = 0.0

    @patch("finance.views._fedex_post_json")
    def test_shipping_estimate_returns_fee_and_totals(self, mock_fedex_post):
        mock_fedex_post.return_value = (
            200,
            {
                "output": {
                    "rateReplyDetails": [
                        {
                            "serviceType": "FEDEX_GROUND",
                            "deliveryDate": "2026-05-22",
                            "ratedShipmentDetails": [
                                {
                                    "totalNetCharge": {
                                        "amount": 31.45,
                                        "currency": "CAD",
                                    }
                                }
                            ],
                        }
                    ]
                }
            },
        )

        response = self.client.post(
            "/api/v1/shipping/estimate/",
            data={
                "tireQuantity": 4,
                "tireSize": "LT275/70R18",
                "tireDescription": "All Terrain Load Range E",
                "subTotal": 560.00,
                "taxTotal": 89.84,
                "shippingCountry": "CA",
                "shippingState": "QC",
                "shippingPostalCode": "J4R2J8",
                "shippingCity": "Longueuil",
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload.get("ok"))
        self.assertEqual(payload.get("source"), "fedex_rate_api")
        self.assertEqual(payload.get("serviceType"), "FEDEX_GROUND")
        self.assertAlmostEqual(float(payload.get("shippingFee", 0.0)), 31.45, places=2)
        self.assertAlmostEqual(float(payload.get("cashTotal", 0.0)), 681.29, places=2)
        self.assertAlmostEqual(float(payload.get("financedTotal", 0.0)), 1116.00, places=2)

        self.assertTrue(mock_fedex_post.called)
        request_payload = mock_fedex_post.call_args.args[1]
        self.assertIsInstance(request_payload, dict)
        package_item = (
            request_payload.get("requestedShipment", {})
            .get("requestedPackageLineItems", [{}])[0]
        )
        self.assertGreater(package_item.get("weight", {}).get("value", 0), 11)
        self.assertGreaterEqual(package_item.get("dimensions", {}).get("length", 0), 65)

    @patch("finance.views._freightcom_get_json")
    @patch("finance.views._freightcom_post_json")
    @patch("finance.views._active_shipping_provider")
    def test_freightcom_estimate_uses_destination_fallback_when_shipping_is_missing(
        self,
        mock_provider,
        mock_post_json,
        mock_get_json,
    ):
        mock_provider.return_value = "freightcom"
        mock_post_json.return_value = (200, {"request_id": "rate-123"})
        mock_get_json.return_value = (
            200,
            {
                "status": {"done": True},
                "rates": [{"total": {"value": 24500, "currency": "CAD"}, "service_id": "svc-1"}],
            },
        )

        with patch.dict(
            os.environ,
            {
                "FREIGHTCOM_RATE_DESTINATION_ADDRESS1": "100 Rue du Store",
                "FREIGHTCOM_RATE_DESTINATION_ADDRESS2": "Suite 200",
                "FREIGHTCOM_RATE_DESTINATION_COUNTRY": "CA",
                "FREIGHTCOM_RATE_DESTINATION_STATE": "QC",
                "FREIGHTCOM_RATE_DESTINATION_POSTAL_CODE": "J4R2J8",
                "FREIGHTCOM_RATE_DESTINATION_CITY": "Longueuil",
            },
            clear=False,
        ):
            response = self.client.post(
                "/api/v1/shipping/estimate/",
                data={
                    "tireQuantity": 4,
                    "subTotal": 1000.00,
                    "taxTotal": 50.0,
                },
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload.get("ok"))
        self.assertEqual(payload.get("provider"), "freightcom")
        request_payload = mock_post_json.call_args.args[1]
        destination = request_payload.get("details", {}).get("destination", {}).get("address", {})
        self.assertEqual(destination.get("address_line_1"), "100 Rue du Store")
        self.assertEqual(destination.get("city"), "Longueuil")
        self.assertEqual(destination.get("region"), "QC")
        self.assertEqual(destination.get("postal_code"), "J4R2J8")
        self.assertEqual(destination.get("country"), "CA")

    @patch("finance.views._fedex_post_json")
    def test_shipping_estimate_reuses_cached_quote_for_same_request(self, mock_fedex_post):
        mock_fedex_post.return_value = (
            200,
            {
                "output": {
                    "rateReplyDetails": [
                        {
                            "serviceType": "FEDEX_GROUND",
                            "deliveryDate": "2026-05-22",
                            "ratedShipmentDetails": [
                                {
                                    "totalNetCharge": {
                                        "amount": 31.45,
                                        "currency": "CAD",
                                    }
                                }
                            ],
                        }
                    ]
                }
            },
        )

        payload = {
            "tireQuantity": 4,
            "tireSize": "LT275/70R18",
            "tireDescription": "All Terrain Load Range E",
            "subTotal": 560.00,
            "taxTotal": 89.84,
            "shippingCountry": "CA",
            "shippingState": "QC",
            "shippingPostalCode": "J4R2J8",
            "shippingCity": "Longueuil",
        }

        first = self.client.post("/api/v1/shipping/estimate/", data=payload, content_type="application/json")
        second = self.client.post("/api/v1/shipping/estimate/", data=payload, content_type="application/json")

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(mock_fedex_post.call_count, 1)
        self.assertEqual(first.json().get("shippingFee"), second.json().get("shippingFee"))

    def test_shipping_estimate_rate_payload_changes_with_tire_size(self):
        with patch("finance.views._fedex_post_json") as mock_fedex_post:
            mock_fedex_post.return_value = (
                200,
                {
                    "output": {
                        "rateReplyDetails": [
                            {
                                "serviceType": "FEDEX_GROUND",
                                "ratedShipmentDetails": [
                                    {"totalNetCharge": {"amount": 30.0, "currency": "CAD"}}
                                ],
                            }
                        ]
                    }
                },
            )

            self.client.post(
                "/api/v1/shipping/estimate/",
                data={
                    "tireQuantity": 1,
                    "tireSize": "205/55R16",
                    "tireDescription": "Passenger all season",
                    "subTotal": 100.00,
                    "taxTotal": 0.0,
                    "shippingCountry": "CA",
                    "shippingState": "QC",
                    "shippingPostalCode": "J4R2J8",
                    "shippingCity": "Longueuil",
                },
                content_type="application/json",
            )
            small_payload = mock_fedex_post.call_args.args[1]
            small_item = (
                small_payload.get("requestedShipment", {})
                .get("requestedPackageLineItems", [{}])[0]
            )

            self.client.post(
                "/api/v1/shipping/estimate/",
                data={
                    "tireQuantity": 1,
                    "tireSize": "LT275/70R18",
                    "tireDescription": "All Terrain Load Range E",
                    "subTotal": 100.00,
                    "taxTotal": 0.0,
                    "shippingCountry": "CA",
                    "shippingState": "QC",
                    "shippingPostalCode": "J4R2J8",
                    "shippingCity": "Longueuil",
                },
                content_type="application/json",
            )
            large_payload = mock_fedex_post.call_args.args[1]
            large_item = (
                large_payload.get("requestedShipment", {})
                .get("requestedPackageLineItems", [{}])[0]
            )

            self.assertGreater(
                large_item.get("weight", {}).get("value", 0),
                small_item.get("weight", {}).get("value", 0),
            )
            self.assertGreater(
                large_item.get("dimensions", {}).get("length", 0),
                small_item.get("dimensions", {}).get("length", 0),
            )

    @patch("finance.views._fedex_post_json")
    def test_shipping_estimate_falls_back_when_fedex_service_unavailable(self, mock_fedex_post):
        mock_fedex_post.return_value = (
            503,
            {
                "errors": [
                    {
                        "code": "SERVICE.UNAVAILABLE.ERROR",
                        "message": "The service is currently unavailable and we are working to resolve the issue.",
                    }
                ]
            },
        )

        response = self.client.post(
            "/api/v1/shipping/estimate/",
            data={
                "tireQuantity": 4,
                "subTotal": 560.00,
                "taxTotal": 89.84,
                "shippingCountry": "CA",
                "shippingState": "QC",
                "shippingPostalCode": "J4R2J8",
                "shippingCity": "Longueuil",
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload.get("ok"))
        self.assertEqual(payload.get("provider"), "fedex")
        self.assertEqual(payload.get("source"), "fedex_heuristic_fallback")
        self.assertGreater(float(payload.get("shippingFee", 0.0)), 0.0)

    @patch("finance.views._fedex_post_json")
    def test_shipping_estimate_returns_error_when_fedex_rate_unavailable(self, mock_fedex_post):
        mock_fedex_post.return_value = (
            403,
            {
                "errors": [
                    {
                        "code": "FORBIDDEN.ERROR",
                        "message": "We could not authorize your credentials. Please check your permissions and try again.",
                    }
                ]
            },
        )

        response = self.client.post(
            "/api/v1/shipping/estimate/",
            data={
                "tireQuantity": 1,
                "subTotal": 100.00,
                "taxTotal": 0.0,
                "shippingCountry": "US",
                "shippingState": "CA",
                "shippingPostalCode": "90210",
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 502)
        payload = response.json()
        self.assertFalse(payload.get("ok"))
        self.assertEqual(payload.get("code"), "fedex_rate_unavailable")


class DashboardOrderOverviewTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="buyer@example.com",
            email="buyer@example.com",
            password="password123",
        )
        self.token = Token.objects.create(user=self.user)

    def test_dashboard_excludes_finance_orders_from_cash_list(self):
        application = FinanceApplication.objects.create(
            user=self.user,
            status=FinanceApplication.STATUS_APPROVED,
            applicant_email="buyer@example.com",
            pricing={"financedTotal": 1200.0},
        )
        finance_order = Order.objects.create(
            user=self.user,
            stripe_session_id=f"finance_app_{application.id}",
            order_type=Order.ORDER_TYPE_FINANCE,
            source=Order.SOURCE_FINANCE_APPROVAL,
            finance_application=application,
            status=Order.STATUS_PAID,
        )

        cash_order = Order.objects.create(
            user=self.user,
            stripe_session_id="cs_cash_123",
            order_type=Order.ORDER_TYPE_CASH,
            status=Order.STATUS_PAID,
            widget_order_id="ORDER-123",
        )

        response = self.client.get(
            "/api/v1/dashboard/loan-overview/",
            HTTP_AUTHORIZATION=f"Token {self.token.key}",
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload.get("orderCount"), 1)
        self.assertEqual(payload["orders"][0]["stripe_session_id"], cash_order.stripe_session_id)
        self.assertEqual(payload.get("loanCount"), 1)
        self.assertEqual(payload["loans"][0]["clientStatus"], "approved")
        self.assertEqual(payload["loans"][0]["orderType"], "finance")

    @patch("finance.views._refresh_tracking_if_needed")
    def test_dashboard_overview_does_not_refresh_tracking_inline(self, mock_refresh):
        order = Order.objects.create(
            user=self.user,
            stripe_session_id="cs_dash_001",
            order_type=Order.ORDER_TYPE_CASH,
            status=Order.STATUS_SHIPMENT_CREATED,
            customer_email=self.user.email,
            customer_email_normalized=self.user.email,
            customer_name="Dashboard User",
            shipping_name="Dashboard User",
            shipping_phone="5145550000",
            shipping_address_line1="123 Main St",
            shipping_city="Montreal",
            shipping_state="QC",
            shipping_postal_code="H1A1A1",
            shipping_country="CA",
            widget_order_id="ORDER-DASH",
        )
        Shipment.objects.create(
            order=order,
            carrier="freightcom",
            status=Shipment.STATUS_IN_TRANSIT,
            tracking_number="1234567890",
            tracking_numbers=["1234567890"],
            package_count=1,
        )

        response = self.client.get(
            "/api/v1/dashboard/loan-overview/",
            HTTP_AUTHORIZATION=f"Token {self.token.key}",
        )

        self.assertEqual(response.status_code, 200)
        mock_refresh.assert_not_called()


class LendstackLoanFlowTests(TestCase):
    def setUp(self):
        self.staff_user = User.objects.create_user(
            username="staff2@example.com",
            email="staff2@example.com",
            password="password123",
            is_staff=True,
        )
        self.staff_token = Token.objects.create(user=self.staff_user)
        self.application = FinanceApplication.objects.create(
            status=FinanceApplication.STATUS_CONTRACT_SIGNED,
            applicant_email="loan@example.com",
            flinks_login_id="flinks-login-123",
            approved_payment_frequency=FinanceApplication.PAYMENT_BIWEEKLY,
            approved_installments=8,
            pricing={"financedTotal": 2400.0},
        )

    @patch("finance.views._fund_lendstack_loan")
    @patch("finance.views._create_lendstack_loan")
    def test_staff_approval_does_not_ship_when_lendstack_loan_fails(self, mock_create, mock_fund):
        mock_create.return_value = False

        response = self.client.patch(
            f"/api/v1/staff/loans/{self.application.id}/decision/",
            data=json.dumps({"status": FinanceApplication.STATUS_APPROVED}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Token {self.staff_token.key}",
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertIn("lendstackError", payload)
        self.assertFalse(Order.objects.filter(finance_application=self.application).exists())
        mock_fund.assert_not_called()

    @patch("finance.views._trigger_shipping_for_approved_finance_application")
    @patch("finance.views._fund_lendstack_loan")
    @patch("finance.views._create_lendstack_loan")
    def test_staff_approval_ships_after_lendstack_loan_success(self, mock_create, mock_fund, mock_ship):
        mock_create.return_value = True

        def fund_side_effect(application):
            application.lendstack_loan_status = FinanceApplication.LENDSTACK_LOAN_FUNDED
            application.save(update_fields=["lendstack_loan_status", "updated_at"])
            return True

        mock_fund.side_effect = fund_side_effect

        response = self.client.patch(
            f"/api/v1/staff/loans/{self.application.id}/decision/",
            data=json.dumps({"status": FinanceApplication.STATUS_APPROVED}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Token {self.staff_token.key}",
        )

        self.assertEqual(response.status_code, 200)
        mock_create.assert_called_once()
        mock_fund.assert_called_once()
        mock_ship.assert_called_once()

    def test_lendstack_loan_callback_updates_payment_schedule(self):
        os.environ["LENDSTACK_INTEGRATION_TOKEN"] = "test-token"
        payload = {
            "external_application_id": str(self.application.id),
            "loan_id": "loan-123",
            "status": "active",
            "payment_schedule": [
                {"installmentNumber": 1, "dueDate": "2026-07-01", "amount": 300.0, "status": "paid"},
                {"installmentNumber": 2, "dueDate": "2026-07-15", "amount": 300.0, "status": "scheduled"},
            ],
        }

        response = self.client.post(
            "/api/v1/finance/lendstack/loan-callback/",
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_API_KEY="test-token",
        )

        self.assertEqual(response.status_code, 200)
        self.application.refresh_from_db()
        self.assertEqual(self.application.lendstack_loan_id, "loan-123")
        self.assertEqual(self.application.lendstack_loan_status, FinanceApplication.LENDSTACK_LOAN_ACTIVE)
        self.assertEqual(len(self.application.payment_schedule), 2)
        os.environ.pop("LENDSTACK_INTEGRATION_TOKEN", None)


class FreightcomShipmentFlowTests(TestCase):
    def setUp(self):
        os.environ["LENDSTACK_LOAN_BYPASS"] = "true"
        self.staff_user = User.objects.create_user(
            username="staff3@example.com",
            email="staff3@example.com",
            password="password123",
            is_staff=True,
        )
        self.staff_token = Token.objects.create(user=self.staff_user)

    def tearDown(self):
        os.environ.pop("LENDSTACK_LOAN_BYPASS", None)

    @patch("finance.views._ensure_freightcom_shipment")
    @patch("finance.views._active_shipping_provider")
    def test_finance_approval_uses_freightcom_shipment(self, mock_provider, mock_freightcom):
        mock_provider.return_value = "freightcom"
        mock_freightcom.return_value = None
        application = FinanceApplication.objects.create(
            status=FinanceApplication.STATUS_CONTRACT_SIGNED,
            applicant_email="freight@example.com",
            form_fields={
                "shipping_name": "Freight Customer",
                "shipping_phone": "5145559999",
                "shipping_address_line1": "10 Shipping Lane",
                "shipping_city": "Montreal",
                "shipping_state": "QC",
                "shipping_postal_code": "H2X1Y4",
                "shipping_country": "CA",
            },
            pricing={"financedTotal": 1500.0},
        )

        response = self.client.patch(
            f"/api/v1/staff/loans/{application.id}/decision/",
            data=json.dumps({"status": FinanceApplication.STATUS_APPROVED}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Token {self.staff_token.key}",
        )

        self.assertEqual(response.status_code, 200)
        mock_freightcom.assert_called_once()
        order = Order.objects.get(finance_application=application)
        self.assertEqual(order.order_type, Order.ORDER_TYPE_FINANCE)

    @patch("finance.views._ensure_freightcom_shipment")
    @patch("finance.views._active_shipping_provider")
    @patch("finance.views._stripe_expand_checkout_session")
    def test_cash_stripe_order_uses_freightcom_shipment(self, mock_expand_session, mock_provider, mock_freightcom):
        os.environ["STRIPE_WEBHOOK_SECRET"] = "whsec_test_secret"
        mock_provider.return_value = "freightcom"
        mock_freightcom.return_value = None
        session = {
            "id": "cs_freight_001",
            "payment_status": "paid",
            "currency": "cad",
            "amount_subtotal": 40000,
            "amount_total": 45000,
            "customer": "cus_123",
            "payment_intent": "pi_123",
            "created": int(time.time()),
            "shipping_cost": {"amount_total": 4000},
            "total_details": {"amount_tax": 1000},
            "customer_details": {
                "email": "cash@example.com",
                "name": "Cash Customer",
                "phone": "5145551000",
                "address": {
                    "line1": "123 Main St",
                    "city": "Montreal",
                    "state": "QC",
                    "postal_code": "H1A1A1",
                    "country": "CA",
                },
            },
            "shipping_details": {
                "name": "Cash Customer",
                "phone": "5145551000",
                "address": {
                    "line1": "123 Main St",
                    "city": "Montreal",
                    "state": "QC",
                    "postal_code": "H1A1A1",
                    "country": "CA",
                },
            },
            "metadata": {"order_id": "ORDER-FREIGHT"},
        }
        mock_expand_session.return_value = (session, {"data": []})

        timestamp = str(int(time.time()))
        event_payload = {
            "id": "evt_freight_001",
            "type": "checkout.session.completed",
            "livemode": False,
            "data": {"object": {"id": session["id"], "payment_status": "paid"}},
        }
        body = json.dumps(event_payload).encode("utf-8")
        signed_payload = f"{timestamp}.{body.decode('utf-8')}".encode("utf-8")
        signature = hmac.new(b"whsec_test_secret", signed_payload, hashlib.sha256).hexdigest()

        response = self.client.post(
            "/api/v1/integrations/stripe/webhook/",
            data=body,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=f"t={timestamp},v1={signature}",
        )

        self.assertEqual(response.status_code, 200)
        order = Order.objects.get(stripe_session_id="cs_freight_001")
        self.assertEqual(order.order_type, Order.ORDER_TYPE_CASH)
        mock_freightcom.assert_called_once()
        os.environ.pop("STRIPE_WEBHOOK_SECRET", None)

    @patch("finance.views._freightcom_post_json")
    @patch("finance.views._freightcom_get_json")
    @patch("finance.views._active_shipping_provider")
    def test_shipping_estimate_uses_freightcom(self, mock_provider, mock_get_json, mock_post_json):
        mock_provider.return_value = "freightcom"
        mock_post_json.return_value = (200, {"request_id": "rate-123"})
        mock_get_json.return_value = (
            200,
            {
                "status": {"done": True},
                "rates": [{"total": {"value": 24500, "currency": "CAD"}, "service_id": "svc-1"}],
            },
        )

        response = self.client.post(
            "/api/v1/shipping/estimate/",
            data={
                "tireQuantity": 4,
                "subTotal": 1000.00,
                "taxTotal": 50.0,
                "shippingCountry": "CA",
                "shippingState": "QC",
                "shippingPostalCode": "H2X1Y4",
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload.get("ok"))
        self.assertEqual(payload.get("provider"), "freightcom")
        self.assertEqual(payload.get("shippingFee"), 245.0)
        self.assertGreater(float(payload.get("financedTotal", 0.0)), float(payload.get("cashTotal", 0.0)))

    @patch("finance.views._freightcom_get_json")
    def test_freightcom_payment_method_prefers_prepaid(self, mock_get_json):
        from finance import views as finance_views

        os.environ.pop("FREIGHTCOM_PAYMENT_METHOD_ID", None)
        finance_views._FREIGHTCOM_PAYMENT_METHOD_CACHE["value"] = ""
        finance_views._FREIGHTCOM_PAYMENT_METHOD_CACHE["expires_at"] = 0.0
        mock_get_json.return_value = (
            200,
            [
                {
                    "id": "C0jI3JYfPB2uqPy2M7P0x1mk4POo46o5",
                    "label": "",
                    "type": "credit-card",
                },
                {
                    "id": "uKJqFH7W8ZKQrgNNCMswDeS3BQlAqBYu",
                    "label": "Prepaid",
                    "type": "prepaid",
                },
            ],
        )

        payment_method_id = finance_views._freightcom_payment_method_id()

        self.assertEqual(payment_method_id, "uKJqFH7W8ZKQrgNNCMswDeS3BQlAqBYu")
        self.assertEqual(finance_views._FREIGHTCOM_PAYMENT_METHOD_CACHE["value"], "uKJqFH7W8ZKQrgNNCMswDeS3BQlAqBYu")
        self.assertEqual(mock_get_json.call_count, 1)
