"""
Prompt 03 — integrations, AI and automation engine.

Provider APIs are replaced by fakes at the HTTP seam (`crm.integrations.http.request`) and
the model at `crm.ai.provider.structured`; nothing here talks to Meta, Twilio or Anthropic.
Live verification with real credentials is a separate, manual step (docs/production/15).
"""
import base64
import io
import hashlib
import hmac
import json
from datetime import timedelta
from unittest import mock

from django.core.management import call_command
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from . import models as m
from .ai import analyst, provider, receptionist
from .integrations.base import ProviderError
from .services import automations, messaging, scheduling
from .tests import DOCTOR, MANAGER, OWNER, RECEPTION_MAADI, ApiTestCase

SECRET = "test-app-secret"
WA = {"access_token": "test-token", "phone_number_id": "PNID", "business_account_id": "WABA", "app_secret": SECRET, "verify_token": "verify-me"}
LIVE = {
    "whatsapp": WA,
    "messenger": {"access_token": "pt", "page_id": "PAGE", "app_secret": SECRET, "verify_token": "verify-me"},
    "instagram": {"access_token": "", "account_id": "", "app_secret": SECRET, "verify_token": "verify-me"},
    "sms": {"account_sid": "ACtest", "auth_token": "twilio-token", "from_number": "+15005550006"},
    "email": {"enabled": False},
}
OFF = {k: {kk: "" for kk in v} for k, v in LIVE.items()}
RECEPTION_NASR = "mona.adel@cmc-eg.com"


def sign(body: bytes) -> str:
    return "sha256=" + hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()


def wa_payload(*, msg_id="wamid.1", sender="201001112223", text="Hi", name="Nour", statuses=None, ts=None):
    value = {"messaging_product": "whatsapp", "metadata": {"phone_number_id": "PNID"}, "contacts": [{"profile": {"name": name}, "wa_id": sender}]}
    if msg_id:
        value["messages"] = [{"from": sender, "id": msg_id, "timestamp": str(int((ts or timezone.now()).timestamp())), "type": "text", "text": {"body": text}}]
    if statuses:
        value["statuses"] = statuses
    return {"object": "whatsapp_business_account", "entry": [{"id": "WABA", "changes": [{"field": "messages", "value": value}]}]}


class Base(ApiTestCase):
    def post_wa(self, payload, signature=None):
        body = json.dumps(payload).encode()
        return APIClient().post("/api/v1/webhooks/whatsapp/", body, content_type="application/json", HTTP_X_HUB_SIGNATURE_256=signature or sign(body))

    def patient_conversation(self, branch="br_nasr", channel="whatsapp", inbound_minutes_ago=5):
        p = m.Patient.objects.filter(branch_id=branch).order_by("id").first()
        now = timezone.now()
        c = m.Conversation.objects.create(channel=channel, patient=p, state="waiting_staff", last_message_at=now, language="en",
                                          last_inbound_at=now - timedelta(minutes=inbound_minutes_ago), external_contact=messaging.egypt_msisdn(p.phone))
        m.Message.objects.create(conversation=c, direction="in", kind="message", author="contact", body="Hello", sent_at=now - timedelta(minutes=inbound_minutes_ago), external_id=f"in-{c.id}")
        return c


# ─────────────────────────────── Webhooks ──────────────────────────────────
@override_settings(INTEGRATIONS=LIVE)
class WebhookTests(Base):
    def test_verification_handshake(self):
        ok = APIClient().get("/api/v1/webhooks/whatsapp/", {"hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "12345"})
        self.assertEqual((ok.status_code, ok.content), (200, b"12345"))
        bad = APIClient().get("/api/v1/webhooks/whatsapp/", {"hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "1"})
        self.assertEqual(bad.status_code, 403)

    def test_bad_or_missing_signature_is_rejected_and_nothing_stored(self):
        before = m.Message.objects.count()
        self.assertEqual(self.post_wa(wa_payload(), signature="sha256=deadbeef").status_code, 403)
        body = json.dumps(wa_payload()).encode()
        self.assertEqual(APIClient().post("/api/v1/webhooks/whatsapp/", body, content_type="application/json").status_code, 403)
        self.assertEqual(m.Message.objects.count(), before)

    @override_settings(INTEGRATIONS=OFF)
    def test_webhook_refused_when_channel_not_configured(self):
        self.assertEqual(self.post_wa(wa_payload()).status_code, 403)

    def test_inbound_unknown_contact_opens_branch_scoped_conversation(self):
        r = self.post_wa(wa_payload(text="عايز أحجز كشف أسنان", sender="201099990000"))
        self.assertEqual(r.status_code, 200)
        c = m.Conversation.objects.get(channel="whatsapp", external_contact="201099990000")
        self.assertIsNone(c.patient_id)
        self.assertEqual(c.contact_name, "Nour")
        self.assertEqual(c.language, "ar")
        self.assertIsNotNone(c.branch_id)
        self.assertIsNotNone(c.assigned_to_id)  # round-robin to the branch front desk
        self.assertEqual(c.unread, 1)
        self.assertTrue(m.Job.objects.filter(kind="ai_suggest", payload__conversationId=c.id).exists())
        # Staff of another branch can't open it
        other = "br_maadi" if c.branch_id != "br_maadi" else "br_nasr"
        email = RECEPTION_MAADI if other == "br_maadi" else RECEPTION_NASR
        self.assertEqual(self.client_for(email).get(f"/api/conversations/{c.id}/").status_code, 403)

    def test_inbound_identifies_patient_by_phone(self):
        p = m.Patient.objects.get(id="pt_rt")  # stored as +201139818953
        self.post_wa(wa_payload(sender="201139818953", text="Hello", msg_id="wamid.pt"))
        msg = m.Message.objects.get(external_id="wamid.pt")
        self.assertEqual(msg.conversation.patient_id, p.id)

    def test_duplicate_delivery_is_stored_once(self):
        payload = wa_payload(msg_id="wamid.dup")
        self.post_wa(payload)
        self.post_wa(payload)  # Meta retries the same event
        self.assertEqual(m.Message.objects.filter(external_id="wamid.dup").count(), 1)
        self.assertEqual(m.WebhookEvent.objects.filter(provider="whatsapp", event_key="msg:wamid.dup").count(), 1)

    def test_status_updates_only_move_forward_and_failure_is_recorded(self):
        c = self.patient_conversation()
        msg = m.Message.objects.create(conversation=c, direction="out", kind="message", author="staff", body="x", sent_at=timezone.now(), status="sent", external_id="wamid.out")
        st = lambda s, **kw: {"id": "wamid.out", "status": s, "timestamp": str(int(timezone.now().timestamp())), "recipient_id": "x", **kw}  # noqa: E731
        self.post_wa(wa_payload(msg_id=None, statuses=[st("read")]))
        self.post_wa(wa_payload(msg_id=None, statuses=[st("delivered")]))  # arrives late
        msg.refresh_from_db()
        self.assertEqual(msg.status, "read")
        self.post_wa(wa_payload(msg_id=None, statuses=[st("failed", errors=[{"code": 131047, "title": "Re-engagement"}])]))
        msg.refresh_from_db()
        self.assertEqual((msg.status, msg.error), ("failed", "meta_131047"))

    def test_messenger_webhook(self):
        payload = {"object": "page", "entry": [{"id": "PAGE", "messaging": [{"sender": {"id": "PSID1"}, "recipient": {"id": "PAGE"}, "timestamp": int(timezone.now().timestamp() * 1000), "message": {"mid": "m_1", "text": "Do you open on Friday?"}}]}]}
        body = json.dumps(payload).encode()
        r = APIClient().post("/api/v1/webhooks/meta/", body, content_type="application/json", HTTP_X_HUB_SIGNATURE_256=sign(body))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(m.Message.objects.get(external_id="m_1").conversation.channel, "messenger")

    @override_settings(PUBLIC_BASE_URL="https://clinic.example")
    def test_twilio_sms_signature(self):
        params = {"MessageSid": "SM1", "From": "+201001234567", "Body": "Hi", "NumMedia": "0"}
        url = "https://clinic.example/api/v1/webhooks/twilio/sms/"
        good = base64.b64encode(hmac.new(b"twilio-token", (url + "".join(f"{k}{params[k]}" for k in sorted(params))).encode(), hashlib.sha1).digest()).decode()
        self.assertEqual(APIClient().post("/api/v1/webhooks/twilio/sms/", params, HTTP_X_TWILIO_SIGNATURE="bad").status_code, 403)
        self.assertEqual(APIClient().post("/api/v1/webhooks/twilio/sms/", params, HTTP_X_TWILIO_SIGNATURE=good).status_code, 200)
        self.assertTrue(m.Message.objects.filter(external_id="SM1").exists())


# ─────────────────────────────── Outbound ──────────────────────────────────
@override_settings(INTEGRATIONS=LIVE, SIMULATE_CHANNELS=False)
class OutboundTests(Base):
    def send(self, c, body="Your appointment is confirmed", **extra):
        return self.client_for(MANAGER).post(f"/api/conversations/{c.id}/messages/", {"body": body, "kind": "message", **extra}, format="json")

    def test_live_send_records_provider_id(self):
        c = self.patient_conversation()
        with mock.patch("crm.integrations.http.request", return_value={"messages": [{"id": "wamid.sent1"}]}) as req:
            r = self.send(c)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()["status"], "sent")
        payload = req.call_args.kwargs["json_body"]
        self.assertEqual((payload["type"], payload["to"]), ("text", c.external_contact))
        self.assertEqual(m.Message.objects.get(id=r.json()["id"]).external_id, "wamid.sent1")

    def test_retryable_failure_is_retried_with_backoff(self):
        c = self.patient_conversation()
        with mock.patch("crm.integrations.http.request", side_effect=ProviderError("http_503", retryable=True, status=503)):
            r = self.send(c)
        self.assertEqual(r.json()["status"], "queued")
        ob = m.OutboundMessage.objects.get(message_id=r.json()["id"])
        self.assertEqual((ob.status, ob.attempts), ("queued", 1))
        self.assertGreater(ob.next_attempt_at, timezone.now())
        m.OutboundMessage.objects.filter(id=ob.id).update(next_attempt_at=timezone.now() - timedelta(seconds=1))
        with mock.patch("crm.integrations.http.request", return_value={"messages": [{"id": "wamid.retry"}]}):
            self.assertEqual(messaging.process_due(), 1)
        ob.refresh_from_db()
        self.assertEqual((ob.status, ob.attempts), ("sent", 2))
        self.assertEqual(m.Message.objects.get(id=r.json()["id"]).status, "sent")

    def test_permanent_failure_and_attempt_budget(self):
        c = self.patient_conversation()
        with mock.patch("crm.integrations.http.request", side_effect=ProviderError("meta_131026", retryable=False, status=400)):
            r = self.send(c)
        self.assertEqual((r.json()["status"], r.json()["error"]), ("failed", "meta_131026"))
        # Retryable errors stop after max_attempts
        with mock.patch("crm.integrations.http.request", side_effect=ProviderError("network_error", retryable=True)):
            r2 = self.send(c, body="second")
            ob = m.OutboundMessage.objects.get(message_id=r2.json()["id"])
            for _ in range(ob.max_attempts):
                m.OutboundMessage.objects.filter(id=ob.id).update(next_attempt_at=timezone.now() - timedelta(seconds=1))
                messaging.process_due()
        ob.refresh_from_db()
        self.assertEqual((ob.status, ob.attempts), ("failed", ob.max_attempts))
        # Staff retry gets a fresh budget
        with mock.patch("crm.integrations.http.request", return_value={"messages": [{"id": "wamid.manual"}]}):
            rr = self.client_for(MANAGER).post(f"/api/messages/{r2.json()['id']}/retry/")
        self.assertEqual(rr.json()["status"], "sent")

    def test_duplicate_submission_sends_once(self):
        c = self.patient_conversation()
        with mock.patch("crm.integrations.http.request", return_value={"messages": [{"id": "wamid.once"}]}) as req:
            a = self.send(c, idempotencyKey="click-1")
            b = self.send(c, idempotencyKey="click-1")
        self.assertEqual(a.json()["id"], b.json()["id"])
        self.assertEqual(req.call_count, 1)

    def test_24_hour_window_requires_template(self):
        c = self.patient_conversation(inbound_minutes_ago=25 * 60)
        with mock.patch("crm.integrations.http.request") as req:
            r = self.send(c)
        self.assertEqual((r.status_code, r.json()["code"]), (409, "template_required"))
        req.assert_not_called()
        with mock.patch("crm.integrations.http.request", return_value={"messages": [{"id": "wamid.tpl"}]}) as req:
            r = self.send(c, template={"name": "appointment_reminder", "lang": "ar", "params": ["Sara"]})
        self.assertEqual(r.status_code, 201)
        self.assertEqual(req.call_args.kwargs["json_body"]["type"], "template")

    @override_settings(INTEGRATIONS=OFF, SIMULATE_CHANNELS=False)
    def test_unconnected_channel_refused_in_production(self):
        c = self.patient_conversation()
        r = self.send(c)
        self.assertEqual((r.status_code, r.json()["code"]), (409, "channel_not_connected"))

    @override_settings(INTEGRATIONS=OFF, SIMULATE_CHANNELS=True)
    def test_simulation_is_labelled(self):
        c = self.patient_conversation()
        with mock.patch("crm.integrations.http.request") as req:
            r = self.send(c)
        self.assertEqual(r.json()["status"], "simulated")
        req.assert_not_called()

    def test_status_endpoint_never_returns_secret_values(self):
        data = self.client_for(MANAGER).get("/api/integrations/").json()
        text = json.dumps(data)
        for secret in ("test-token", SECRET, "twilio-token", "verify-me"):
            self.assertNotIn(secret, text)
        wa = next(x for x in data["channels"] if x["channel"] == "whatsapp")
        self.assertEqual(wa["mode"], "live")


# ───────────────────────────── AI receptionist ─────────────────────────────
@override_settings(INTEGRATIONS=OFF, SIMULATE_CHANNELS=True, AI_PROVIDER="rules")
class ReceptionistTests(Base):
    def ask(self, c, text):
        m.Message.objects.create(conversation=c, direction="in", kind="message", author="contact", body=text, sent_at=timezone.now())
        return receptionist.suggest(c)

    def test_offers_only_genuinely_free_slots(self):
        c = self.patient_conversation()
        sg = self.ask(c, "I'd like to book a dental consultation")
        self.assertEqual(sg.action["type"], "book")
        self.assertTrue(sg.action["slots"])
        for s in sg.action["slots"]:
            doctor = m.Staff.objects.get(id=s["doctorId"])
            self.assertEqual(doctor.specialty, "dentistry")
            scheduling.validate_slot(doctor, s["branchId"], timezone.datetime.fromisoformat(s["startAt"]), s["durationMin"])  # raises if not bookable
            self.assertIn(receptionist.fmt_slot(s["startAt"], "en"), sg.text)

    def test_nothing_is_sent_or_booked_before_approval(self):
        c = self.patient_conversation()
        before_appts, before_out = m.Appointment.objects.count(), m.OutboundMessage.objects.count()
        sg = self.ask(c, "book a dental consultation please")
        self.assertEqual((sg.status, m.Appointment.objects.count(), m.OutboundMessage.objects.count()), ("pending", before_appts, before_out))
        c.refresh_from_db()
        self.assertEqual(c.state, "ai_pending")
        self.assertEqual(c.ai_draft["suggestionId"], sg.id)

    def test_approval_books_then_sends(self):
        c = self.patient_conversation()
        sg = self.ask(c, "book a dental consultation please")
        r = self.client_for(MANAGER).post(f"/api/ai-suggestions/{sg.id}/approve/", {"slotIndex": 0}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        appt = m.Appointment.objects.get(id=r.json()["appointmentId"])
        self.assertEqual((appt.patient_id, appt.start_at), (c.patient_id, timezone.datetime.fromisoformat(sg.action["slots"][0]["startAt"])))
        msg = m.Message.objects.get(id=r.json()["messageId"])
        self.assertTrue(msg.ai_assisted)
        self.assertIsNotNone(msg.approved_by_id)
        self.assertTrue(m.AuditLog.objects.filter(action="ai_reply_approved", object_id=sg.id).exists())
        # Second approval is refused
        self.assertEqual(self.client_for(MANAGER).post(f"/api/ai-suggestions/{sg.id}/approve/", {}, format="json").json()["code"], "suggestion_closed")

    def test_slot_taken_before_approval_is_a_conflict_and_nothing_is_sent(self):
        c = self.patient_conversation()
        sg = self.ask(c, "book a dental consultation please")
        s = sg.action["slots"][0]
        other = m.Patient.objects.filter(branch_id="br_nasr").exclude(id=c.patient_id).first()
        m.Appointment.objects.create(patient=other, doctor_id=s["doctorId"], service_id=s["serviceId"], branch_id=s["branchId"], start_at=timezone.datetime.fromisoformat(s["startAt"]), duration_min=s["durationMin"], status="confirmed")
        out_before = m.OutboundMessage.objects.count()
        r = self.client_for(MANAGER).post(f"/api/ai-suggestions/{sg.id}/approve/", {"slotIndex": 0}, format="json")
        self.assertEqual((r.status_code, r.json()["code"]), (409, "conflict"))
        self.assertEqual(m.OutboundMessage.objects.count(), out_before)
        sg.refresh_from_db()
        self.assertEqual(sg.status, "pending")  # staff can pick another slot

    def test_medical_questions_and_complaints_are_escalated(self):
        c = self.patient_conversation()
        sg = self.ask(c, "What antibiotic should I take for my tooth infection?")
        self.assertEqual((sg.intent, sg.action["type"]), ("medical_question", "handoff"))
        self.assertNotIn("antibiotic", sg.text.lower())
        sg2 = self.ask(c, "الدكتور كان مش محترم وعايز أعمل شكوى")
        self.assertEqual(sg2.intent, "complaint")
        sg3 = self.ask(c, "I have chest pain and can't breathe")
        self.assertEqual(sg3.intent, "emergency")
        self.assertIn("123", sg3.text)
        c.refresh_from_db()
        self.assertEqual(c.priority, "urgent")

    def test_prices_are_never_quoted(self):
        c = self.patient_conversation()
        sg = self.ask(c, "How much is teeth whitening?")
        self.assertEqual(sg.action, {"type": "handoff", "reason": "price_question"})

    def test_doctor_cannot_approve_and_other_branch_cannot_see(self):
        c = self.patient_conversation()
        sg = self.ask(c, "book a dental consultation")
        self.assertEqual(self.client_for(DOCTOR).post(f"/api/ai-suggestions/{sg.id}/approve/", {}, format="json").status_code, 403)
        self.assertEqual(self.client_for(RECEPTION_MAADI).post(f"/api/ai-suggestions/{sg.id}/approve/", {}, format="json").status_code, 403)

    def test_reject_and_dismiss(self):
        c = self.patient_conversation()
        sg = self.ask(c, "hello")
        self.assertEqual(self.client_for(MANAGER).post(f"/api/ai-suggestions/{sg.id}/reject/").status_code, 200)
        sg.refresh_from_db()
        self.assertEqual(sg.status, "rejected")

    @override_settings(AI_PROVIDER="claude")
    def test_model_cannot_offer_a_slot_we_did_not_compute(self):
        c = self.patient_conversation()
        with mock.patch("crm.ai.provider.provider_name", return_value="claude"), \
             mock.patch("crm.ai.provider.structured", return_value={"reply": "Come Friday at 3 AM!", "action": "offer_slots", "slot_ids": ["none"], "appointment_id": "none"}):
            sg = self.ask(c, "book a dental consultation")
        self.assertEqual(sg.provider, "rules")  # model output rejected → deterministic reply with real slots
        self.assertNotIn("3 AM", sg.text)
        self.assertTrue(m.AiRequestLog.objects.filter(feature="receptionist", status="rejected").exists())

    @override_settings(AI_PROVIDER="claude")
    def test_unsafe_model_wording_is_blocked(self):
        c = self.patient_conversation()
        with mock.patch("crm.ai.provider.provider_name", return_value="claude"), \
             mock.patch("crm.ai.provider.structured", return_value={"reply": "Take 500 mg of amoxicillin and you'll be fine.", "action": "none", "slot_ids": [], "appointment_id": "none"}):
            sg = self.ask(c, "hello, quick question about my visit")
        self.assertIn("unsafe_reply_blocked", sg.flags)
        self.assertNotIn("500", sg.text)

    @override_settings(AI_PROVIDER="claude")
    def test_model_outage_falls_back_to_rules(self):
        c = self.patient_conversation()
        with mock.patch("crm.ai.provider.provider_name", return_value="claude"), \
             mock.patch("crm.ai.provider.structured", side_effect=provider.AiUnavailable("network_error")):
            sg = self.ask(c, "book a dental consultation")
        self.assertEqual((sg.provider, sg.action["type"]), ("rules", "book"))

    def test_worker_creates_suggestion_from_inbound(self):
        with override_settings(INTEGRATIONS=LIVE):
            self.post_wa(wa_payload(msg_id="wamid.job", sender="201077770000", text="Are you open today?"))
        c = m.Conversation.objects.get(external_contact="201077770000")
        call_command("run_worker", "--once", stdout=io.StringIO())
        self.assertTrue(c.suggestions.filter(status="pending").exists())
        self.assertEqual(m.Job.objects.get(payload__conversationId=c.id).status, "done")


# ───────────────────────────── Assistant & analyst ─────────────────────────
@override_settings(AI_PROVIDER="rules")
class AssistantAnalystTests(Base):
    def test_assistant_classifies_and_prioritises(self):
        c = self.patient_conversation()
        m.Message.objects.create(conversation=c, direction="in", kind="message", author="contact", body="I want to cancel my appointment", sent_at=timezone.now())
        r = self.client_for(MANAGER).post(f"/api/conversations/{c.id}/ai/analyze/").json()
        self.assertEqual((r["category"], r["provider"]), ("cancel", "rules"))
        self.assertEqual(r["followUps"][0]["key"], "reschedule")

    def test_analyst_requires_manager(self):
        self.assertEqual(self.client_for(RECEPTION_MAADI).post("/api/ai/analyst/ask/", {"question": "no-shows?"}, format="json").status_code, 403)

    def test_money_questions_are_out_of_scope(self):
        r = self.client_for(OWNER).post("/api/ai/analyst/ask/", {"question": "What was our revenue last month?"}, format="json").json()
        self.assertEqual(r["query"], "out_of_scope")
        self.assertEqual(r["en"]["facts"], [])

    def test_answers_come_from_the_database_and_respect_branch(self):
        c = self.client_for(OWNER)
        all_ = c.post("/api/ai/analyst/ask/", {"question": "leads by source", "period": "12m"}, format="json").json()
        maadi = c.post("/api/ai/analyst/ask/?branchId=br_maadi", {"question": "leads by source", "period": "12m"}, format="json").json()
        since = timezone.now() - timedelta(days=365)
        self.assertEqual(sum(r["a"] for r in all_["en"]["chart"]["rows"]), m.Lead.objects.filter(created_at__gte=since).count())
        self.assertEqual(sum(r["a"] for r in maadi["en"]["chart"]["rows"]), m.Lead.objects.filter(created_at__gte=since, branch_id="br_maadi").count())
        self.assertIn("crm_lead", maadi["en"]["references"][0]["detail"])

    def test_model_numbers_must_exist_in_the_data(self):
        rows = [{"label": {"en": "whatsapp", "ar": "whatsapp"}, "a": 12, "b": 25.0}]
        self.assertTrue(analyst.numbers_backed(["WhatsApp brought 12 leads (25.0% converted)."], rows, 90))
        self.assertFalse(analyst.numbers_backed(["WhatsApp brought 340 leads."], rows, 90))

    def test_model_can_only_pick_catalog_queries(self):
        with mock.patch("crm.ai.provider.provider_name", return_value="claude"), \
             mock.patch("crm.ai.provider.structured", side_effect=[{"query": "no_show_by_doctor", "period": "90d"}, {"facts": ["Dr X has 99% no-shows"], "insights": [], "recommendations": [], "language": "en"}]):
            r = analyst.ask("who misses appointments?", staff=m.Staff.objects.get(id="st_owner"), branch_id=None)
        self.assertEqual(r["query"], "no_show_by_doctor")
        self.assertNotIn("99%", json.dumps(r["en"]))  # invented number rejected → template wording


# ─────────────────────────────── Automations ───────────────────────────────
@override_settings(INTEGRATIONS=OFF, SIMULATE_CHANNELS=True)
class AutomationEngineTests(Base):
    def make(self, actions):
        now = timezone.now()
        return m.Automation.objects.create(name="t", enabled=True, trigger={"type": "lead_created"}, actions=actions, created_at=now, updated_at=now)

    def test_duplicate_execution_is_prevented(self):
        a = self.make([{"type": "add_tag", "tag": "x-dedupe"}])
        lead = m.Lead.objects.first()
        first = automations.execute(a, automations.Subject(lead=lead), "event")
        second = automations.execute(a, automations.Subject(lead=lead), "schedule")
        self.assertIsNotNone(first)
        self.assertIsNone(second)
        self.assertEqual(m.AutomationRun.objects.filter(automation=a).count(), 1)

    def test_one_failing_action_does_not_block_the_others(self):
        a = self.make([{"type": "create_task", "title": "x", "assignee": "owner", "dueInHours": "soon"}, {"type": "add_tag", "tag": "still-runs"}, {"type": "exec", "code": "import os"}])
        lead = m.Lead.objects.filter(status="open").exclude(tasks__status="open").first()
        run = automations.execute(a, automations.Subject(lead=lead), "event")
        self.assertEqual([s["status"] for s in run.steps], ["failed", "done", "skipped"])
        self.assertEqual(run.steps[2]["detail"]["reason"], "unknown_action")
        self.assertEqual(run.status, "partial")
        lead.refresh_from_db()
        self.assertIn("still-runs", lead.tags)

    def test_send_message_goes_through_outbound_queue(self):
        a = self.make([{"type": "send_message", "channel": "whatsapp", "template": "follow_up"}])
        lead = m.Lead.objects.exclude(phone="").first()
        run = automations.execute(a, automations.Subject(lead=lead), "event")
        self.assertEqual(run.steps[0]["status"], "simulated")
        ob = m.OutboundMessage.objects.get(id=run.steps[0]["detail"]["outboundId"])
        self.assertEqual((ob.source, ob.payload["template"]["name"]), ("automation", "follow_up"))

    @override_settings(SIMULATE_CHANNELS=False)
    def test_unconnected_channel_fails_the_step_not_the_run(self):
        a = self.make([{"type": "send_message", "channel": "sms"}, {"type": "add_tag", "tag": "ok"}])
        run = automations.execute(a, automations.Subject(lead=m.Lead.objects.first()), "event")
        self.assertEqual(run.steps[0]["detail"]["reason"], "channel_not_connected")
        self.assertEqual(run.status, "partial")

    def test_transient_failures_are_retried(self):
        a = self.make([{"type": "add_tag", "tag": "retry-me"}])
        lead = m.Lead.objects.first()
        with mock.patch("crm.services.automations._action", side_effect=automations.Transient("provider_down")):
            run = automations.execute(a, automations.Subject(lead=lead), "event")
        self.assertEqual(run.status, "failed")
        self.assertIsNotNone(run.next_retry_at)
        m.AutomationRun.objects.filter(id=run.id).update(next_retry_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(automations.retry_due(), 1)
        run.refresh_from_db()
        self.assertEqual((run.status, run.attempts, run.next_retry_at), ("success", 2, None))


# ─────────────────────────────── Web chat ──────────────────────────────────
class WebChatTests(Base):
    def test_visitor_flow_and_token_protection(self):
        api = APIClient()
        token = api.post("/api/v1/webchat/start/", json.dumps({"name": "Visitor", "lang": "en"}), content_type="application/json").json()["token"]
        self.assertEqual(api.post("/api/v1/webchat/messages/", json.dumps({"token": token, "text": "Hi, are you open?"}), content_type="application/json").status_code, 201)
        c = m.Conversation.objects.get(channel="website", contact_name="Visitor")
        m.Message.objects.create(conversation=c, direction="out", kind="note", author="staff", body="internal note", sent_at=timezone.now())
        m.Message.objects.create(conversation=c, direction="out", kind="message", author="staff", body="queued reply", sent_at=timezone.now(), status="queued")
        seen = [x["text"] for x in api.get("/api/v1/webchat/messages/", {"token": token}).json()["messages"]]
        self.assertEqual(seen, ["Hi, are you open?"])  # no notes, no unsent replies
        self.assertEqual(api.get("/api/v1/webchat/messages/", {"token": token + "x"}).status_code, 403)
