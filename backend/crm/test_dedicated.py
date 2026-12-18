"""
Dedicated-deployment model (docs 24–27): findings F1, F2 and F9, plus customer-isolation
guarantees that the code must keep. One customer per deployment; nothing about a specific clinic
may be hardcoded; nothing from the demo may leak into a customer deployment.
"""
import json
import re
import tempfile
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core import mail
from django.test import Client, TestCase, override_settings
from rest_framework.test import APIClient

from . import models as m
from . import ops
from .management.commands import preflight
from .services import ai, clinic_settings
from .tests import MANAGER, OWNER, ApiTestCase

DEMO_NAMES = ("Cairo Medical Center", "مركز القاهرة الطبي", "Nasr City", "Sheikh Zayed", "Maadi", "cmc-eg.com")
PROD_SETTINGS = dict(
    DEBUG=False, SECRET_KEY="k" * 64, ALLOW_DEMO_DATA=False, SIMULATE_CHANNELS=False, PUBLIC_HOSTS=["app.clinic.example"],
    CSRF_TRUSTED_ORIGINS=["https://app.clinic.example"], FRONTEND_URL="https://app.clinic.example",
    CACHES={"default": {"BACKEND": "django.core.cache.backends.db.DatabaseCache", "LOCATION": "medmind_cache"}},
)


def set_profile(name_en: str, name_ar: str) -> None:
    cs = m.ClinicSettings.load()
    cs.config = {**(cs.config or {}), "profile": clinic_settings.validate("profile", {"name": {"en": name_en, "ar": name_ar}})}
    cs.save()


# ───────────── F1: demo shortcuts only where demo data is allowed ─────────────
class DemoUiFlagTests(TestCase):
    def test_app_config_is_public_and_says_demo_off_in_customer_deployments(self):
        with override_settings(ALLOW_DEMO_DATA=False):
            r = APIClient().get("/api/v1/app/config/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), {"demo": False})  # nothing else: no names, no release, no customer

    def test_app_config_says_demo_on_only_in_demo_environments(self):
        with override_settings(ALLOW_DEMO_DATA=True):
            self.assertEqual(APIClient().get("/api/v1/app/config/").json(), {"demo": True})

    def test_frontend_gates_every_demo_shortcut_on_the_flag(self):
        """Static check of the UI source: demo accounts, "reset demo data" and its roles row need `demo`."""
        root = Path(settings.BASE_DIR).parent / "src"
        if not root.is_dir():  # backend-only container image: the UI source is not shipped there
            self.skipTest("frontend source not available in this environment")
        login = (root / "features/auth/login-view.tsx").read_text(encoding="utf-8")
        self.assertIn("{!isMock && demo && (", login)
        sidebar = (root / "components/layout/sidebar.tsx").read_text(encoding="utf-8")
        self.assertIn("canResetDemo(currentUser?.role, demo)", sidebar)
        topbar = (root / "components/layout/topbar.tsx").read_text(encoding="utf-8")
        self.assertIn("canResetDemo(currentUser.role, demo)", topbar)
        roles = (root / "features/settings/settings-view.tsx").read_text(encoding="utf-8")
        self.assertIn('demo || row.action !== "resetDemo"', roles)


# ───────────── F2: replies speak with this deployment's identity ─────────────
@override_settings(ALLOW_DEMO_DATA=False)  # a customer deployment
class ClinicIdentityTests(TestCase):
    def setUp(self):
        self.br1 = m.Branch.objects.create(name_en="Dokki", name_ar="الدقي")
        self.br2 = m.Branch.objects.create(name_en="Zamalek", name_ar="الزمالك")
        owner = m.Staff.objects.create(role="owner", name_en="Hany", name_ar="هاني", email="owner@nile.example", branch=self.br1)
        user = get_user_model().objects.create_user("owner@nile.example", "owner@nile.example", "Nile-Owner-Pass-2027!")
        owner.user = user
        owner.save()
        self.client = APIClient()
        self.client.force_authenticate(user)

    def templates(self) -> dict:
        r = self.client.get("/api/v1/reply-templates/")
        self.assertEqual(r.status_code, 200)
        return {t["id"]: t["body"] for t in r.json()}

    def test_templates_use_the_clinic_profile_name(self):
        set_profile("Nile Dental", "نايل دنتال")
        t = self.templates()
        self.assertIn("Nile Dental", t["greeting"]["en"])
        self.assertIn("نايل دنتال", t["greeting"]["ar"])
        self.assertIn("{first}", t["greeting"]["en"])  # the composer fills the patient's name
        self.assertNotIn("{clinic}", t["greeting"]["en"])

    def test_branches_and_hours_come_from_this_deployment(self):
        hours = [{"weekday": d, "open": d != 5, "from": 9, "to": 17} for d in range(7)]  # Friday closed
        cs = m.ClinicSettings.load()
        cs.config = {"hours": clinic_settings.validate("hours", hours)}
        cs.save()
        body = self.templates()["branches"]
        self.assertIn("Dokki", body["en"])
        self.assertIn("Zamalek", body["en"])
        self.assertIn("9 AM–5 PM", body["en"])
        self.assertIn("closed Friday", body["en"])
        self.assertIn("الدقي", body["ar"])
        self.assertIn("الجمعة", body["ar"])

    def test_single_branch_and_unnamed_clinic_wording(self):
        self.br2.delete()
        t = self.templates()
        self.assertIn("our Dokki branch", t["branches"]["en"])
        self.assertIn("welcome to our clinic", t["greeting"]["en"])  # until Settings → Clinic profile is filled

    def test_no_demo_identity_anywhere_in_a_customer_deployment(self):
        set_profile("Nile Dental", "نايل دنتال")
        everything = str(self.templates())
        for name in DEMO_NAMES:
            self.assertNotIn(name, everything)

    def test_demo_name_fallback_only_in_demo_environments(self):
        self.assertEqual(ai.clinic_name()["en"], "our clinic")  # customer deployment, profile empty
        with override_settings(ALLOW_DEMO_DATA=True):
            self.assertEqual(ai.clinic_name()["en"], "Cairo Medical Center")  # read from the demo fixture data

    def test_backend_source_has_no_hardcoded_clinic_identity(self):
        """Only the demo fixture and the demo seed may know the demo clinic."""
        crm = Path(__file__).parent
        offenders = []
        for f in crm.rglob("*.py"):
            if f.name.startswith("test") or "migrations" in f.parts or f.name == "seed.py":
                continue
            text = f.read_text(encoding="utf-8")
            offenders += [f"{f.name}: {n}" for n in DEMO_NAMES if n in text]
        self.assertEqual(offenders, [])


class DemoSeedIdentityTests(ApiTestCase):
    def test_demo_keeps_its_name_through_data_not_code(self):
        self.assertEqual(ai.clinic_name()["en"], "Cairo Medical Center")
        greeting = next(t for t in self.client_for(MANAGER).get("/api/reply-templates/").json() if t["id"] == "greeting")
        self.assertIn("Cairo Medical Center", greeting["body"]["en"])


# ───────────── F9: deployment identity, alerts, backups ─────────────
class DeploymentIdentityTests(ApiTestCase):
    @override_settings(**PROD_SETTINGS, CUSTOMER="")
    def test_preflight_blocks_without_customer_identity(self):
        block, _ = preflight.problems()
        self.assertTrue(any(b.startswith("MEDMIND_CUSTOMER must name") for b in block))

    @override_settings(**PROD_SETTINGS, CUSTOMER="Nile Dental!")
    def test_preflight_blocks_invalid_slug(self):
        block, _ = preflight.problems()
        self.assertTrue(any("lowercase letters" in b for b in block))

    @override_settings(**PROD_SETTINGS, CUSTOMER="nile-dental")
    def test_valid_customer_passes(self):
        block, _ = preflight.problems()
        self.assertFalse(any("MEDMIND_CUSTOMER" in b for b in block))

    @override_settings(CUSTOMER="nile-dental")
    def test_status_names_the_customer_but_public_endpoints_do_not(self):
        self.assertEqual(self.client_for(OWNER).get("/api/v1/system/status/").json()["customer"], "nile-dental")
        anon = APIClient()
        for url in ("/api/v1/health/", "/api/v1/health/ready/", "/api/v1/app/config/"):
            self.assertNotIn("nile-dental", anon.get(url).content.decode())

    @override_settings(CUSTOMER="nile-dental", ADMINS=[("QNT", "ops@qnt.example")], EMAIL_SUBJECT_PREFIX="[MedMind nile-dental] ")
    def test_alert_subject_names_the_customer(self):
        ops._send("backups failing", "details")
        self.assertTrue(mail.outbox[0].subject.startswith("[MedMind nile-dental] "))

    def test_backup_of_another_customer_is_flagged_and_restore_test_is_reported(self):
        with tempfile.TemporaryDirectory() as d:
            Path(d, "db-20270101-0200.dump").write_bytes(b"x")
            Path(d, "db-20270101-0200.meta").write_text("customer=other-clinic\ndatabase=medmind\n", encoding="utf-8")
            Path(d, ".last-verify").write_text("at=2027-01-01T09:00:00+0200\nfile=db-20270101-0200.dump\nresult=ok\n", encoding="utf-8")
            with override_settings(BACKUP_DIR=d, CUSTOMER="nile-dental", BACKUP_MAX_AGE_HOURS=10**6):
                r = ops.check_backups()
                self.assertEqual((r["ok"], r["state"]), (False, "foreign"))
                self.assertEqual(r["lastVerify"]["result"], "ok")
                Path(d, "db-20270101-0200.meta").write_text("customer=nile-dental\n", encoding="utf-8")
                self.assertEqual(ops.check_backups()["state"], "fresh")


# ───────────── Isolation guarantees the architecture relies on ─────────────
class SingleCustomerSchemaTests(TestCase):
    def test_schema_has_no_tenant_columns(self):
        """ADR-002: isolation is one database per customer. A tenant column would mean SaaS crept in."""
        from django.apps import apps

        cols = {f.name for model in apps.get_app_config("crm").get_models() for f in model._meta.get_fields()}
        self.assertFalse(cols & {"tenant", "tenant_id", "customer", "customer_id", "organization", "organization_id", "clinic", "clinic_id"})

    def test_clinic_settings_is_a_singleton(self):
        a, b = m.ClinicSettings.load(), m.ClinicSettings.load()
        self.assertEqual((a.pk, b.pk, m.ClinicSettings.objects.count()), (1, 1, 1))

    def test_no_subscription_or_billing_models(self):
        from django.apps import apps

        names = {mdl.__name__.lower() for mdl in apps.get_app_config("crm").get_models()}
        self.assertFalse({n for n in names if re.search(r"subscription|billing|invoice|plan|tenant|payment", n)})


# ───────────── Security check found during validation: login CSRF ─────────────
class AnonymousAuthCsrfTests(TestCase):
    """Anonymous auth endpoints must require the CSRF token too (DRF only checks it for signed-in sessions)."""

    def setUp(self):
        self.c = Client(enforce_csrf_checks=True)

    def _post(self, path, token=None):
        headers = {"HTTP_X_CSRFTOKEN": token} if token else {}
        return self.c.post(path, data='{"email": "nobody@example.com", "password": "x"}', content_type="application/json", **headers)

    def test_login_and_reset_refused_without_csrf_token(self):
        for path in ("/api/v1/auth/login/", "/api/v1/auth/password/reset/", "/api/v1/auth/password/reset/confirm/"):
            r = self._post(path)
            self.assertEqual(r.status_code, 403, path)
            self.assertEqual(r.json()["code"], "forbidden", path)

    def test_login_works_normally_with_csrf_token(self):
        self.c.get("/api/v1/auth/csrf/")
        r = self._post("/api/v1/auth/login/", self.c.cookies["csrftoken"].value)
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["code"], "invalid_credentials")


# ───────────── Website live chat widget (embeddable on the clinic's own site) ─────────────
@override_settings(WEBCHAT_ALLOWED_ORIGINS=["https://www.nile-dental.example"])
class WebChatWidgetTests(TestCase):
    def test_widget_script_is_served_as_javascript(self):
        r = self.client.get("/api/v1/webchat/widget.js")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r["Content-Type"].startswith("application/javascript"))
        body = r.content.decode()
        self.assertIn("textContent", body)
        self.assertNotIn("innerHTML", body)  # visitor and staff text is never parsed as HTML

    def test_cors_only_for_the_clinic_website(self):
        ok = self.client.post("/api/v1/webchat/start/", '{"name": "Visitor", "lang": "ar"}', content_type="text/plain", HTTP_ORIGIN="https://www.nile-dental.example")
        self.assertEqual(ok.status_code, 201)
        self.assertEqual(ok["Access-Control-Allow-Origin"], "https://www.nile-dental.example")
        self.assertNotIn("Access-Control-Allow-Credentials", ok)
        other = self.client.post("/api/v1/webchat/start/", '{"name": "x"}', content_type="text/plain", HTTP_ORIGIN="https://evil.example")
        self.assertNotIn("Access-Control-Allow-Origin", other)

    def test_preflight_and_full_visitor_flow_from_text_plain(self):
        pre = self.client.options("/api/v1/webchat/messages/", HTTP_ORIGIN="https://www.nile-dental.example", HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST")
        self.assertEqual(pre.status_code, 204)
        self.assertEqual(pre["Access-Control-Allow-Origin"], "https://www.nile-dental.example")
        token = self.client.post("/api/v1/webchat/start/", '{"lang": "en"}', content_type="text/plain").json()["token"]
        sent = self.client.post("/api/v1/webchat/messages/", json.dumps({"token": token, "text": "Do you have a slot tomorrow?"}), content_type="text/plain")
        self.assertEqual(sent.status_code, 201)
        msgs = self.client.get("/api/v1/webchat/messages/", {"token": token}).json()["messages"]
        self.assertEqual([x["text"] for x in msgs], ["Do you have a slot tomorrow?"])

    def test_non_object_json_is_rejected(self):
        self.assertEqual(self.client.post("/api/v1/webchat/start/", "[1, 2]", content_type="text/plain").status_code, 400)
