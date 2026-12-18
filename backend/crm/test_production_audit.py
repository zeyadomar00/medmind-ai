"""
Production-audit tests (Prompt 01): coverage gaps found in the audit.

Run with the rest:  .venv\\Scripts\\python manage.py test crm

The campaign-scoping test was an @expectedFailure in Prompt 01 (SEC-03);
the gap is fixed in Prompt 02 and it now runs as a normal test.
"""
import json
from datetime import timedelta
from unittest import mock

from django.conf import settings
from django.test import override_settings
from django.utils import timezone

from . import models as m
from .services.seed import FIXTURE
from .tests import DOCTOR, MANAGER, OWNER, RECEPTION_MAADI, ApiTestCase


def _other_branch_id(branch_id: str) -> str:
    return m.Branch.objects.exclude(id=branch_id).order_by("id").first().id


class AuthenticationTests(ApiTestCase):
    def test_deactivated_staff_cannot_sign_in_or_keep_session(self):
        owner = self.client_for(OWNER)
        reception = self.client_for(RECEPTION_MAADI)  # session opened before deactivation
        staff = m.Staff.objects.get(email=RECEPTION_MAADI)
        self.assertEqual(owner.patch(f"/api/staff/{staff.id}/", {"active": False}, format="json").status_code, 200)
        # existing session is no longer accepted
        self.assertEqual(reception.get("/api/auth/me/").status_code, 401)
        # and a fresh login is refused with the generic message (no account enumeration)
        r = self.client.post("/api/auth/login/", {"email": RECEPTION_MAADI, "password": settings.DEMO_PASSWORD}, content_type="application/json")
        self.assertEqual(r.json()["code"], "invalid_credentials")

    def test_login_is_case_insensitive_and_unknown_email_is_generic(self):
        r = self.client.post("/api/auth/login/", {"email": MANAGER.upper(), "password": settings.DEMO_PASSWORD}, content_type="application/json")
        self.assertEqual(r.status_code, 200)
        r = self.client.post("/api/auth/login/", {"email": "nobody@example.com", "password": "x"}, content_type="application/json")
        self.assertEqual(r.json()["code"], "invalid_credentials")

    def test_logout_ends_session(self):
        c = self.client_for(MANAGER)
        c.post("/api/auth/logout/")
        self.assertEqual(c.get("/api/leads/").status_code, 401)


class BranchIsolationTests(ApiTestCase):
    """A receptionist is pinned to her branch for every record type, by id as well as in lists."""

    def setUp(self):
        super().setUp()
        self.me = m.Staff.objects.get(email=RECEPTION_MAADI)
        self.other = _other_branch_id(self.me.branch_id)
        self.c = self.client_for(RECEPTION_MAADI)

    def test_direct_access_to_other_branch_records_is_forbidden(self):
        lead = m.Lead.objects.filter(branch_id=self.other).first()
        patient = m.Patient.objects.filter(branch_id=self.other).first()
        appt = m.Appointment.objects.filter(branch_id=self.other).first()
        self.assertEqual(self.c.get(f"/api/leads/{lead.id}/").status_code, 403)
        self.assertEqual(self.c.get(f"/api/leads/{lead.id}/detail/").status_code, 403)
        self.assertEqual(self.c.get(f"/api/patients/{patient.id}/").status_code, 403)
        self.assertEqual(self.c.get(f"/api/patients/{patient.id}/detail/").status_code, 403)
        self.assertEqual(self.c.patch(f"/api/appointments/{appt.id}/", {"notes": "x"}, format="json").status_code, 403)
        conv = next(c for c in m.Conversation.objects.select_related("patient", "lead") if (c.patient or c.lead) and (c.patient or c.lead).branch_id == self.other)
        self.assertEqual(self.c.get(f"/api/conversations/{conv.id}/").status_code, 403)
        self.assertEqual(self.c.post(f"/api/conversations/{conv.id}/ai/summary/").status_code, 403)

    def test_cannot_create_records_in_other_branch(self):
        svc = m.Service.objects.first()
        r = self.c.post("/api/leads/", {"name": {"en": "X", "ar": "س"}, "phone": "01000000001", "gender": "male", "source": "website", "serviceId": svc.id, "branchId": self.other}, format="json")
        self.assertEqual(r.status_code, 403)
        r = self.c.post("/api/patients/", {"name": {"en": "X", "ar": "س"}, "phone": "01000000002", "gender": "male", "birthDate": "1990-01-01T00:00:00Z", "source": "website", "branchId": self.other}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_lists_and_search_never_leak_other_branches(self):
        ids = {p["id"] for p in self.c.get("/api/patients/?pageSize=500").json()["results"]}
        self.assertTrue(ids)
        self.assertFalse(m.Patient.objects.filter(id__in=ids).exclude(branch_id=self.me.branch_id).exists())
        # even asking for another branch explicitly returns own-branch data only
        leads = self.c.get(f"/api/leads/?pageSize=500&branchId={self.other}").json()["results"]
        self.assertTrue(all(l["branchId"] == self.me.branch_id for l in leads))
        # search by the name of a patient who lives in another branch
        outsider = m.Patient.objects.filter(branch_id=self.other).first()
        found = self.c.get("/api/search/", {"q": outsider.name_en.split(" ")[0]}).json()
        self.assertFalse(m.Patient.objects.filter(id__in=[p["id"] for p in found["patients"]]).exclude(branch_id=self.me.branch_id).exists())

    def test_bulk_actions_ignore_other_branch_ids(self):
        foreign = list(m.Lead.objects.filter(branch_id=self.other, status="open").values_list("id", flat=True)[:3])
        r = self.c.post("/api/leads/bulk-stage/", {"ids": foreign, "stage": "contacted"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json().get("updated", 0), 0)

    def test_campaign_recipients_are_branch_scoped(self):
        """SEC-03 (fixed in Prompt 02): recipient lists only show the user's own branch."""
        camp = m.Campaign.objects.exclude(recipient_ids=[]).first()
        rows = self.c.get(f"/api/campaigns/{camp.id}/recipients/?pageSize=500").json()["results"]
        self.assertFalse(m.Patient.objects.filter(id__in=[r["patientId"] for r in rows]).exclude(branch_id=self.me.branch_id).exists())


class RoleTests(ApiTestCase):
    def test_doctor_is_read_mostly(self):
        doc = self.client_for(DOCTOR)
        me = m.Staff.objects.get(email=DOCTOR)
        svc = m.Service.objects.first()
        p = m.Patient.objects.filter(branch_id=me.branch_id).first()
        self.assertEqual(doc.post("/api/patients/", {"name": {"en": "X", "ar": "س"}, "phone": "01000000003", "gender": "male", "birthDate": "1990-01-01T00:00:00Z", "source": "website", "branchId": me.branch_id}, format="json").status_code, 403)
        start = (timezone.localtime() + timedelta(days=3)).replace(hour=15, minute=0, second=0, microsecond=0)
        r = doc.post("/api/appointments/", {"patientId": p.id, "doctorId": me.id, "serviceId": svc.id, "branchId": me.branch_id, "startAt": start.isoformat()}, format="json")
        self.assertEqual(r.status_code, 403)
        self.assertEqual(doc.post("/api/automations/", {"name": "x"}, format="json").status_code, 403)
        self.assertEqual(doc.patch("/api/settings/", {"pipeline": {"staleDays": 3}}, format="json").status_code, 403)
        self.assertEqual(doc.get("/api/analytics/dataset/").status_code, 403)

    def test_front_desk_cannot_manage_team_or_setup(self):
        c = self.client_for(RECEPTION_MAADI)
        me = m.Staff.objects.get(email=RECEPTION_MAADI)
        self.assertEqual(c.patch(f"/api/staff/{me.id}/", {"role": "manager"}, format="json").status_code, 403)
        self.assertEqual(c.post("/api/services/", {"name": {"en": "X"}, "specialty": "general", "price": 1, "durationMin": 30}, format="json").status_code, 403)
        self.assertEqual(c.post("/api/demo/reset/").status_code, 403)


class PatientAndAppointmentTests(ApiTestCase):
    def test_patient_create_update_and_validation(self):
        c = self.client_for(RECEPTION_MAADI)
        me = m.Staff.objects.get(email=RECEPTION_MAADI)
        r = c.post("/api/patients/", {"name": {"en": "Nour Ibrahim", "ar": "نور إبراهيم"}, "phone": "01012340000", "gender": "female", "birthDate": "1994-05-10T00:00:00Z", "source": "walk_in", "branchId": me.branch_id}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        pid = r.json()["id"]
        r = c.patch(f"/api/patients/{pid}/", {"status": "vip", "tags": ["test-tag"]}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "vip")
        # missing required fields → 400 with field errors, nothing created
        before = m.Patient.objects.count()
        self.assertEqual(c.post("/api/patients/", {"phone": "01012340001"}, format="json").status_code, 400)
        self.assertEqual(m.Patient.objects.count(), before)

    def test_appointment_rejects_past_and_out_of_hours(self):
        c = self.client_for(RECEPTION_MAADI)
        me = m.Staff.objects.get(email=RECEPTION_MAADI)
        p = m.Patient.objects.filter(branch_id=me.branch_id).first()
        doc = m.Staff.objects.filter(role="doctor", branch_id=me.branch_id).first()
        svc = m.Service.objects.filter(specialty=doc.specialty).first()
        base = {"patientId": p.id, "doctorId": doc.id, "serviceId": svc.id, "branchId": me.branch_id}
        past = timezone.now() - timedelta(days=1)
        self.assertEqual(c.post("/api/appointments/", {**base, "startAt": past.isoformat()}, format="json").json()["code"], "past")
        late = (timezone.localtime() + timedelta(days=2)).replace(hour=23, minute=0, second=0, microsecond=0)
        self.assertEqual(c.post("/api/appointments/", {**base, "startAt": late.isoformat()}, format="json").json()["code"], "outside_hours")


class AiWorkflowTests(ApiTestCase):
    def test_ai_draft_is_never_sent_automatically(self):
        c = self.client_for(MANAGER)
        conv = m.Conversation.objects.filter(state__in=["waiting_staff", "ai_pending"]).first()
        before = conv.messages.count()
        r = c.post(f"/api/conversations/{conv.id}/ai/draft/", {"mode": "generate"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertTrue(r.json().get("text"))
        self.assertEqual(conv.messages.count(), before)  # drafting stores nothing — a person must send it

    def test_ai_summary_shape(self):
        c = self.client_for(MANAGER)
        conv = m.Conversation.objects.first()
        r = c.post(f"/api/conversations/{conv.id}/ai/summary/")
        self.assertEqual(r.status_code, 200)
        self.assertIsInstance(r.json(), dict)


class DemoDjangoConsistencyTests(ApiTestCase):
    """The Django demo database is loaded from the same fixture the browser demo generates."""

    def test_seeded_counts_match_fixture(self):
        data = json.loads(FIXTURE.read_text(encoding="utf-8"))
        pairs = {
            "branches": m.Branch, "staff": m.Staff, "services": m.Service, "leads": m.Lead, "patients": m.Patient,
            "appointments": m.Appointment, "conversations": m.Conversation, "messages": m.Message, "tasks": m.Task,
            "notes": m.Note, "documents": m.Document, "automations": m.Automation, "campaigns": m.Campaign,
        }
        for key, model in pairs.items():
            with self.subTest(key=key):
                self.assertEqual(model.objects.count(), len(data[key]))

    def test_api_shapes_use_fixture_ids(self):
        data = json.loads(FIXTURE.read_text(encoding="utf-8"))
        c = self.client_for(MANAGER)
        ref = c.get("/api/reference/").json()
        self.assertEqual({b["id"] for b in ref["branches"]}, {b["id"] for b in data["branches"]})
        self.assertEqual({s["id"] for s in ref["services"]}, {s["id"] for s in data["services"]})
        lead = c.get("/api/leads/?pageSize=1").json()["results"][0]
        for key in ("id", "name", "phone", "source", "stage", "branchId", "createdAt"):
            self.assertIn(key, lead)


class ErrorHandlingTests(ApiTestCase):
    @override_settings(DEBUG=False)
    def test_unexpected_error_returns_json_without_traceback(self):
        c = self.client_for(MANAGER)
        with mock.patch("crm.api.views_core.dash.compute", side_effect=RuntimeError("boom")), self.assertLogs("crm.api", level="ERROR"):
            r = c.get("/api/dashboard/")
        self.assertEqual(r.status_code, 500)
        self.assertEqual(r.json()["code"], "server_error")
        self.assertNotIn("boom", r.content.decode())
