"""
Production configuration check — run before every deploy (CI and the deploy script do).

    python manage.py preflight            # exits 1 when a blocking problem is found

Reports variable NAMES and problems only, never values.
"""
import re

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from crm import ops


def problems() -> tuple[list[str], list[str]]:
    block, warn = [], []
    if settings.DEBUG:
        block.append("DJANGO_DEBUG must be 0")
    if settings.SECRET_KEY.startswith("dev-only") or len(settings.SECRET_KEY) < 50:
        block.append("DJANGO_SECRET_KEY must be a long random value")
    if settings.DATABASES["default"]["ENGINE"].endswith("sqlite3"):
        block.append("DATABASE_URL must point to PostgreSQL")
    if not settings.CUSTOMER:
        block.append("MEDMIND_CUSTOMER must name this customer deployment (a slug like nile-dental, docs 24 §4)")
    elif not re.match(settings.CUSTOMER_SLUG_RE, settings.CUSTOMER):
        block.append("MEDMIND_CUSTOMER must be lowercase letters, digits and dashes (max 40)")
    if settings.ALLOW_DEMO_DATA:
        block.append("MEDMIND_ALLOW_DEMO_DATA must be 0 (demo data stays out of real clinics)")
    if settings.SIMULATE_CHANNELS:
        block.append("MEDMIND_SIMULATE_CHANNELS must be 0 (no simulated sends in production)")
    public = getattr(settings, "PUBLIC_HOSTS", settings.ALLOWED_HOSTS)
    if any(h in ("*", "") for h in public) or set(public) <= {"localhost", "127.0.0.1"}:
        block.append("DJANGO_ALLOWED_HOSTS must list the real domain")
    if not all(o.startswith("https://") for o in settings.CSRF_TRUSTED_ORIGINS):
        block.append("DJANGO_CSRF_TRUSTED_ORIGINS must use https:// origins only")
    if not settings.FRONTEND_URL.startswith("https://"):
        block.append("MEDMIND_FRONTEND_URL must be the https:// address of the app")
    if "LocMemCache" in settings.CACHES["default"]["BACKEND"]:
        block.append("DJANGO_CACHE_BACKEND must be shared (DatabaseCache or Redis) — lockouts and rate limits are per process otherwise")
    if "console" in settings.EMAIL_BACKEND or "locmem" in settings.EMAIL_BACKEND:
        warn.append("DJANGO_EMAIL_BACKEND prints e-mails — invites, password resets and alerts won't be delivered")
    if not settings.ADMINS:
        warn.append("MEDMIND_ADMINS is empty — nobody receives error and health alerts")
    if not getattr(settings, "SECURE_PROXY_SSL_HEADER", None):
        warn.append("DJANGO_BEHIND_HTTPS_PROXY=1 is expected behind the bundled reverse proxy")
    if getattr(settings, "SECURE_HSTS_SECONDS", 0) <= 0:
        warn.append("DJANGO_HSTS_SECONDS is 0 — enable HSTS once HTTPS works on the final domain")
    if not settings.BACKUP_DIR:
        warn.append("MEDMIND_BACKUP_DIR is empty — backup freshness isn't monitored")
    if settings.RELEASE == "dev":
        warn.append("MEDMIND_RELEASE is not set")
    return block, warn


class Command(BaseCommand):
    help = "Check production settings and service health before a deploy."

    def add_arguments(self, p):
        p.add_argument("--skip-services", action="store_true", help="configuration only (no database/cache checks)")

    def handle(self, *args, **o):
        block, warn = problems()
        if not o["skip_services"]:
            r = ops.readiness()
            for name, c in r["checks"].items():
                if not c["ok"]:
                    block.append(f"{name} check failed: {c}")
        for w in warn:
            self.stdout.write(self.style.WARNING(f"WARN  {w}"))
        for b in block:
            self.stdout.write(self.style.ERROR(f"BLOCK {b}"))
        if block:
            raise CommandError(f"{len(block)} blocking problem(s).")
        self.stdout.write(self.style.SUCCESS(f"preflight ok ({len(warn)} warning(s))"))
