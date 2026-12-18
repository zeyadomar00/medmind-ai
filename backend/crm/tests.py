"""
API tests against the seeded demo dataset.

    .venv\\Scripts\\python manage.py test crm
"""
from datetime import timedelta

from django.conf import settings
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from . import models as m
from .services.seed import FIXTURE, seed_demo

MANAGER = "omar.khaled@cmc-eg.com"
OWNER = "hesham.fawzy@cmc-eg.com"
RECEPTION_MAADI = "salma.tarek@cmc-eg.com"
DOCTOR = "ahmed.hassan@cmc-eg.com"


# The suite describes development behaviour (simulated channels, demo data allowed) no matter
# which environment runs it — e.g. inside the production image, where both are off.
@override_settings(SIMULATE_CHANNELS=True, ALLOW_DEMO_DATA=True)
class ApiTestCase(TestCase):
    @classmethod
    def setUpTestData(cls):
        seed_demo(FIXTURE)

    def setUp(self):
        # Rate-limit counters live in the cache: start every test with a clean slate
        cache.clear()

    def client_for(self, email: str) -> APIClient:
        c = APIClient()
        r = c.post("/api/auth/login/", {"email": email, "password": settings.DEMO_PASSWORD}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        return c


class AuthTests(ApiTestCase):
    def test_requires_login(self):
        self.assertEqual(APIClient().get("/api/reference/").status_code, 401)

    def test_bad_password(self):
        r = APIClient().post("/api/auth/login/", {"email": MANAGER, "password": "nope"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["code"], "invalid_credentials")

    def test_me_and_logout(self):
        c = self.client_for(MANAGER)
        me = c.get("/api/auth/me/").json()
        self.assertEqual(me["staff"]["id"], "st_omar")
        self.assertTrue(me["seesAllBranches"])
        c.post("/api/auth/logout/")
        self.assertEqual(c.get("/api/auth/me/").status_code, 401)

    def test_csrf_enforced_for_session_writes(self):
        c = APIClient(enforce_csrf_checks=True)
        c.get("/api/auth/csrf/")  # sign in the way the SPA does: login itself needs the token too
        r = c.post("/api/auth/login/", {"email": MANAGER, "password": settings.DEMO_PASSWORD}, format="json", HTTP_X_CSRFTOKEN=c.cookies["csrftoken"].value)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(c.post("/api/notes/", {"leadId": m.Lead.objects.first().id, "body": "x"}, format="json").status_code, 403)


class ReadEndpointTests(ApiTestCase):
    def test_every_read_endpoint(self):
        c = self.client_for(MANAGER)
        lead = m.Lead.objects.first()
        patient = m.Patient.objects.first()
        conv = m.Conversation.objects.first()
        for url in [
            "/api/reference/", "/api/dashboard/?period=30d&branchId=all", "/api/dashboard/?period=6m&branchId=br_maadi",
            "/api/leads/?status=open&pageSize=5", f"/api/leads/{lead.id}/", f"/api/leads/{lead.id}/detail/",
            "/api/patients/?pageSize=5", "/api/patients/tags/", f"/api/patients/{patient.id}/", f"/api/patients/{patient.id}/detail/",
            "/api/conversations/?view=all", "/api/conversations/counts/", f"/api/conversations/{conv.id}/", "/api/reply-templates/",
            "/api/tasks/?status=open", f"/api/notes/?leadId={lead.id}", "/api/search/?q=ahmed", "/api/notifications/", "/api/nav-counts/?branch=all",
        ]:
            with self.subTest(url=url):
                self.assertEqual(c.get(url).status_code, 200, url)

    def test_dashboard_shape(self):
        d = self.client_for(MANAGER).get("/api/dashboard/?period=30d&branchId=all").json()
        self.assertEqual({k["key"] for k in d["kpis"]}, {"total_leads", "new_leads", "conversion_rate", "retention_rate", "total_patients", "new_patients", "today_appointments", "followups_due"})
        self.assertTrue(all(k["format"] in ("number", "percent") for k in d["kpis"]))
        retention = next(k for k in d["kpis"] if k["key"] == "retention_rate")
        self.assertTrue(0 <= retention["value"] <= 100)
        self.assertEqual(set(d["series"][0]), {"start", "granularity", "leads", "converted", "visits", "previousVisits", "noShows", "cancelled"})
        self.assertTrue(all("share" in s and "revenue" not in s for s in d["sources"]))
        self.assertEqual(len(d["series"]), 30)
        self.assertEqual([f["stage"] for f in d["funnel"]], ["new", "contacted", "qualified", "booking_requested", "booked", "converted"])

    def test_lead_filters_sort_and_search(self):
        c = self.client_for(MANAGER)
        r = c.get("/api/leads/", {"status": "open", "stages": ["new", "contacted"], "sort": '{"field":"name","dir":"asc"}', "pageSize": 200}).json()
        names = [x["name"]["en"] for x in r["results"]]
        self.assertEqual(names, sorted(names))
        self.assertTrue(all(x["stage"] in ("new", "contacted") and x["status"] == "open" for x in r["results"]))
        lead = m.Lead.objects.exclude(name_ar="").first()
        hit = c.get("/api/leads/", {"status": "all", "search": lead.name_ar.split(" ")[0]}).json()
        self.assertIn(lead.id, [x["id"] for x in hit["results"]])
        # local phone format finds the +20 number
        local = "0" + lead.phone.removeprefix("+20")
        self.assertIn(lead.id, [x["id"] for x in c.get("/api/leads/", {"status": "all", "search": local}).json()["results"]])

    def test_patient_stats(self):
        c = self.client_for(MANAGER)
        rows = c.get("/api/patients/", {"sort": '{"field":"attendanceRate","dir":"asc"}', "pageSize": 200}).json()["results"]
        rates = [r["attendanceRate"] for r in rows if r["attendanceRate"] is not None]
        self.assertEqual(rates, sorted(rates))
        p = next(r for r in rows if r["attendanceRate"] is not None)
        visits = m.Appointment.objects.filter(patient_id=p["id"], status="completed").count()
        no_shows = m.Appointment.objects.filter(patient_id=p["id"], status="no_show").count()
        self.assertEqual(p["totalVisits"], visits)
        self.assertAlmostEqual(p["attendanceRate"], visits / (visits + no_shows) * 100)
        self.assertNotIn("revenue", p)


class ScopingTests(ApiTestCase):
    def test_receptionist_only_sees_own_branch(self):
        c = self.client_for(RECEPTION_MAADI)
        r = c.get("/api/leads/", {"status": "all", "branchId": "br_nasr", "pageSize": 500}).json()
        self.assertTrue(r["results"])
        self.assertTrue(all(x["branchId"] == "br_maadi" for x in r["results"]))
        other = m.Lead.objects.filter(branch_id="br_nasr").first()
        self.assertEqual(c.get(f"/api/leads/{other.id}/").status_code, 403)
        self.assertEqual([b["id"] for b in c.get("/api/reference/").json()["branches"]], ["br_maadi"])

    def test_only_managers_delete(self):
        lead = m.Lead.objects.filter(branch_id="br_maadi").first()
        self.assertEqual(self.client_for(RECEPTION_MAADI).post("/api/leads/bulk-delete/", {"ids": [lead.id]}, format="json").status_code, 403)
        self.assertEqual(self.client_for(MANAGER).post("/api/leads/bulk-delete/", {"ids": [lead.id]}, format="json").json()["deleted"], 1)

    def test_doctor_cannot_edit_leads(self):
        lead = m.Lead.objects.filter(branch_id="br_nasr").first()
        c = self.client_for(DOCTOR)
        self.assertEqual(c.patch(f"/api/leads/{lead.id}/", {"priority": "high"}, format="json").status_code, 403)
        self.assertEqual(c.post(f"/api/leads/{lead.id}/stage/", {"stage": "contacted"}, format="json").status_code, 403)


class WriteFlowTests(ApiTestCase):
    def test_lead_lifecycle(self):
        c = self.client_for(MANAGER)
        created = c.post(
            "/api/leads/",
            {"name": {"en": "Test Lead", "ar": "عميل تجربة"}, "phone": "+201000000001", "gender": "male", "source": "whatsapp", "serviceId": "sv_dent_consult",
             "branchId": "br_nasr", "stage": "new", "priority": "medium", "assignedTo": None, "followUpAt": None, "tags": []},
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.content)
        lid = created.json()["id"]
        self.assertTrue(m.Activity.objects.filter(lead_id=lid, type="lead_created").exists())
        r = c.post(f"/api/leads/{lid}/stage/", {"stage": "converted"}, format="json").json()
        self.assertIsNotNone(r["patientId"], "converting creates a patient")
        self.assertTrue(m.Patient.objects.filter(id=r["patientId"], lead_id=lid).exists())
        r = c.post(f"/api/leads/{lid}/stage/", {"stage": "lost", "lostReason": "availability"}, format="json").json()
        self.assertEqual((r["status"], r["lostReason"]), ("lost", "availability"))

    def test_appointment_conflict_and_completion(self):
        c = self.client_for(MANAGER)
        p = m.Patient.objects.filter(branch_id="br_nasr").first()
        start = timezone.localtime() + timedelta(days=2)
        if start.weekday() == 4:
            start += timedelta(days=1)
        start = start.replace(hour=13, minute=0, second=0, microsecond=0)
        payload = {"patientId": p.id, "doctorId": "dr_ahmed", "serviceId": "sv_dent_consult", "branchId": "br_nasr", "startAt": start.isoformat()}
        m.Appointment.objects.filter(doctor_id="dr_ahmed", start_at__date=start.date()).delete()
        first = c.post("/api/appointments/", payload, format="json")
        self.assertEqual(first.status_code, 201, first.content)
        clash = c.post("/api/appointments/", payload, format="json")
        self.assertEqual((clash.status_code, clash.json()["code"]), (409, "conflict"))
        aid = first.json()["id"]
        # Rating is only accepted once the visit is completed
        self.assertEqual(c.patch(f"/api/appointments/{aid}/", {"rating": 5}, format="json").json()["code"], "not_completed")
        c.patch(f"/api/appointments/{aid}/", {"status": "completed"}, format="json")
        self.assertEqual(c.patch(f"/api/appointments/{aid}/", {"rating": 6}, format="json").status_code, 400)
        self.assertEqual(c.patch(f"/api/appointments/{aid}/", {"rating": 4}, format="json").json()["rating"], 4)
        self.assertTrue(m.Activity.objects.filter(type="feedback_received", meta__appointmentId=aid).exists())
        self.assertNotIn("rating", c.patch(f"/api/appointments/{aid}/", {"rating": None}, format="json").json())

    def test_appointment_range_and_reschedule(self):
        c = self.client_for(MANAGER)
        now = timezone.now()
        r = c.get("/api/appointments/", {"from": (now - timedelta(days=7)).isoformat(), "to": now.isoformat(), "doctorIds": ["dr_ahmed"]})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(all(a["doctorId"] == "dr_ahmed" for a in r.json()))
        self.assertEqual(c.get("/api/appointments/").status_code, 400, "range is required")
        # book two slots, then try to move the second onto the first
        p = m.Patient.objects.filter(branch_id="br_nasr").first()
        day = timezone.localtime() + timedelta(days=3)
        while day.weekday() == 4:
            day += timedelta(days=1)
        day = day.replace(hour=15, minute=0, second=0, microsecond=0)
        m.Appointment.objects.filter(doctor_id="dr_karim", start_at__date=day.date()).delete()
        base = {"patientId": p.id, "doctorId": "dr_karim", "serviceId": "sv_derm_consult", "branchId": "br_nasr"}
        a1 = c.post("/api/appointments/", {**base, "startAt": day.isoformat()}, format="json").json()
        a2 = c.post("/api/appointments/", {**base, "startAt": (day + timedelta(hours=2)).isoformat(), "status": "confirmed"}, format="json").json()
        self.assertEqual(a2["status"], "confirmed")
        clash = c.patch(f"/api/appointments/{a2['id']}/", {"startAt": day.isoformat()}, format="json")
        self.assertEqual(clash.json()["code"], "conflict")
        moved = c.patch(f"/api/appointments/{a2['id']}/", {"startAt": (day + timedelta(hours=1)).isoformat(), "notes": "moved"}, format="json").json()
        self.assertEqual(moved["notes"], "moved")
        late = c.patch(f"/api/appointments/{a1['id']}/", {"startAt": day.replace(hour=21, minute=45).isoformat()}, format="json")
        self.assertEqual(late.json()["code"], "outside_hours")

    def test_task_views_edit_and_bulk(self):
        c = self.client_for(MANAGER)
        counts = c.get("/api/tasks/counts/").json()
        self.assertEqual(set(counts), {"all", "mine", "today", "upcoming", "overdue", "completed"})
        overdue = c.get("/api/tasks/query/", {"view": "overdue", "pageSize": 100}).json()
        self.assertEqual(overdue["count"], counts["overdue"])
        self.assertTrue(all(t["overdue"] for t in overdue["results"]))
        t = m.Task.objects.filter(status="open").first()
        r = c.patch(f"/api/tasks/{t.id}/", {"title": "Call back about the quote", "priority": "urgent", "assignedTo": "st_mona"}, format="json").json()
        self.assertEqual((r["title"], r["priority"], r["assignedTo"]), ("Call back about the quote", "urgent", "st_mona"))
        self.assertNotIn("titleAr", r)
        ids = list(m.Task.objects.filter(status="open").exclude(id=t.id).values_list("id", flat=True)[:3])
        self.assertEqual(c.post("/api/tasks/bulk/", {"ids": ids, "status": "done"}, format="json").json()["updated"], 3)
        self.assertEqual(m.Task.objects.filter(id__in=ids, status="done").exclude(completed_at=None).count(), 3)
        found = c.get("/api/tasks/query/", {"view": "completed", "search": "quote"}).json()
        self.assertEqual(found["count"], 0, "edited task is still open")

    def test_automations_events_run_now_and_rules(self):
        c = self.client_for(MANAGER)
        items = c.get("/api/automations/").json()
        self.assertEqual(len(items), 6)
        self.assertTrue(all("stats" in a for a in items))
        # Event: a new lead without an owner is assigned by "au_assign"
        r = c.post(
            "/api/leads/",
            {"name": {"en": "Auto Lead", "ar": "عميل تلقائي"}, "phone": "+201000000077", "gender": "female", "source": "instagram", "serviceId": "sv_botox",
             "branchId": "br_maadi", "stage": "new", "priority": "medium", "assignedTo": None, "followUpAt": None, "tags": []},
            format="json",
        ).json()
        self.assertIsNotNone(r["assignedTo"])
        self.assertTrue(m.AutomationRun.objects.filter(automation_id="au_assign", lead_id=r["id"], source="event").exists())
        # Run now: processes matches once, then nothing left
        before = c.post("/api/automations/preview/", {"id": "au_nobook", "trigger": {"type": "lead_no_booking", "hours": 24}, "conditions": []}, format="json").json()["matched"]
        res = c.post("/api/automations/au_nobook/run/").json()
        self.assertEqual(res["executed"], min(before, 50))
        if res["runs"]:
            task_id = res["runs"][0]["steps"][0]["detail"]["taskId"]
            self.assertTrue(m.Task.objects.filter(id=task_id, category="follow_up").exists())
        if before <= 50:
            self.assertEqual(c.post("/api/automations/au_nobook/run/").json()["matched"], 0)
        # Messages are never really sent
        rem = c.post("/api/automations/au_reminder/run/").json()
        self.assertTrue(all(s["status"] in ("simulated", "failed") for run in rem["runs"] for s in run["steps"]))
        # Create / validate / toggle / history
        bad = c.post("/api/automations/", {"name": "x", "trigger": {"type": "lead_created"}, "actions": []}, format="json")
        self.assertEqual(bad.json()["code"], "no_actions")
        new = c.post("/api/automations/", {"name": "Tag walk-ins", "trigger": {"type": "lead_created"}, "conditions": [{"field": "source", "op": "is", "value": "walk_in"}], "actions": [{"type": "add_tag", "tag": "Walk-in"}]}, format="json").json()
        self.assertFalse(c.patch(f"/api/automations/{new['id']}/", {"enabled": False}, format="json").json()["enabled"])
        hist = c.get("/api/automations/runs/", {"automationId": "au_reminder"}).json()
        self.assertGreater(hist["count"], 0)
        self.assertEqual(self.client_for(RECEPTION_MAADI).post("/api/automations/au_nobook/run/").status_code, 403)

    def test_campaigns_flow_and_automation_link(self):
        from .services.campaigns import hash01

        self.assertAlmostEqual(hash01("cp_x:pt_1:d"), 0.6023296068888158, places=12, msg="same hash as the JS mock")
        c = self.client_for(MANAGER)
        items = {x["id"]: x for x in c.get("/api/campaigns/").json()}
        self.assertEqual(len(items), 5)
        done = items["cp_reminders"]
        self.assertEqual(done["status"], "completed")
        r = done["results"]
        self.assertEqual(r["recipients"], done["audienceSize"])
        self.assertTrue(r["delivered"] <= r["sent"] and r["booked"] <= r["recipients"])
        self.assertIsNone(items["cp_whitening"]["results"]["read"], "SMS can't report reads")
        self.assertIsNone(items["cp_vip_followup"]["results"])
        # Draft → edit → send (simulated)
        prev = c.post("/api/campaigns/audience-preview/", {"channel": "whatsapp", "audience": {"patientStatuses": ["vip"]}}, format="json").json()
        self.assertGreater(prev["count"], 0)
        new = c.post("/api/campaigns/", {"name": "VIP thank-you", "channel": "whatsapp", "audience": {"patientStatuses": ["vip"]}, "message": {"en": "Thanks {first_name}", "ar": "شكراً {first_name}"}, "scheduledAt": None}, format="json").json()
        self.assertEqual(new["status"], "draft")
        self.assertEqual(new["audienceSize"], prev["count"])
        sent = c.post(f"/api/campaigns/{new['id']}/send/").json()
        self.assertEqual(sent["status"], "completed")
        self.assertEqual(sent["results"]["recipients"], prev["count"])
        self.assertEqual(c.patch(f"/api/campaigns/{new['id']}/", {"name": "x"}, format="json").json()["code"], "already_sent")
        rec = c.get(f"/api/campaigns/{new['id']}/recipients/").json()
        self.assertEqual(rec["count"], prev["count"])
        # Automation "Add to campaign" really joins the scheduled campaign's audience
        before = len(m.Campaign.objects.get(id="cp_reactivation").extra_patient_ids)
        c.post("/api/automations/au_reactivate/run/")
        after = m.Campaign.objects.get(id="cp_reactivation").extra_patient_ids
        self.assertGreaterEqual(len(after), before)
        self.assertEqual(self.client_for(RECEPTION_MAADI).post(f"/api/campaigns/cp_vip_followup/send/").status_code, 403)

    def test_inbox_send_and_ai(self):
        c = self.client_for(MANAGER)
        conv = m.Conversation.objects.exclude(state="resolved").first()
        d = c.post(f"/api/conversations/{conv.id}/ai/draft/", {"mode": "generate"}, format="json").json()
        self.assertTrue(d["text"])
        self.assertEqual(d["lang"], conv.language)
        t = c.post(f"/api/conversations/{conv.id}/ai/draft/", {"mode": "translate", "lang": d["lang"], "source": d["pair"]}, format="json").json()
        self.assertNotEqual(t["lang"], d["lang"])
        s = c.post(f"/api/conversations/{conv.id}/ai/summary/").json()
        self.assertIn(s["intent"], ["inquiry", "booking", "urgent", "reschedule", "results", "thanks", "general"])
        msg = c.post(f"/api/conversations/{conv.id}/messages/", {"body": d["text"], "kind": "message", "aiAssisted": True}, format="json").json()
        self.assertTrue(msg["aiAssisted"])
        conv.refresh_from_db()
        self.assertEqual(conv.state, "waiting_patient")
        self.assertIsNone(conv.ai_draft)
        note = c.post(f"/api/conversations/{conv.id}/messages/", {"body": "internal", "kind": "note"}, format="json").json()
        self.assertEqual(note["kind"], "note")
        self.assertEqual(c.post(f"/api/conversations/{conv.id}/resolve/", {"resolved": True}, format="json").json()["state"], "resolved")

    def test_delete_patient_keeps_lead_records(self):
        c = self.client_for(MANAGER)
        p = m.Patient.objects.exclude(lead=None).first()
        lead_id = p.lead_id
        self.assertEqual(c.post("/api/patients/bulk-delete/", {"ids": [p.id]}, format="json").json()["deleted"], 1)
        self.assertFalse(m.Appointment.objects.filter(patient_id=p.id).exists())
        self.assertTrue(m.Lead.objects.filter(id=lead_id, patient=None).exists())


class AnalyticsTests(ApiTestCase):
    def test_dataset_scoping_roles_and_settings(self):
        owner = self.client_for(OWNER)
        full = owner.get("/api/analytics/dataset/").json()
        self.assertEqual(full["branchId"], "all")
        self.assertEqual(len(full["leads"]), m.Lead.objects.count())
        self.assertTrue(any(x.get("aiAssisted") for x in full["messages"]))
        self.assertGreater(sum(c["aiDismissed"] for c in full["conversations"]), 0)
        # Operations only: no financial rows or fields anywhere in the dataset
        self.assertNotIn("payments", full)
        self.assertNotIn("marketingSpend", full["settings"])
        self.assertTrue(all("price" not in x for x in full["services"] + full["appointments"]))
        self.assertTrue(any(x.get("rating") for x in full["appointments"]))
        b = m.Branch.objects.first().id
        part = owner.get(f"/api/analytics/dataset/?branchId={b}").json()
        self.assertTrue(part["leads"] and all(x["branchId"] == b for x in part["leads"]))
        self.assertTrue(all(x["branchId"] == b for x in part["appointments"]))
        self.assertLess(len(part["conversations"]), len(full["conversations"]))
        # Front desk and doctors can't read clinic-wide analytics
        self.assertEqual(self.client_for(RECEPTION_MAADI).get("/api/analytics/dataset/").status_code, 403)
        self.assertEqual(self.client_for(DOCTOR).patch("/api/settings/", {"pipeline": {"staleDays": 3}}, format="json").status_code, 403)

    def test_dismissing_ai_draft_is_counted(self):
        conv = m.Conversation.objects.exclude(ai_draft=None).first()
        before = conv.ai_dismissed
        self.client_for(OWNER).post(f"/api/conversations/{conv.id}/ai/dismiss/")
        conv.refresh_from_db()
        self.assertEqual(conv.ai_dismissed, before + 1)


class ReceptionistSettingsTests(ApiTestCase):
    def test_save_and_validate_receptionist_config(self):
        owner = self.client_for(OWNER)
        self.assertIsNone(owner.get("/api/settings/").json()["receptionist"])
        cfg = {"enabled": True, "clinicName": {"en": "CMC", "ar": "سي إم سي"}, "phone": "0223456789", "address": {"en": "", "ar": ""}, "about": {"en": "", "ar": ""},
               "serviceIds": [], "hours": [], "doctorIds": [], "faqs": [], "tone": "friendly", "languages": ["ar", "en"],
               "capabilities": {"faqs": True}, "updatedAt": None}
        r = owner.patch("/api/settings/", {"receptionist": cfg}, format="json").json()
        self.assertEqual(r["receptionist"]["tone"], "friendly")
        self.assertIsNotNone(r["receptionist"]["updatedAt"])
        self.assertNotIn("marketingSpend", r)
        # The retired pricing option from older clients is dropped, not stored
        self.assertNotIn("pricing", owner.patch("/api/settings/", {"receptionist": {**cfg, "pricing": "from"}}, format="json").json()["receptionist"])
        self.assertEqual(owner.patch("/api/settings/", {"receptionist": {**cfg, "tone": "rude"}}, format="json").status_code, 400)
        self.assertEqual(owner.patch("/api/settings/", {"receptionist": {**cfg, "hack": 1}}, format="json").status_code, 400)
        self.assertEqual(owner.patch("/api/settings/", {"receptionist": {**cfg, "languages": []}}, format="json").status_code, 400)
        self.assertEqual(self.client_for(RECEPTION_MAADI).patch("/api/settings/", {"receptionist": cfg}, format="json").status_code, 403)


class TeamAndSettingsTests(ApiTestCase):
    def test_staff_lifecycle_and_permissions(self):
        owner = self.client_for(OWNER)
        branch = m.Branch.objects.first().id
        new = owner.post("/api/staff/", {"name": {"en": "Laila Samy", "ar": "ليلى سامي"}, "role": "receptionist", "branchId": branch, "email": "laila@example.com", "phone": "01011112222"}, format="json").json()
        self.assertTrue(new["id"].startswith("st_"))
        staff = m.Staff.objects.get(id=new["id"])
        self.assertFalse(staff.user.has_usable_password())  # no credential is invented
        self.assertEqual(owner.post("/api/staff/", {"name": {"en": "Dup"}, "role": "coordinator", "branchId": branch, "email": "laila@example.com"}, format="json").status_code, 409)
        # Deactivation blocks sign-in and auto-assignment
        r = owner.patch(f"/api/staff/{new['id']}/", {"active": False}, format="json").json()
        self.assertIs(r["active"], False)
        staff.user.refresh_from_db()
        self.assertFalse(staff.user.is_active)
        me = m.Staff.objects.get(email=OWNER)
        self.assertEqual(owner.patch(f"/api/staff/{me.id}/", {"active": False}, format="json").status_code, 403)
        # Managers can't create owners; front desk can't change the team
        self.assertEqual(self.client_for(MANAGER).post("/api/staff/", {"name": {"en": "X"}, "role": "owner", "branchId": branch}, format="json").status_code, 403)
        self.assertEqual(self.client_for(RECEPTION_MAADI).post("/api/branches/", {"name": {"en": "New"}}, format="json").status_code, 403)
        # Branches & services
        b = owner.post("/api/branches/", {"name": {"en": "Zayed", "ar": "زايد"}, "phone": "0238888888"}, format="json").json()
        self.assertEqual(owner.patch(f"/api/branches/{b['id']}/", {"phone": "0239999999"}, format="json").json()["phone"], "0239999999")
        sv = owner.post("/api/services/", {"name": {"en": "Gum Treatment", "ar": "علاج اللثة"}, "specialty": "dentistry", "durationMin": 45}, format="json").json()
        self.assertNotIn("price", sv)
        self.assertEqual(owner.patch(f"/api/services/{sv['id']}/", {"durationMin": 60}, format="json").json()["durationMin"], 60)
        self.assertEqual(owner.patch(f"/api/services/{sv['id']}/", {"durationMin": 7}, format="json").status_code, 400)

    def test_settings_drive_booking_and_lead_rules(self):
        from datetime import timedelta
        from django.utils import timezone

        owner = self.client_for(OWNER)
        reception = self.client_for(RECEPTION_MAADI)
        self.assertEqual(reception.get("/api/settings/").status_code, 200)  # everyone reads hours
        self.assertEqual(owner.patch("/api/settings/", {"hours": [{"weekday": 1, "open": True, "from": 15, "to": 12}]}, format="json").status_code, 400)
        # Close tomorrow + require 48h notice → booking tomorrow fails either way
        tomorrow = timezone.localtime() + timedelta(days=1)
        js_wd = (tomorrow.weekday() + 1) % 7
        owner.patch("/api/settings/", {"hours": [{"weekday": js_wd, "open": False, "from": 10, "to": 22}], "booking": {"slotMinutes": 30, "minNoticeHours": 0}}, format="json")
        p = m.Patient.objects.filter(branch_id=m.Staff.objects.get(email=RECEPTION_MAADI).branch_id).first()
        doc = m.Staff.objects.filter(role="doctor", branch_id=p.branch_id).first()
        svc = m.Service.objects.filter(specialty=doc.specialty).first()
        # 15:00 is inside default opening hours on every weekday (Friday opens at 14:00)
        at = tomorrow.replace(hour=15, minute=0, second=0, microsecond=0)
        payload = {"patientId": p.id, "doctorId": doc.id, "serviceId": svc.id, "branchId": p.branch_id, "startAt": at.isoformat()}
        self.assertEqual(reception.post("/api/appointments/", payload, format="json").json()["code"], "outside_hours")
        owner.patch("/api/settings/", {"hours": [], "booking": {"slotMinutes": 30, "minNoticeHours": 72}}, format="json")
        self.assertEqual(reception.post("/api/appointments/", payload, format="json").json()["code"], "too_soon")
        # Round-robin + default follow-up on new leads
        owner.patch("/api/settings/", {"crm": {"autoAssign": "round_robin", "followUpHours": 4}}, format="json")
        lead = reception.post("/api/leads/", {"name": {"en": "Auto Lead", "ar": "عميل"}, "phone": "01055556666", "gender": "female", "source": "website", "serviceId": svc.id, "branchId": p.branch_id, "assignedTo": None}, format="json").json()
        self.assertIsNotNone(lead["assignedTo"])
        self.assertIsNotNone(lead["followUpAt"])
        self.assertIn(m.Staff.objects.get(id=lead["assignedTo"]).role, ("receptionist", "coordinator"))
