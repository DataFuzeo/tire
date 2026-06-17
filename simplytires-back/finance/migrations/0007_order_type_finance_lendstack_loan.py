import uuid

from django.db import migrations, models
import django.db.models.deletion


def backfill_order_types(apps, schema_editor):
    Order = apps.get_model("finance", "Order")
    FinanceApplication = apps.get_model("finance", "FinanceApplication")

    for order in Order.objects.all().iterator():
        update_fields = []
        session_id = str(order.stripe_session_id or "")

        if session_id.startswith("finance_app_"):
            if order.order_type != "finance":
                order.order_type = "finance"
                update_fields.append("order_type")
            if order.source != "finance_approval":
                order.source = "finance_approval"
                update_fields.append("source")

            application_id = session_id.removeprefix("finance_app_").strip()
            if not order.finance_application_id and application_id:
                try:
                    uuid.UUID(application_id)
                except ValueError:
                    application_id = ""

                if application_id:
                    application = FinanceApplication.objects.filter(id=application_id).first()
                    if application and not getattr(application, "fulfillment_order_id", None):
                        order.finance_application_id = application.id
                        update_fields.append("finance_application_id")

            checkout_payload = order.checkout_payload if isinstance(order.checkout_payload, dict) else {}
            context = checkout_payload.get("_capture_context") if isinstance(checkout_payload.get("_capture_context"), dict) else {}
            context_app_id = str(context.get("application_id") or "").strip()
            if not order.finance_application_id and context_app_id:
                application = FinanceApplication.objects.filter(id=context_app_id).first()
                if application:
                    order.finance_application_id = application.id
                    if "finance_application_id" not in update_fields:
                        update_fields.append("finance_application_id")
        else:
            if order.order_type != "cash":
                order.order_type = "cash"
                update_fields.append("order_type")

        if update_fields:
            order.save(update_fields=update_fields)


class Migration(migrations.Migration):

    dependencies = [
        ("finance", "0006_shippingprovidersettings_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="financeapplication",
            name="lendstack_loan_id",
            field=models.CharField(blank=True, db_index=True, max_length=255),
        ),
        migrations.AddField(
            model_name="financeapplication",
            name="lendstack_loan_status",
            field=models.CharField(
                blank=True,
                choices=[
                    ("pending", "Pending"),
                    ("created", "Created"),
                    ("funded", "Funded"),
                    ("active", "Active"),
                    ("failed", "Failed"),
                ],
                default="",
                max_length=32,
            ),
        ),
        migrations.AddField(
            model_name="financeapplication",
            name="lendstack_loan_request_payload",
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.AddField(
            model_name="financeapplication",
            name="lendstack_loan_status_payload",
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.AddField(
            model_name="financeapplication",
            name="payment_schedule",
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.AlterField(
            model_name="order",
            name="source",
            field=models.CharField(
                choices=[
                    ("stripe_webhook", "Stripe Webhook"),
                    ("finance_approval", "Finance Approval"),
                ],
                default="stripe_webhook",
                max_length=32,
            ),
        ),
        migrations.AddField(
            model_name="order",
            name="order_type",
            field=models.CharField(
                choices=[("cash", "Cash"), ("finance", "Finance")],
                db_index=True,
                default="cash",
                max_length=16,
            ),
        ),
        migrations.AddField(
            model_name="order",
            name="finance_application",
            field=models.OneToOneField(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="fulfillment_order",
                to="finance.financeapplication",
            ),
        ),
        migrations.RunPython(backfill_order_types, migrations.RunPython.noop),
    ]
