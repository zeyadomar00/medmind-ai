"""
MedMind AI — Django settings.

Development defaults: SQLite, session auth, the Next.js dev server proxies
/api/* here (same origin, so no CORS). Override with environment variables
in production.
"""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_env_file(path: Path) -> None:
    """Read KEY=VALUE lines from backend/.env. Real environment variables always win."""
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_env_file(BASE_DIR / ".env")


def _load_secret_files() -> None:
    """FOO_FILE=/run/secrets/foo → FOO (Docker secrets). Works for every process, incl. health checks."""
    for key, path in list(os.environ.items()):
        if key.endswith("_FILE") and key[:-5] and not os.environ.get(key[:-5]) and os.path.isfile(path):
            with open(path, encoding="utf-8") as fh:
                os.environ[key[:-5]] = fh.read().strip()


_load_secret_files()

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "dev-only-insecure-key-change-me")
DEBUG = os.environ.get("DJANGO_DEBUG", "1") == "1"
PUBLIC_HOSTS = [h.strip() for h in os.environ.get("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",") if h.strip()]
# Names used only inside the container network (health checks, service-to-service). The public
# proxy forwards only requests for the real domain, so these are not reachable from outside.
INTERNAL_HOSTS = [h for h in os.environ.get("DJANGO_INTERNAL_HOSTS", "localhost,127.0.0.1,backend").split(",") if h]
ALLOWED_HOSTS = list(dict.fromkeys(PUBLIC_HOSTS + INTERNAL_HOSTS))

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "crm",
]

MIDDLEWARE = [
    "crm.ops.RequestTimingMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

def _database_from_url(url: str) -> dict:
    """
    DATABASE_URL=postgres://USER:PASSWORD@HOST:5432/NAME?sslmode=require
    Empty / unset → the local SQLite file (development and tests only).
    """
    from urllib.parse import parse_qs, unquote, urlparse

    if not url:
        return {"ENGINE": "django.db.backends.sqlite3", "NAME": BASE_DIR / "db.sqlite3"}
    u = urlparse(url)
    if u.scheme not in ("postgres", "postgresql", "pgsql"):
        raise ValueError("DATABASE_URL must start with postgres:// (or be empty for SQLite)")
    options = {k: v[-1] for k, v in parse_qs(u.query).items()}
    return {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": unquote(u.path.lstrip("/")),
        "USER": unquote(u.username or ""),
        "PASSWORD": unquote(u.password or ""),
        "HOST": u.hostname or "",
        "PORT": str(u.port or ""),
        "OPTIONS": options,
        # Persistent connections; health checks drop dead ones after a DB restart
        "CONN_MAX_AGE": int(os.environ.get("DJANGO_DB_CONN_MAX_AGE", "60")),
        "CONN_HEALTH_CHECKS": True,
    }


DATABASES = {"default": _database_from_url(os.environ.get("DATABASE_URL", "").strip())}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
# The clinic runs on Cairo time — "today", weekdays and opening hours use it
TIME_ZONE = "Africa/Cairo"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
# collectstatic target (Django admin assets), served by the reverse proxy in production
STATIC_ROOT = Path(os.environ.get("DJANGO_STATIC_ROOT", str(BASE_DIR / "staticfiles")))
# Uploaded files (persistent volume in production). Patient documents are metadata-only today.
MEDIA_ROOT = Path(os.environ.get("DJANGO_MEDIA_ROOT", str(BASE_DIR / "media")))
MEDIA_URL = "media/"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Requests arrive through the Next.js proxy (same origin)
CSRF_TRUSTED_ORIGINS = os.environ.get("DJANGO_CSRF_TRUSTED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000,http://localhost:3001,http://127.0.0.1:3001").split(",")
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_HTTPONLY = False  # the SPA reads it to send X-CSRFToken
# Sessions: HttpOnly cookie (Django default). The lifetime is an *idle* timeout —
# every request renews it, so an unattended screen signs out after this long.
SESSION_COOKIE_AGE = int(os.environ.get("DJANGO_SESSION_IDLE_SECONDS", str(60 * 60 * 8)))
SESSION_SAVE_EVERY_REQUEST = True
SESSION_COOKIE_HTTPONLY = True

# No CORS: the browser only ever talks to the Next.js origin, which proxies /api/*.
# Do NOT add django-cors-headers unless a separate origin genuinely needs the API.

# Brute-force protection: failed logins per e-mail within the window → temporary lockout
LOGIN_LOCKOUT_ATTEMPTS = int(os.environ.get("MEDMIND_LOGIN_LOCKOUT_ATTEMPTS", "5"))
LOGIN_LOCKOUT_MINUTES = int(os.environ.get("MEDMIND_LOGIN_LOCKOUT_MINUTES", "15"))

# Password reset / invite e-mails. Dev prints them to the runserver console.
EMAIL_BACKEND = os.environ.get("DJANGO_EMAIL_BACKEND", "django.core.mail.backends.console.EmailBackend")
EMAIL_HOST = os.environ.get("DJANGO_EMAIL_HOST", "localhost")
EMAIL_PORT = int(os.environ.get("DJANGO_EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.environ.get("DJANGO_EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.environ.get("DJANGO_EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = os.environ.get("DJANGO_EMAIL_USE_TLS", "1") == "1"
DEFAULT_FROM_EMAIL = os.environ.get("DJANGO_DEFAULT_FROM_EMAIL", "MedMind AI <no-reply@localhost>")
PASSWORD_RESET_TIMEOUT = int(os.environ.get("DJANGO_PASSWORD_RESET_TIMEOUT", str(60 * 60 * 24)))
# Public URL of the web app, used in reset / invite links
FRONTEND_URL = os.environ.get("MEDMIND_FRONTEND_URL", "http://localhost:3000").rstrip("/")

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["crm.api.auth.SessionAuth"],
    "DEFAULT_PERMISSION_CLASSES": ["crm.api.auth.IsStaff"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "EXCEPTION_HANDLER": "crm.api.errors.exception_handler",
    "UNAUTHENTICATED_USER": "django.contrib.auth.models.AnonymousUser",
    # Rate limits (per signed-in user / per IP). Scoped limits protect auth endpoints.
    "DEFAULT_THROTTLE_CLASSES": ["rest_framework.throttling.UserRateThrottle", "rest_framework.throttling.AnonRateThrottle"],
    "DEFAULT_THROTTLE_RATES": {
        "user": os.environ.get("MEDMIND_RATE_USER", "1200/min"),
        "anon": os.environ.get("MEDMIND_RATE_ANON", "120/min"),
        "login": os.environ.get("MEDMIND_RATE_LOGIN", "20/min"),
        "password_reset": os.environ.get("MEDMIND_RATE_PASSWORD_RESET", "5/hour"),
    },
}
# Throttle counters live in the cache. LocMem is per process — use a shared cache
# (Redis/Memcached or django DatabaseCache) when running several workers.
CACHES = {"default": {"BACKEND": os.environ.get("DJANGO_CACHE_BACKEND", "django.core.cache.backends.locmem.LocMemCache"), "LOCATION": os.environ.get("DJANGO_CACHE_LOCATION", "medmind")}}

# Demo data may only be (re)loaded on development machines
ALLOW_DEMO_DATA = os.environ.get("MEDMIND_ALLOW_DEMO_DATA", "1" if DEBUG else "0") == "1"

# Patient documents (metadata today; file storage arrives with object storage)
DOCUMENT_MAX_KB = int(os.environ.get("MEDMIND_DOCUMENT_MAX_KB", str(20 * 1024)))
DOCUMENT_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png", ".webp", ".heic", ".dcm"}

# ---------------------------------------------------------------------------
# Integrations (Prompt 03). Every credential comes from the environment; a
# channel is live only when all of its variables are set. Never commit values.
# ---------------------------------------------------------------------------
def _env(name, default=""):
    return os.environ.get(name, default).strip()


META_GRAPH_VERSION = _env("META_GRAPH_VERSION", "v21.0")  # set to the version shown in your Meta app
INTEGRATIONS = {
    "whatsapp": {
        "access_token": _env("WHATSAPP_ACCESS_TOKEN"),
        "phone_number_id": _env("WHATSAPP_PHONE_NUMBER_ID"),
        "business_account_id": _env("WHATSAPP_BUSINESS_ACCOUNT_ID"),
        "app_secret": _env("META_APP_SECRET"),
        "verify_token": _env("META_WEBHOOK_VERIFY_TOKEN"),
    },
    "messenger": {
        "access_token": _env("MESSENGER_PAGE_ACCESS_TOKEN"),
        "page_id": _env("MESSENGER_PAGE_ID"),
        "app_secret": _env("META_APP_SECRET"),
        "verify_token": _env("META_WEBHOOK_VERIFY_TOKEN"),
    },
    "instagram": {
        "access_token": _env("INSTAGRAM_ACCESS_TOKEN"),
        "account_id": _env("INSTAGRAM_ACCOUNT_ID"),
        "app_secret": _env("META_APP_SECRET"),
        "verify_token": _env("META_WEBHOOK_VERIFY_TOKEN"),
    },
    "sms": {
        "account_sid": _env("TWILIO_ACCOUNT_SID"),
        "auth_token": _env("TWILIO_AUTH_TOKEN"),
        "from_number": _env("TWILIO_FROM_NUMBER"),
    },
    "email": {
        # Uses Django's e-mail settings above; turned on explicitly so the console backend never "sends" to patients
        "enabled": _env("MEDMIND_EMAIL_CHANNEL", "0") == "1",
    },
}
# Public HTTPS address of this backend — used for webhook signatures (Twilio) and status callbacks
PUBLIC_BASE_URL = _env("MEDMIND_PUBLIC_BASE_URL").rstrip("/")
# Website live chat: the clinic's own website origins allowed to embed the widget (CORS on /webchat/* only).
# Exact origins, comma-separated, e.g. "https://www.niledental.com,https://niledental.com". Empty = same origin only.
WEBCHAT_ALLOWED_ORIGINS = [o.strip().rstrip("/") for o in _env("MEDMIND_WEBCHAT_ORIGINS").split(",") if o.strip()]
# Branch that receives conversations from unknown contacts (default: first branch)
INBOUND_BRANCH_ID = _env("MEDMIND_INBOUND_BRANCH_ID")
# Channels without credentials: simulate delivery (development/demo) or refuse to send (production)
SIMULATE_CHANNELS = _env("MEDMIND_SIMULATE_CHANNELS", "1" if ALLOW_DEMO_DATA else "0") == "1"
INTEGRATION_HTTP_TIMEOUT = float(_env("MEDMIND_INTEGRATION_TIMEOUT", "15"))
OUTBOUND_MAX_ATTEMPTS = int(_env("MEDMIND_OUTBOUND_MAX_ATTEMPTS", "5"))
WEBHOOK_RATE_PER_MIN = int(_env("MEDMIND_WEBHOOK_RATE_PER_MIN", "600"))

# AI. "rules" (default) needs nothing; "claude" uses the official `anthropic` SDK
# (requirements-ai.txt) with credentials from ANTHROPIC_API_KEY. The model never
# sees credentials, never runs SQL and never sends a message by itself.
AI_PROVIDER = _env("MEDMIND_AI_PROVIDER", "rules")
AI_MODEL = _env("MEDMIND_AI_MODEL", "claude-opus-5-5")
AI_TIMEOUT = float(_env("MEDMIND_AI_TIMEOUT", "60"))
AI_MAX_RETRIES = int(_env("MEDMIND_AI_MAX_RETRIES", "2"))

DEMO_PASSWORD = os.environ.get("MEDMIND_DEMO_PASSWORD", "MedMind-Demo-2026")

# ── Logging ──────────────────────────────────────────────────────────────
# Console logging (picked up by any process manager / container runtime).
# API bugs are logged by crm.api.errors with their traceback; request errors by Django.
LOG_LEVEL = os.environ.get("DJANGO_LOG_LEVEL", "INFO")
# DJANGO_LOG_FORMAT=json → one JSON object per line (for log collectors)
LOG_FORMAT = os.environ.get("DJANGO_LOG_FORMAT", "plain")
# Release label shown in health checks, logs and alerts (set by the deploy, e.g. the git commit)
RELEASE = os.environ.get("MEDMIND_RELEASE", "dev")[:40]
# Dedicated-deployment identity (docs 24): one customer (clinic or clinic group) per deployment.
# A short slug assigned by QNT, e.g. "nile-dental". Labels alerts, backups and the deployment register;
# never shown to anonymous callers. Required in production (preflight blocks without it).
CUSTOMER = os.environ.get("MEDMIND_CUSTOMER", "").strip().lower()
CUSTOMER_SLUG_RE = r"^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$"
EMAIL_SUBJECT_PREFIX = f"[MedMind {CUSTOMER or 'dev'}] "
# Alerts: "Name <email>,Name2 <email2>" or plain e-mails. Server errors and failing health checks are e-mailed here.
ADMINS = [(a.split("<")[0].strip() or a.strip(), a.split("<")[-1].rstrip(">").strip()) for a in os.environ.get("MEDMIND_ADMINS", "").split(",") if a.strip()]
SERVER_EMAIL = os.environ.get("DJANGO_SERVER_EMAIL", os.environ.get("DJANGO_DEFAULT_FROM_EMAIL", "medmind@localhost"))
SLOW_REQUEST_MS = int(os.environ.get("MEDMIND_SLOW_REQUEST_MS", "1500"))
WORKER_STALE_SECONDS = int(os.environ.get("MEDMIND_WORKER_STALE_SECONDS", "180"))
ALERT_OUTBOUND_BACKLOG = int(os.environ.get("MEDMIND_ALERT_OUTBOUND_BACKLOG", "20"))
# Backups folder as seen by the backend (read-only mount) and the freshness limit for alerts
BACKUP_DIR = os.environ.get("MEDMIND_BACKUP_DIR", "")
BACKUP_MAX_AGE_HOURS = float(os.environ.get("MEDMIND_BACKUP_MAX_AGE_HOURS", "26"))
_alert_handlers = ["console", "mail_admins"] if ADMINS else ["console"]
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "plain": {"format": "{asctime} {levelname} {name}: {message}", "style": "{"},
        "json": {"()": "crm.ops.JsonFormatter"},
    },
    "filters": {"require_debug_false": {"()": "django.utils.log.RequireDebugFalse"}},
    "handlers": {
        "console": {"class": "logging.StreamHandler", "formatter": "json" if LOG_FORMAT == "json" else "plain"},
        # E-mails a server error to ADMINS (production only); the traceback has no request body
        "mail_admins": {"class": "django.utils.log.AdminEmailHandler", "level": "ERROR", "filters": ["require_debug_false"], "include_html": False},
    },
    "root": {"handlers": ["console"], "level": "WARNING"},
    "loggers": {
        "django.request": {"handlers": _alert_handlers, "level": "ERROR", "propagate": False},
        "crm.api": {"handlers": _alert_handlers, "level": LOG_LEVEL, "propagate": False},
        "crm": {"handlers": ["console"], "level": LOG_LEVEL, "propagate": False},
    },
}

# ── Production safety (only when DJANGO_DEBUG=0) ─────────────────────────
# Development keeps working exactly as before. With debug off, refuse to start
# on the shared dev secret and send cookies over HTTPS only. HSTS and the HTTPS
# redirect depend on the hosting setup, so they are opt-in via environment.
if not DEBUG:
    from django.core.exceptions import ImproperlyConfigured

    if SECRET_KEY.startswith("dev-only") or len(SECRET_KEY) < 50:
        raise ImproperlyConfigured("Set DJANGO_SECRET_KEY to a long random value before running with DJANGO_DEBUG=0.")
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_CONTENT_TYPE_NOSNIFF = True
    SECURE_REFERRER_POLICY = "same-origin"
    SECURE_SSL_REDIRECT = os.environ.get("DJANGO_SECURE_SSL_REDIRECT", "0") == "1"
    SECURE_HSTS_SECONDS = int(os.environ.get("DJANGO_HSTS_SECONDS", "0"))
    if os.environ.get("DJANGO_BEHIND_HTTPS_PROXY", "0") == "1":
        SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
