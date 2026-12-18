"""
Prompt 04 — operations (health, alerts, client errors, preflight, bootstrap) and the
production QA journey: the 17 workflows of the launch checklist, end to end through the API,
on an empty database (no demo fixture), exactly as a new clinic would start.
"""
import hashlib
import hmac
import io
import json
import logging
import re
from datetime import timedelta
from unittest import mock

from django.core import mail
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from . import models as m
from . import ops
from .management.commands import preflight
from .test_prompt02 import at, future_workday, js_wd
from .tests import MANAGER, RECEPTION_MAADI, ApiTestCase

PASSWORD = "Pilot-Clinic-Pass-2027!"
SECRET = "qa-app-secret"
WA = {
    "whatsapp": {"access_token": "qa-token", "phone_number_id": "PNID", "business_account_id": "WABA", "app_secret": SECRET, "verify_token": "qa-verify"},
    "messenger": {"access_token": "", "page_id": "", "app_secret": "", "verify_token": ""},
    "instagram": {"access_token": "", "account_id": "", "app_secret": "", "verify_token": ""},
    "sms": {"account_sid": "", "auth_token": "", "from_number": ""},
    "email": {"enabled": False},
}


# ───────────────────────────── Operations ──────────────────────────────────
class HealthTests(ApiTestCase):
    def test_liveness_and_readiness_are_public_and_carry_no_details(self):
        r = APIClient().get("/api/v1/health/")
        self.assertEqual((r.status_code, r.json()["ok"]), (200, True))
        ready = APIClient().get("/api/v1/health/ready/")
        self.assertEqual(ready.status_code, 200)
        self.assertEqual(ready.json(), {"ok": True, "checks": {"database": True, "migrations": True, "cache": True}})
        self.assertTrue(r.headers.get("X-Request-ID"))

    def test_readiness_fails_when_database_is_down(self):
        with mock.patch("crm.ops.check_database", return_value={"ok": False, "error": "OperationalError"}):
            r = APIClient().get("/api/v1/health/ready/")
        self.assertEqual(r.status_code, 503)
        self.assertNotIn("OperationalError", r.content.decode())

    def test_system_status_is_for_managers(self):
        self.assertEqual(self.client_for(RECEPTION_MAADI).get("/api/v1/system/status/").status_code, 403)
        data = self.client_for(MANAGER).get("/api/v1/system/status/").json()
        self.assertTrue({"database", "migrations", "cache", "queues", "integrations", "worker", "backups"} <= set(data["checks"]))

    def test_client_error_report_drops_query_strings_and_is_rate_limited(self):
        api = APIClient()
        with self.assertLogs("crm.client", level="ERROR") as logs:
            r = api.post("/api/v1/client-errors/", json.dumps({"message": "x" * 1000, "url": "https://app/patients/pt_1?phone=0100&token=abc", "kind": "error"}), content_type="application/json")
        self.assertEqual(r.status_code, 202)
        line = logs.output[0]
        self.assertIn("page=/patients/pt_1", line)
        self.assertNotIn("token=abc", line)
        self.assertNotIn("0100", line)
        self.assertLess(len(line), 900)
        self.assertEqual(api.post("/api/v1/client-errors/", "not json", content_type="application/json").status_code, 400)
        logging.disable(logging.CRITICAL)
        try:
            codes = [api.post("/api/v1/client-errors/", "{}", content_type="application/json").status_code for _ in range(40)]
        finally:
            logging.disable(logging.NOTSET)
        self.assertIn(429, codes)

    @override_settings(ADMINS=[("Ops", "ops@clinic.example")])
    def test_alerts_once_per_failure_and_on_recovery(self):
        with mock.patch("crm.ops.check_backups", return_value={"ok": False, "state": "stale"}):
            self.assertIn("backups", ops.alert_if_needed())
            ops.alert_if_needed()  # still failing → no second e-mail
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("backups", mail.outbox[0].subject)
        ops.alert_if_needed()
        self.assertEqual(len(mail.outbox), 2)
        self.assertIn("Recovered", mail.outbox[1].subject)

    @override_settings(BACKUP_DIR="", CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache", "LOCATION": "x"}})
    def test_worker_and_backups_report_unknown_in_development(self):
        self.assertEqual(ops.check_worker()["state"], "unknown")
        self.assertEqual(ops.check_backups()["state"], "not_configured")

    def test_backup_freshness(self):
        import os
        import tempfile
        import time

        with tempfile.TemporaryDirectory() as d, override_settings(BACKUP_DIR=d, BACKUP_MAX_AGE_HOURS=26):
            self.assertEqual(ops.check_backups()["state"], "no_backups")
            f = os.path.join(d, "db-20270101-0200.dump")
            open(f, "wb").close()
            self.assertTrue(ops.check_backups()["ok"])
            old = time.time() - 30 * 3600
            os.utime(f, (old, old))
            self.assertEqual(ops.check_backups()["state"], "stale")

    def test_json_log_lines(self):
        rec = logging.LogRecord("crm.x", logging.ERROR, __file__, 1, "boom %s", ("now",), None)
        rec.path = "/api/leads/"
        out = json.loads(ops.JsonFormatter().format(rec))
        self.assertEqual((out["level"], out["msg"], out["path"]), ("ERROR", "boom now", "/api/leads/"))


class PreflightTests(TestCase):
    def test_development_settings_are_blocked(self):
        with self.assertRaises(CommandError):
            call_command("preflight", "--skip-services", stdout=io.StringIO())

    @override_settings(
        DEBUG=False, SECRET_KEY="k" * 64, ALLOW_DEMO_DATA=False, CUSTOMER="nile-dental", SIMULATE_CHANNELS=False, PUBLIC_HOSTS=["app.clinic.example"],
        CSRF_TRUSTED_ORIGINS=["https://app.clinic.example"], FRONTEND_URL="https://app.clinic.example",
        CACHES={"default": {"BACKEND": "django.core.cache.backends.db.DatabaseCache", "LOCATION": "medmind_cache"}},
    )
    def test_production_settings_only_miss_postgres_here(self):
        block, _ = preflight.problems()
        # Only the database engine depends on where the suite runs (SQLite locally, PostgreSQL in CI/containers)
        self.assertEqual([b for b in block if not b.startswith("DATABASE_URL")], [])


class BootstrapTests(TestCase):
    ARGS = ["--clinic-en", "Nile Dental", "--clinic-ar", "نايل", "--branch-en", "Maadi", "--branch-ar", "المعادي",
            "--owner-en", "Hany Said", "--owner-ar", "هاني سعيد", "--owner-email", "Owner@Nile.example"]

    def test_creates_owner_with_invite_and_refuses_to_run_twice(self):
        call_command("bootstrap_clinic", *self.ARGS, stdout=io.StringIO())
        owner = m.Staff.objects.get(role="owner")
        self.assertEqual(owner.email, "owner@nile.example")
        self.assertFalse(owner.user.has_usable_password())
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("/reset-password?uid=", mail.outbox[0].body)
        self.assertEqual(m.ClinicSettings.load().config["profile"]["name"]["en"], "Nile Dental")
        self.assertTrue(m.AuditLog.objects.filter(action="staff_created", object_id=owner.id).exists())
        with self.assertRaises(CommandError):
            call_command("bootstrap_clinic", *self.ARGS, stdout=io.StringIO())


# ─────────────────────── Production QA journey (17 workflows) ──────────────
def sign(body: bytes) -> str:
    return "sha256=" + hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()


@override_settings(INTEGRATIONS=WA, SIMULATE_CHANNELS=False, AI_PROVIDER="rules")
class ProductionJourneyTests(TestCase):
    """One continuous story on an empty database. Each step is numbered like the launch checklist."""

    def activate(self, email: str) -> APIClient:
        """Follow the invite link from the e-mail, set a password, sign in."""
        msg = next(x for x in reversed(mail.outbox) if email in x.to)
        uid, token = re.search(r"uid=([\w-]+)&token=([\w-]+)", msg.body).groups()
        anon = APIClient()
        r = anon.post("/api/auth/password/reset/confirm/", {"uid": uid, "token": token, "newPassword": PASSWORD}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        c = APIClient()
        r = c.post("/api/auth/login/", {"email": email, "password": PASSWORD}, format="json")
        self.assertEqual(r.status_code, 200, r.content)  # 4. employees log in
        return c

    def test_launch_checklist(self):
        # 1. Clinic owner creates a clinic
        call_command("bootstrap_clinic", "--clinic-en", "Nile Dental", "--clinic-ar", "نايل لطب الأسنان", "--branch-en", "Maadi", "--branch-ar", "المعادي",
                     "--owner-en", "Hany Said", "--owner-ar", "هاني سعيد", "--owner-email", "owner@nile.example", stdout=io.StringIO())
        owner = self.activate("owner@nile.example")
        maadi = m.Branch.objects.get().id

        # 2. Owner adds branches
        r = owner.post("/api/branches/", {"name": {"en": "Heliopolis", "ar": "مصر الجديدة"}, "phone": "0222222222"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        helio = r.json()["id"]
        svc = owner.post("/api/services/", {"name": {"en": "Dental Consultation", "ar": "كشف أسنان"}, "specialty": "dentistry", "durationMin": 30}, format="json").json()

        # 3. Owner creates employee accounts (and invites them)
        def hire(name, role, branch, email, **extra):
            s = owner.post("/api/staff/", {"name": {"en": name, "ar": name}, "role": role, "branchId": branch, "email": email, **extra}, format="json")
            self.assertEqual(s.status_code, 201, s.content)
            self.assertEqual(owner.post(f"/api/staff/{s.json()['id']}/invite/").status_code, 200)
            return s.json()

        hire("Mona Adel", "manager", maadi, "manager@nile.example")
        hire("Salma Tarek", "receptionist", maadi, "salma@nile.example")
        doctor = hire("Dr Ahmed Hassan", "doctor", maadi, "ahmed@nile.example", specialty="dentistry")
        hire("Youssef Nabil", "receptionist", helio, "youssef@nile.example")

        # 4. Employees log in (password set through their own invite link)
        manager = self.activate("manager@nile.example")
        desk = self.activate("salma@nile.example")
        doc = self.activate("ahmed@nile.example")
        other_desk = self.activate("youssef@nile.example")
        self.assertEqual(doc.get("/api/auth/me/").json()["role"] if "role" in doc.get("/api/auth/me/").json() else doc.get("/api/auth/me/").json()["staff"]["role"], "doctor")

        # 5. Receptionist creates a patient
        r = desk.post("/api/patients/", {"name": {"en": "Sara Ali", "ar": "سارة علي"}, "phone": "01012345678", "gender": "female",
                                          "birthDate": "1994-03-02T00:00:00Z", "source": "walk_in", "branchId": maadi}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        patient = r.json()

        # 6. Receptionist registers a lead
        r = desk.post("/api/leads/", {"name": {"en": "Omar Lead", "ar": "عمر"}, "phone": "01099998888", "gender": "male", "source": "facebook",
                                       "serviceId": svc["id"], "branchId": maadi, "assignedTo": None}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        lead = r.json()

        # 7. Lead moves through the pipeline
        for stage in ("contacted", "qualified", "booking_requested"):
            r = desk.post(f"/api/leads/{lead['id']}/stage/", {"stage": stage}, format="json")
            self.assertEqual((r.status_code, r.json()["stage"]), (200, stage), r.content)

        # 8. Doctor schedule is configured (managers only)
        day = future_workday(days_ahead=3)
        sched = [{"weekday": js_wd(day + timedelta(days=i)), "branchId": maadi, "start": "10:00", "end": "18:00"} for i in range(7)
                 if (day + timedelta(days=i)).weekday() != 4]
        self.assertEqual(desk.put(f"/api/doctors/{doctor['id']}/schedule/", {"days": sched}, format="json").status_code, 403)
        self.assertEqual(manager.put(f"/api/doctors/{doctor['id']}/schedule/", {"days": sched}, format="json").status_code, 200)

        # 9. Patient books an appointment  /  10. conflicting appointment is refused
        booking = {"patientId": patient["id"], "doctorId": doctor["id"], "serviceId": svc["id"], "branchId": maadi, "startAt": at(day, 11).isoformat()}
        first = desk.post("/api/appointments/", booking, format="json")
        self.assertEqual(first.status_code, 201, first.content)
        clash = desk.post("/api/appointments/", {**booking, "startAt": at(day, 11, 15).isoformat()}, format="json")
        self.assertEqual((clash.status_code, clash.json()["code"]), (409, "conflict"))

        # 11. Patient sends a WhatsApp message (signed webhook, number matches the patient)
        payload = {"object": "whatsapp_business_account", "entry": [{"id": "WABA", "changes": [{"field": "messages", "value": {
            "messaging_product": "whatsapp", "metadata": {"phone_number_id": "PNID"}, "contacts": [{"profile": {"name": "Sara"}, "wa_id": "201012345678"}],
            "messages": [{"from": "201012345678", "id": "wamid.qa1", "timestamp": str(int(timezone.now().timestamp())), "type": "text",
                          "text": {"body": "عايزة أحجز كشف أسنان تاني الأسبوع ده"}}]}}]}]}
        body = json.dumps(payload).encode()
        r = APIClient().post("/api/v1/webhooks/whatsapp/", body, content_type="application/json", HTTP_X_HUB_SIGNATURE_256=sign(body))
        self.assertEqual(r.status_code, 200)
        conv = m.Conversation.objects.get(external_contact="201012345678")
        self.assertEqual(conv.patient_id, patient["id"])

        # 12. AI receptionist responds appropriately (worker → draft with real free slots, nothing sent)
        call_command("run_worker", "--once", stdout=io.StringIO())
        sg = conv.suggestions.get(status="pending")
        self.assertEqual(sg.action["type"], "book")
        self.assertTrue(sg.action["slots"])
        self.assertNotIn(at(day, 11).isoformat(), [s["startAt"] for s in sg.action["slots"]])  # the booked slot isn't offered
        self.assertFalse(m.OutboundMessage.objects.exists())

        # 13. Employee reviews and approves → 14. appointment created, reply sent, then confirmed
        with mock.patch("crm.integrations.http.request", return_value={"messages": [{"id": "wamid.reply1"}]}) as send:
            r = desk.post(f"/api/ai-suggestions/{sg.id}/approve/", {"slotIndex": 0}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(send.call_count, 1)
        appt_id = r.json()["appointmentId"]
        r = desk.patch(f"/api/appointments/{appt_id}/", {"status": "confirmed"}, format="json")
        self.assertEqual((r.status_code, r.json()["status"]), (200, "confirmed"), r.content)
        self.assertEqual(m.Message.objects.get(external_id="wamid.reply1").status, "sent")

        # 15. Manager views analytics
        ds = manager.get("/api/analytics/dataset/", {"branchId": "all"})
        self.assertEqual(ds.status_code, 200)

        # 16. AI analyst answers a data-backed question
        ans = owner.post("/api/ai/analyst/ask/", {"question": "ليدز حسب المصدر", "period": "12m"}, format="json").json()
        self.assertEqual(ans["query"], "leads_by_source")
        self.assertEqual(sum(row["a"] for row in ans["ar"]["chart"]["rows"]), m.Lead.objects.count())
        self.assertIn("crm_lead", ans["en"]["references"][0]["detail"])
        # Past-only reports say "no data" rather than inventing numbers for an empty period
        empty = owner.post("/api/ai/analyst/ask/", {"question": "appointments by status", "period": "30d"}, format="json").json()
        self.assertEqual((empty["en"]["chart"], empty["en"]["facts"]), (None, []))

        # 17. Employee from another branch cannot access restricted records
        self.assertIn(other_desk.get(f"/api/patients/{patient['id']}/").status_code, (403, 404))
        self.assertIn(other_desk.get(f"/api/conversations/{conv.id}/").status_code, (403, 404))
        self.assertIn(other_desk.post(f"/api/ai-suggestions/{sg.id}/approve/", {}, format="json").status_code, (403, 404))
        self.assertEqual(other_desk.get("/api/patients/").json()["count"] if "count" in other_desk.get("/api/patients/").json() else len(other_desk.get("/api/patients/").json()["items"]), 0)
        self.assertEqual(desk.get("/api/v1/system/status/").status_code, 403)
