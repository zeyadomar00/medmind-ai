"""
Clinic operations only — drop all financial data.

- Removes Payment, Service.price, Appointment.price and ClinicSettings.marketing_spend
- Adds Appointment.rating (post-visit patient feedback, 1–5)
- Renames the "sales" role to "coordinator" (patient coordinator)
- Replaces the "price" lost reason with "availability" (no suitable slot)
- Retires the "payment" task category (existing tasks become follow-ups) and
  the "payment_recorded" activity (existing rows are deleted)
- Strips the receptionist "pricing" option from saved setups
"""
import django.core.validators
from django.db import migrations, models


def forwards(apps, schema_editor):
    Staff = apps.get_model("crm", "Staff")
    Lead = apps.get_model("crm", "Lead")
    Task = apps.get_model("crm", "Task")
    Activity = apps.get_model("crm", "Activity")
    ClinicSettings = apps.get_model("crm", "ClinicSettings")
    Staff.objects.filter(role="sales").update(role="coordinator")
    Lead.objects.filter(lost_reason="price").update(lost_reason="availability")
    Task.objects.filter(category="payment").update(category="follow_up")
    Activity.objects.filter(type="payment_recorded").delete()
    for cs in ClinicSettings.objects.exclude(receptionist=None):
        if isinstance(cs.receptionist, dict) and "pricing" in cs.receptionist:
            cs.receptionist = {k: v for k, v in cs.receptionist.items() if k != "pricing"}
            cs.save(update_fields=["receptionist"])


def backwards(apps, schema_editor):
    Staff = apps.get_model("crm", "Staff")
    Lead = apps.get_model("crm", "Lead")
    Staff.objects.filter(role="coordinator").update(role="sales")
    Lead.objects.filter(lost_reason="availability").update(lost_reason="price")


class Migration(migrations.Migration):

    dependencies = [
        ("crm", "0006_team_settings"),
    ]

    operations = [
        # Widen choices first so the data migration can write the new values
        migrations.AlterField(
            model_name="staff",
            name="role",
            field=models.CharField(choices=[("owner", "owner"), ("manager", "manager"), ("receptionist", "receptionist"), ("doctor", "doctor"), ("coordinator", "coordinator")], max_length=20),
        ),
        migrations.AlterField(
            model_name="lead",
            name="lost_reason",
            field=models.CharField(blank=True, choices=[("availability", "availability"), ("no_response", "no_response"), ("competitor", "competitor"), ("timing", "timing"), ("not_interested", "not_interested")], max_length=20),
        ),
        migrations.RunPython(forwards, backwards),
        migrations.AlterField(
            model_name="task",
            name="category",
            field=models.CharField(choices=[("call", "call"), ("follow_up", "follow_up"), ("confirm_appointment", "confirm_appointment"), ("reply_lead", "reply_lead"), ("post_visit", "post_visit")], max_length=24),
        ),
        migrations.AlterField(
            model_name="activity",
            name="type",
            field=models.CharField(
                choices=[(s, s) for s in [
                    "lead_created", "stage_changed", "conversation_started", "message_received", "appointment_booked",
                    "appointment_completed", "appointment_cancelled", "task_created", "task_completed", "feedback_received",
                    "note_added", "patient_created", "assigned",
                ]],
                max_length=24,
            ),
        ),
        migrations.DeleteModel(name="Payment"),
        migrations.RemoveField(model_name="service", name="price"),
        migrations.RemoveField(model_name="appointment", name="price"),
        migrations.RemoveField(model_name="clinicsettings", name="marketing_spend"),
        migrations.AddField(
            model_name="appointment",
            name="rating",
            field=models.PositiveSmallIntegerField(blank=True, null=True, validators=[django.core.validators.MinValueValidator(1), django.core.validators.MaxValueValidator(5)]),
        ),
    ]
