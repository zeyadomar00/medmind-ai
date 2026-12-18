"""
Prompt 02 tests: production auth, RBAC/IDOR, doctor scheduling, API contract,
data integrity, demo separation. Runs on SQLite and PostgreSQL; the real
concurrent double-booking test only runs on PostgreSQL (SQLite has no row locks).

    .venv\\Scripts\\python manage.py test crm
"""
import re
import threading
import time as _time
from datetime import timedelta
from unittest import mock, skipUnless

from django.conf import settings
from django.core import mail
from django.core.cache import cache
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import IntegrityError, connection, transaction
from django.test import TransactionTestCase, override_settings
from django.utils import timezone

from . import models as m
from .api.errors import ApiError
from .api.views_auth import LoginThrottle
from .services import scheduling
from .tests import DOCTOR, MANAGER, OWNER, RECEPTION_MAADI, ApiTestCase


def future_workday(days_ahead=40):
    """A local date far beyond the demo data that is not a Friday (evening clinic)."""
    d = (timezone.localtime() + timedelta(days=days_ahead)).date()
    while d.weekday() == 4:
        d += timedelta(days=1)
    return d


def at(d, hh, mm=0):
    return timezone.make_aware(timezone.datetime(d.year, d.month, d.day, hh, mm), timezone.get_current_timezone())


def js_wd(d):
    return (d.weekday() + 1) % 7


# ───────────────────────────── Authentication ──────────────────────────────


class AuthHardeningTests(ApiTestCase):
    def login(self, email, password):
        return self.client.post("/api/auth/login/", {"email": email, "password": password}, content_type="application/json")

    def test_lockout_after_repeated_failures_even_with_right_password(self):
        for _ in range(settings.LOGIN_LOCKOUT_ATTEMPTS):
            self.assertEqual(self.login(MANAGER, "wrong-password").json()["code"], "invalid_credentials")
        r = self.login(MANAGER, settings.DEMO_PASSWORD)
        self.assertEqual(r.status_code, 429)
        self.assertEqual(r.json()["code"], "too_many_attempts")
        self.assertTrue(m.AuditLog.objects.filter(action="login_locked", actor_email=MANAGER).exists())
        # lockout is per account: someone else can still sign in
        self.assertEqual(self.login(OWNER, settings.DEMO_PASSWORD).status_code, 200)

    def test_lockout_expires(self):
        for _ in range(settings.LOGIN_LOCKOUT_ATTEMPTS):
            self.login(MANAGER, "wrong-password")
        m.AuditLog.objects.filter(action="login_failed").update(at=timezone.now() - timedelta(minutes=settings.LOGIN_LOCKOUT_MINUTES + 1))
        self.assertEqual(self.login(MANAGER, settings.DEMO_PASSWORD).status_code, 200)

    def test_login_rate_limited_per_ip(self):
        with mock.patch.object(LoginThrottle, "THROTTLE_RATES", {"login": "3/min", "password_reset": "3/min"}):
            codes = [self.login("nobody@example.com", "x").status_code for _ in range(4)]
        self.assertEqual(codes[:3], [400, 400, 400])
        self.assertEqual(codes[3], 429)

    def test_password_change_keeps_this_session_and_ends_others(self):
        a = self.client_for(RECEPTION_MAADI)
        b = self.client_for(RECEPTION_MAADI)  # second device
        self.assertEqual(a.post("/api/auth/password/change/", {"currentPassword": "nope", "newPassword": "x"}, format="json").json()["code"], "invalid_credentials")
        self.assertEqual(a.post("/api/auth/password/change/", {"currentPassword": settings.DEMO_PASSWORD, "newPassword": "12345"}, format="json").json()["code"], "weak_password")
        r = a.post("/api/auth/password/change/", {"currentPassword": settings.DEMO_PASSWORD, "newPassword": "Clinic-Strong-Pass-91"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(a.get("/api/auth/me/").status_code, 200)
        self.assertEqual(b.get("/api/auth/me/").status_code, 401)
        self.assertEqual(self.login(RECEPTION_MAADI, "Clinic-Strong-Pass-91").status_code, 200)
        self.assertTrue(m.AuditLog.objects.filter(action="password_changed").exists())

    def test_password_reset_flow(self):
        # unknown address: same answer, no mail (no enumeration)
        self.assertEqual(self.client.post("/api/auth/password/reset/", {"email": "ghost@example.com"}, content_type="application/json").json(), {"ok": True})
        self.assertEqual(len(mail.outbox), 0)
        self.client.post("/api/auth/password/reset/", {"email": RECEPTION_MAADI}, content_type="application/json")
        self.assertEqual(len(mail.outbox), 1)
        link = re.search(r"uid=([^&\s]+)&token=([^\s]+)", mail.outbox[0].body)
        uid, token = link.group(1), link.group(2)
        self.assertEqual(self.client.post("/api/auth/password/reset/confirm/", {"uid": uid, "token": "bad-token", "newPassword": "Clinic-Strong-Pass-92"}, content_type="application/json").json()["code"], "invalid_token")
        r = self.client.post("/api/auth/password/reset/confirm/", {"uid": uid, "token": token, "newPassword": "Clinic-Strong-Pass-92"}, content_type="application/json")
        self.assertEqual(r.status_code, 200, r.content)
        # the link is single-use
        self.assertEqual(self.client.post("/api/auth/password/reset/confirm/", {"uid": uid, "token": token, "newPassword": "Another-Strong-Pass-93"}, content_type="application/json").json()["code"], "invalid_token")
        self.assertEqual(self.login(RECEPTION_MAADI, "Clinic-Strong-Pass-92").status_code, 200)

    def test_no_reset_mail_for_deactivated_staff(self):
        staff = m.Staff.objects.get(email=RECEPTION_MAADI)
        self.client_for(OWNER).patch(f"/api/staff/{staff.id}/", {"active": False}, format="json")
        self.client.post("/api/auth/password/reset/", {"email": RECEPTION_MAADI}, content_type="application/json")
        self.assertEqual(len(mail.outbox), 0)

    def test_invite_is_manager_only_and_sends_link(self):
        staff = m.Staff.objects.get(email=RECEPTION_MAADI)
        self.assertEqual(self.client_for(RECEPTION_MAADI).post(f"/api/staff/{staff.id}/invite/").status_code, 403)
        self.assertEqual(self.client_for(MANAGER).post(f"/api/staff/{staff.id}/invite/").status_code, 200)
        self.assertIn("reset-password?uid=", mail.outbox[-1].body)


# ───────────────────────────── Audit trail ─────────────────────────────────


class AuditTrailTests(ApiTestCase):
    def test_security_events_are_recorded(self):
        self.client.post("/api/auth/login/", {"email": MANAGER, "password": "bad"}, content_type="application/json")
        c = self.client_for(MANAGER)
        p = m.Patient.objects.first()
        c.get(f"/api/patients/{p.id}/detail/")
        actions = set(m.AuditLog.objects.values_list("action", flat=True))
        self.assertTrue({"login_failed", "login", "patient_viewed"} <= actions)
        viewed = m.AuditLog.objects.get(action="patient_viewed")
        self.assertEqual((viewed.object_id, viewed.branch_id, viewed.actor.email), (p.id, p.branch_id, MANAGER))
        self.assertIsNotNone(viewed.ip)

    def test_audit_log_endpoint_is_manager_only(self):
        self.client_for(MANAGER)  # creates a login entry
        self.assertEqual(self.client_for(RECEPTION_MAADI).get("/api/audit-log/").status_code, 403)
        r = self.client_for(OWNER).get("/api/audit-log/?action=login")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()["results"])
        self.assertTrue(all(row["action"] == "login" for row in r.json()["results"]))


# ───────────────────────────── RBAC / IDOR ─────────────────────────────────


class ObjectLevelAccessTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.me = m.Staff.objects.get(email=RECEPTION_MAADI)
        self.other = m.Branch.objects.exclude(id=self.me.branch_id).order_by("id").first().id
        self.c = self.client_for(RECEPTION_MAADI)

    def test_idor_matrix_foreign_ids_never_return_data(self):
        """Every by-id endpoint answers 403/404 for another branch's records."""
        lead = m.Lead.objects.filter(branch_id=self.other).first()
        pt = m.Patient.objects.filter(branch_id=self.other).first()
        appt = m.Appointment.objects.filter(branch_id=self.other).first()
        doc = m.Document.objects.filter(patient__branch_id=self.other).first()
        task = m.Task.objects.filter(patient__branch_id=self.other).first()
        doctor = m.Staff.objects.filter(role="doctor", branch_id=self.other).first()
        conv = next(c for c in m.Conversation.objects.select_related("patient", "lead") if (c.patient or c.lead).branch_id == self.other)
        calls = [
            ("get", f"/api/leads/{lead.id}/"), ("patch", f"/api/leads/{lead.id}/"), ("get", f"/api/leads/{lead.id}/detail/"), ("post", f"/api/leads/{lead.id}/stage/"),
            ("get", f"/api/patients/{pt.id}/"), ("patch", f"/api/patients/{pt.id}/"), ("get", f"/api/patients/{pt.id}/detail/"), ("post", f"/api/patients/{pt.id}/documents/"),
            ("patch", f"/api/appointments/{appt.id}/"), ("delete", f"/api/documents/{doc.id}/"), ("patch", f"/api/tasks/{task.id}/"),
            ("get", f"/api/conversations/{conv.id}/"), ("post", f"/api/conversations/{conv.id}/messages/"), ("post", f"/api/conversations/{conv.id}/assign/"),
            ("post", f"/api/conversations/{conv.id}/ai/draft/"), ("get", f"/api/doctors/{doctor.id}/schedule/"), ("get", f"/api/doctors/{doctor.id}/time-off/"),
            ("get", f"/api/doctors/{doctor.id}/availability/?date=2030-01-01"),
        ]
        for method, url in calls:
            with self.subTest(f"{method.upper()} {url}"):
                r = getattr(self.c, method)(url, {"x": 1}, format="json") if method != "get" else self.c.get(url)
                self.assertIn(r.status_code, (403, 404), r.content[:200])

    def test_doctor_has_no_campaign_access(self):
        doc = self.client_for(DOCTOR)
        self.assertEqual(doc.get("/api/campaigns/").status_code, 403)
        self.assertEqual(doc.post("/api/campaigns/audience-preview/", {"channel": "sms"}, format="json").status_code, 403)

    def test_front_desk_campaigns_are_confined_to_own_branch(self):
        for c in self.c.get("/api/campaigns/").json():
            self.assertIn(c["audience"]["branchId"], (self.me.branch_id, "all", None, ""))
        created = self.c.post("/api/campaigns/", {"name": "Branch only", "channel": "sms", "audience": {"branchId": self.other}}, format="json").json()
        self.assertEqual(created["audience"]["branchId"], self.me.branch_id)
        preview = self.c.post("/api/campaigns/audience-preview/", {"channel": "sms", "audience": {"branchId": self.other}}, format="json").json()
        self.assertFalse(m.Patient.objects.filter(id__in=[s["id"] for s in preview["sample"]]).exclude(branch_id=self.me.branch_id).exists())

    def test_automation_runs_only_show_own_branch_subjects(self):
        rows = self.c.get("/api/automations/runs/?pageSize=500").json()["results"]
        ids = [r["patientId"] for r in rows if r["patientId"]]
        self.assertFalse(m.Patient.objects.filter(id__in=ids).exclude(branch_id=self.me.branch_id).exists())

    def test_assignees_must_be_active_and_in_branch(self):
        lead = m.Lead.objects.filter(branch_id=self.me.branch_id).first()
        foreigner = m.Staff.objects.filter(branch_id=self.other, role__in=["receptionist", "coordinator"]).first()
        r = self.c.patch(f"/api/leads/{lead.id}/", {"assignedTo": foreigner.id}, format="json")
        self.assertEqual(r.json()["code"], "invalid_assignee")
        r = self.c.post("/api/leads/bulk-assign/", {"ids": [lead.id], "staffId": foreigner.id}, format="json")
        self.assertEqual(r.json()["code"], "invalid_assignee")
        self.assertEqual(self.c.post("/api/leads/bulk-assign/", {"ids": [lead.id], "staffId": "st_missing"}, format="json").json()["code"], "invalid_assignee")
        # managers (all branches) are valid assignees anywhere
        mgr = m.Staff.objects.get(email=MANAGER)
        self.assertEqual(self.c.patch(f"/api/leads/{lead.id}/", {"assignedTo": mgr.id}, format="json").status_code, 200)

    def test_doctor_can_only_update_own_appointments(self):
        me = m.Staff.objects.get(email=DOCTOR)
        mine = m.Appointment.objects.filter(doctor=me).exclude(status__in=["completed", "cancelled"]).first()
        theirs = m.Appointment.objects.filter(branch_id=me.branch_id).exclude(doctor=me).first()
        doc = self.client_for(DOCTOR)
        self.assertEqual(doc.patch(f"/api/appointments/{theirs.id}/", {"status": "arrived"}, format="json").status_code, 403)
        self.assertEqual(doc.patch(f"/api/appointments/{mine.id}/", {"status": "arrived"}, format="json").status_code, 200)

    def test_cannot_book_doctor_of_another_branch(self):
        p = m.Patient.objects.filter(branch_id=self.me.branch_id).first()
        doctor = m.Staff.objects.filter(role="doctor", branch_id=self.other).first()
        svc = m.Service.objects.filter(specialty=doctor.specialty).first()
        d = future_workday()
        r = self.c.post("/api/appointments/", {"patientId": p.id, "doctorId": doctor.id, "serviceId": svc.id, "branchId": self.me.branch_id, "startAt": at(d, 15).isoformat()}, format="json")
        self.assertEqual(r.json()["code"], "wrong_branch")

    def test_unauthenticated_requests_are_rejected_everywhere(self):
        for url in ["/api/leads/", "/api/patients/", "/api/appointments/", "/api/campaigns/", "/api/audit-log/", "/api/settings/", "/api/staff/"]:
            with self.subTest(url):
                r = self.client.get(url)
                self.assertEqual(r.status_code, 401)
                self.assertEqual(r.json()["code"], "not_authenticated")


# ───────────────────────────── Doctor scheduling ───────────────────────────


class DoctorSchedulingTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.mgr = self.client_for(MANAGER)
        self.desk = self.client_for(RECEPTION_MAADI)
        me = m.Staff.objects.get(email=RECEPTION_MAADI)
        self.doctor = m.Staff.objects.filter(role="doctor", branch_id=me.branch_id).first()
        self.patient = m.Patient.objects.filter(branch_id=me.branch_id).first()
        self.service = m.Service.objects.filter(specialty=self.doctor.specialty).first()
        self.day = future_workday()
        self.branch = me.branch_id

    def put_schedule(self, days, client=None):
        return (client or self.mgr).put(f"/api/doctors/{self.doctor.id}/schedule/", {"days": days}, format="json")

    def book(self, start, duration=None, client=None):
        payload = {"patientId": self.patient.id, "doctorId": self.doctor.id, "serviceId": self.service.id, "branchId": self.branch, "startAt": start.isoformat()}
        if duration:
            payload["durationMin"] = duration
        return (client or self.desk).post("/api/appointments/", payload, format="json")

    def test_schedule_crud_and_permissions(self):
        day = {"weekday": js_wd(self.day), "branchId": self.branch, "start": "10:00", "end": "16:00", "breakStart": "12:00", "breakEnd": "13:00"}
        self.assertEqual(self.put_schedule([day], client=self.desk).status_code, 403)
        self.assertEqual(self.put_schedule([{**day, "end": "09:00"}]).json()["code"], "invalid_hours")
        self.assertEqual(self.put_schedule([{**day, "breakStart": "17:00", "breakEnd": "18:00"}]).json()["code"], "invalid_hours")
        r = self.put_schedule([day])
        self.assertEqual(r.status_code, 200, r.content)
        self.assertFalse(r.json()["usesClinicHours"])
        got = self.desk.get(f"/api/doctors/{self.doctor.id}/schedule/").json()
        self.assertEqual(got["days"][0]["breakStart"], "12:00")

    def test_booking_respects_days_hours_breaks_and_time_off(self):
        wd = js_wd(self.day)
        self.put_schedule([{"weekday": wd, "branchId": self.branch, "start": "10:00", "end": "16:00", "breakStart": "12:00", "breakEnd": "13:00"}])
        other_day = self.day + timedelta(days=1 if self.day.weekday() != 3 else 2)
        self.assertEqual(self.book(at(other_day, 15)).json()["code"], "doctor_unavailable")  # not a working day
        self.assertEqual(self.book(at(self.day, 17)).json()["code"], "doctor_unavailable")  # after his hours (clinic still open)
        self.assertEqual(self.book(at(self.day, 12, 15), 30).json()["code"], "doctor_unavailable")  # break
        self.assertEqual(self.book(at(self.day, 11, 45), 30).json()["code"], "doctor_unavailable")  # runs into the break
        self.assertEqual(self.book(at(self.day, 10), 30).status_code, 201)
        # vacation covering the afternoon
        r = self.mgr.post(f"/api/doctors/{self.doctor.id}/time-off/", {"startAt": at(self.day, 13).isoformat(), "endAt": at(self.day, 16).isoformat(), "kind": "vacation"}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(self.book(at(self.day, 14), 30).json()["code"], "doctor_unavailable")
        # availability lists only real free starts
        slots = self.desk.get(f"/api/doctors/{self.doctor.id}/availability/", {"date": self.day.isoformat(), "durationMin": 30}).json()["slots"]
        hours = sorted({timezone.localtime(timezone.datetime.fromisoformat(s.replace("Z", "+00:00"))).strftime("%H:%M") for s in slots})
        self.assertNotIn("10:00", hours)  # booked above
        self.assertIn("10:30", hours)
        self.assertFalse(any("12:00" <= h < "13:00" or h >= "13:00" for h in hours))

    def test_schedule_branch_is_enforced(self):
        other = m.Branch.objects.exclude(id=self.branch).first().id
        self.put_schedule([{"weekday": js_wd(self.day), "branchId": other, "start": "10:00", "end": "20:00"}])
        self.assertEqual(self.book(at(self.day, 15)).json()["code"], "wrong_branch")

    def test_buffer_between_visits(self):
        self.mgr.patch("/api/settings/", {"booking": {"slotMinutes": 15, "minNoticeHours": 0, "bufferMinutes": 15}}, format="json")
        self.assertEqual(self.book(at(self.day, 15), 30).status_code, 201)
        self.assertEqual(self.book(at(self.day, 15, 30), 30).json()["code"], "conflict")  # inside buffer
        self.assertEqual(self.book(at(self.day, 15, 45), 30).status_code, 201)

    def test_reschedule_and_cancel_free_the_slot(self):
        a = self.book(at(self.day, 15), 30).json()
        self.assertEqual(self.book(at(self.day, 15), 30).json()["code"], "conflict")
        self.assertEqual(self.desk.patch(f"/api/appointments/{a['id']}/", {"startAt": at(self.day, 16).isoformat()}, format="json").status_code, 200)
        self.assertEqual(self.book(at(self.day, 15), 30).status_code, 201)
        self.desk.patch(f"/api/appointments/{a['id']}/", {"status": "cancelled"}, format="json")
        self.assertEqual(self.book(at(self.day, 16), 30).status_code, 201)
        self.assertTrue(m.AuditLog.objects.filter(action="appointment_rescheduled", object_id=a["id"]).exists())

    def test_time_off_permissions_and_clash_report(self):
        self.book(at(self.day, 15), 30)
        start, end = at(self.day, 14).isoformat(), at(self.day, 18).isoformat()
        self.assertEqual(self.desk.post(f"/api/doctors/{self.doctor.id}/time-off/", {"startAt": start, "endAt": end}, format="json").status_code, 403)
        r = self.mgr.post(f"/api/doctors/{self.doctor.id}/time-off/", {"startAt": start, "endAt": end}, format="json").json()
        self.assertEqual(r["affectedAppointments"], 1)
        self.assertEqual(self.desk.delete(f"/api/time-off/{r['id']}/").status_code, 403)
        self.assertEqual(self.mgr.delete(f"/api/time-off/{r['id']}/").status_code, 200)

    def test_doctor_can_manage_own_time_off_only(self):
        me = m.Staff.objects.get(email=DOCTOR)
        other = m.Staff.objects.filter(role="doctor", branch_id=me.branch_id).exclude(id=me.id).first()
        doc = self.client_for(DOCTOR)
        body = {"startAt": at(self.day, 10).isoformat(), "endAt": at(self.day, 12).isoformat(), "kind": "sick"}
        self.assertEqual(doc.post(f"/api/doctors/{me.id}/time-off/", body, format="json").status_code, 201)
        if other:
            self.assertEqual(doc.post(f"/api/doctors/{other.id}/time-off/", body, format="json").status_code, 403)

    def test_sequential_double_booking_is_rejected(self):
        self.assertEqual(self.book(at(self.day, 18), 60).status_code, 201)
        self.assertEqual(self.book(at(self.day, 18, 30), 30).status_code, 409)


@skipUnless(connection.vendor == "postgresql", "Row locks need PostgreSQL; SQLite serializes writers instead")
class ConcurrentBookingTests(TransactionTestCase):
    """Two simultaneous bookings for the same doctor and time: exactly one wins."""

    def setUp(self):
        self.branch = m.Branch.objects.create(name_en="B", name_ar="ب")
        self.doctor = m.Staff.objects.create(name_en="Dr X", name_ar="د", role="doctor", branch=self.branch, specialty="general")
        self.service = m.Service.objects.create(name_en="S", name_ar="خ", specialty="general", duration_min=30)
        self.patient = m.Patient.objects.create(code="CMC-T1", name_en="P", name_ar="م", phone="0100", gender="male", birth_date=timezone.now(), source="walk_in", branch=self.branch, created_at=timezone.now())
        self.start = at(future_workday(), 15)

    def _attempt(self, results):
        from django.db import connections

        try:
            with transaction.atomic():
                doctor = scheduling.lock_doctor(self.doctor.id)
                scheduling.validate_slot(doctor, self.branch.id, self.start, 30)
                _time.sleep(0.5)  # widen the race window
                m.Appointment.objects.create(patient=self.patient, doctor=doctor, service=self.service, branch=self.branch, start_at=self.start, duration_min=30, status="pending")
            results.append("ok")
        except ApiError as e:
            results.append(e.code)
        finally:
            connections.close_all()

    def test_only_one_of_two_concurrent_bookings_succeeds(self):
        results = []
        threads = [threading.Thread(target=self._attempt, args=(results,)) for _ in range(2)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(sorted(results), ["conflict", "ok"])
        self.assertEqual(m.Appointment.objects.filter(doctor=self.doctor, start_at=self.start).count(), 1)


# ───────────────────────────── API contract ────────────────────────────────


class ApiContractTests(ApiTestCase):
    def test_v1_prefix_serves_the_same_api(self):
        c = self.client_for(MANAGER)
        self.assertEqual(c.get("/api/v1/reference/").json()["currentUserId"], c.get("/api/reference/").json()["currentUserId"])

    def test_error_shape_is_uniform(self):
        c = self.client_for(MANAGER)
        r = c.post("/api/patients/", {"phone": "0100"}, format="json")  # missing fields
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["code"], "invalid")
        self.assertIn("name", r.json()["detail"])
        r = c.generic("POST", "/api/leads/", "{not json", content_type="application/json")
        self.assertEqual(r.json()["code"], "invalid_json")
        self.assertEqual(c.get("/api/leads/ld_does_not_exist/").json()["code"], "not_found")
        self.assertEqual(c.delete("/api/leads/").json()["code"], "method_not_allowed")

    def test_document_upload_validation(self):
        c = self.client_for(RECEPTION_MAADI)
        p = m.Patient.objects.filter(branch_id=m.Staff.objects.get(email=RECEPTION_MAADI).branch_id).first()
        url = f"/api/patients/{p.id}/documents/"
        self.assertEqual(c.post(url, {"name": "virus.exe", "kind": "report", "sizeKb": 10}, format="json").json()["code"], "invalid_file_type")
        self.assertEqual(c.post(url, {"name": "scan.pdf", "kind": "report", "sizeKb": 10 ** 9}, format="json").json()["code"], "file_too_large")
        self.assertEqual(c.post(url, {"name": "scan.pdf", "kind": "selfie", "sizeKb": 10}, format="json").json()["code"], "invalid")
        r = c.post(url, {"name": "../../etc/x-ray 1.PNG", "kind": "xray", "sizeKb": 300}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.json()["name"], "x-ray 1.PNG")  # path stripped

    def test_booking_settings_validation(self):
        c = self.client_for(MANAGER)
        self.assertEqual(c.patch("/api/settings/", {"booking": {"slotMinutes": 30, "bufferMinutes": 500}}, format="json").status_code, 400)
        self.assertEqual(c.patch("/api/settings/", {"booking": {"slotMinutes": 30, "bufferMinutes": 10}}, format="json").json()["booking"]["bufferMinutes"], 10)


# ───────────────────────────── Data integrity ──────────────────────────────


class DatabaseIntegrityTests(ApiTestCase):
    def test_constraints_are_enforced_by_the_database(self):
        a = m.Appointment.objects.first()
        with self.assertRaises(IntegrityError), transaction.atomic():
            m.Appointment.objects.filter(id=a.id).update(rating=6)
        s = m.Staff.objects.exclude(email="").first()
        with self.assertRaises(IntegrityError), transaction.atomic():
            m.Staff.objects.create(name_en="Dup", name_ar="د", role="receptionist", branch=s.branch, email=s.email.upper())
        doc = m.Staff.objects.filter(role="doctor").first()
        with self.assertRaises(IntegrityError), transaction.atomic():
            m.DoctorSchedule.objects.create(doctor=doc, branch=doc.branch, weekday=1, start_time="16:00", end_time="10:00")
        with self.assertRaises(IntegrityError), transaction.atomic():
            m.DoctorTimeOff.objects.create(doctor=doc, start_at=timezone.now(), end_at=timezone.now() - timedelta(hours=1), created_at=timezone.now())

    def test_protected_relations(self):
        from django.db.models import ProtectedError

        branch = m.Branch.objects.first()
        with self.assertRaises(ProtectedError):
            branch.delete()  # branches with staff/patients cannot be deleted by accident

    def test_failed_booking_leaves_no_partial_rows(self):
        c = self.client_for(RECEPTION_MAADI)
        before = (m.Appointment.objects.count(), m.Activity.objects.count())
        p = m.Patient.objects.filter(branch_id=m.Staff.objects.get(email=RECEPTION_MAADI).branch_id).first()
        doctor = m.Staff.objects.filter(role="doctor", branch_id=p.branch_id).first()
        svc = m.Service.objects.filter(specialty=doctor.specialty).first()
        late = at(future_workday(), 23)
        c.post("/api/appointments/", {"patientId": p.id, "doctorId": doctor.id, "serviceId": svc.id, "branchId": p.branch_id, "startAt": late.isoformat()}, format="json")
        self.assertEqual((m.Appointment.objects.count(), m.Activity.objects.count()), before)


# ───────────────────────────── Demo separation ─────────────────────────────


class DemoSeparationTests(ApiTestCase):
    @override_settings(ALLOW_DEMO_DATA=False)
    def test_demo_reset_and_seed_refused_on_real_servers(self):
        self.assertEqual(self.client_for(OWNER).post("/api/demo/reset/").status_code, 403)
        with self.assertRaises(CommandError):
            call_command("seed_demo")

    def test_cache_is_isolated_per_test(self):
        cache.set("x", 1)
        self.assertEqual(cache.get("x"), 1)
