"""
Operations: health checks, alerts, request timing and JSON logs (Prompt 04).

Nothing here logs request bodies, query strings, cookies, tokens or patient data.
"""
import json
import logging
import time
import uuid
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.core.cache import cache
from django.core.mail import mail_admins
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.utils import timezone

log = logging.getLogger("crm.ops")
perf = logging.getLogger("crm.perf")

HEARTBEAT_KEY = "medmind:worker:heartbeat"


# ── JSON logs ────────────────────────────────────────────────────────────
class JsonFormatter(logging.Formatter):
    """One JSON object per line, for log collectors (DJANGO_LOG_FORMAT=json)."""

    def format(self, record):
        out = {
            "ts": timezone.now().isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        for key in ("request_id", "path", "method", "status", "ms"):
            if hasattr(record, key):
                out[key] = getattr(record, key)
        if record.exc_info:
            out["exc"] = self.formatException(record.exc_info)
        return json.dumps(out, ensure_ascii=False)


# ── Request timing / request id ──────────────────────────────────────────
class RequestTimingMiddleware:
    """Adds X-Request-ID and logs slow or failing requests (path only, never the query string)."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        rid = request.headers.get("X-Request-ID", "")[:64] or uuid.uuid4().hex[:16]
        request.request_id = rid
        start = time.monotonic()
        response = self.get_response(request)
        ms = int((time.monotonic() - start) * 1000)
        response["X-Request-ID"] = rid
        extra = {"request_id": rid, "path": request.path[:200], "method": request.method, "status": response.status_code, "ms": ms}
        if response.status_code >= 500:
            perf.warning("request failed %s %s %s %sms", request.method, request.path[:200], response.status_code, ms, extra=extra)
        elif ms >= settings.SLOW_REQUEST_MS:
            perf.warning("slow request %s %s %sms", request.method, request.path[:200], ms, extra=extra)
        return response


# ── Health checks ────────────────────────────────────────────────────────
def check_database() -> dict:
    try:
        start = time.monotonic()
        with connection.cursor() as cur:
            cur.execute("SELECT 1")
            cur.fetchone()
        return {"ok": True, "ms": int((time.monotonic() - start) * 1000), "engine": connection.vendor}
    except Exception as e:  # pragma: no cover - exercised with a mock
        return {"ok": False, "error": type(e).__name__}


def check_migrations() -> dict:
    try:
        executor = MigrationExecutor(connection)
        pending = executor.migration_plan(executor.loader.graph.leaf_nodes())
        return {"ok": not pending, "pending": len(pending)}
    except Exception as e:
        return {"ok": False, "error": type(e).__name__}


def check_cache() -> dict:
    try:
        key = f"medmind:health:{uuid.uuid4().hex[:8]}"
        cache.set(key, "1", 10)
        ok = cache.get(key) == "1"
        cache.delete(key)
        return {"ok": ok, "backend": settings.CACHES["default"]["BACKEND"].rsplit(".", 1)[-1]}
    except Exception as e:
        return {"ok": False, "error": type(e).__name__}


def worker_heartbeat() -> None:
    cache.set(HEARTBEAT_KEY, timezone.now().isoformat(), 3600)


def check_worker() -> dict:
    """Shared caches only: with the per-process LocMem cache (development) the web process can't see the worker."""
    if "LocMemCache" in settings.CACHES["default"]["BACKEND"]:
        return {"ok": True, "state": "unknown", "note": "per-process cache"}
    beat = cache.get(HEARTBEAT_KEY)
    if not beat:
        return {"ok": False, "state": "never_seen"}
    age = (timezone.now() - timezone.datetime.fromisoformat(beat)).total_seconds()
    return {"ok": age <= settings.WORKER_STALE_SECONDS, "state": "running" if age <= settings.WORKER_STALE_SECONDS else "stale", "lastSeenSeconds": int(age)}


def check_backups() -> dict:
    """Newest file in MEDMIND_BACKUP_DIR (mounted read-only into the backend). Not configured → not checked."""
    folder = settings.BACKUP_DIR
    if not folder:
        return {"ok": True, "state": "not_configured"}
    p = Path(folder)
    files = list(p.glob("db-*.dump")) if p.is_dir() else []
    if not files:
        return {"ok": False, "state": "no_backups"}
    newest = max(files, key=lambda f: f.stat().st_mtime)
    age_h = (time.time() - newest.stat().st_mtime) / 3600
    out = {"ok": age_h <= settings.BACKUP_MAX_AGE_HOURS, "state": "fresh" if age_h <= settings.BACKUP_MAX_AGE_HOURS else "stale", "ageHours": round(age_h, 1), "count": len(files)}
    # Backups are labelled with the customer they belong to (backup.sh writes db-*.meta)
    meta = _read_meta(newest.with_suffix(".meta"))
    if meta.get("customer") and settings.CUSTOMER and meta["customer"] != settings.CUSTOMER:
        out.update(ok=False, state="foreign")  # someone mounted another customer's backups here
    # Last recovery test (verify-restore.sh writes .last-verify)
    verify = _read_meta(p / ".last-verify")
    if verify.get("at"):
        out["lastVerify"] = {"at": verify["at"], "result": verify.get("result", ""), "file": verify.get("file", "")}
    return out


def _read_meta(path: Path) -> dict:
    """key=value lines written by the backup scripts (no secrets in them)."""
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return {}
    return {k.strip(): v.strip() for k, _, v in (ln.partition("=") for ln in lines) if k.strip()}


def check_queues() -> dict:
    from crm import models as m

    now = timezone.now()
    backlog = m.OutboundMessage.objects.filter(status__in=("queued", "sending"), next_attempt_at__lte=now - timedelta(minutes=15)).count()
    failed_24h = m.OutboundMessage.objects.filter(status="failed", updated_at__gte=now - timedelta(hours=24)).count()
    jobs_failed = m.Job.objects.filter(status="failed", run_after__gte=now - timedelta(hours=24)).count()
    auto_failed = m.AutomationRun.objects.filter(status="failed", at__gte=now - timedelta(hours=24)).count()
    webhook_failed = m.WebhookEvent.objects.filter(status="failed", received_at__gte=now - timedelta(hours=24)).count()
    ai_errors = m.AiRequestLog.objects.filter(status="error", at__gte=now - timedelta(hours=24)).count()
    return {
        "ok": backlog <= settings.ALERT_OUTBOUND_BACKLOG,
        "outboundBacklog": backlog,
        "outboundFailed24h": failed_24h,
        "jobsFailed24h": jobs_failed,
        "automationFailed24h": auto_failed,
        "webhookFailed24h": webhook_failed,
        "aiErrors24h": ai_errors,
    }


def check_integrations() -> dict:
    from crm import integrations

    rows = integrations.all_status()
    broken = [r["channel"] for r in rows if r["mode"] == "live" and r.get("lastCheck") and not r["lastCheck"].get("ok")]
    return {"ok": not broken, "failing": broken, "live": [r["channel"] for r in rows if r["mode"] == "live"]}


CRITICAL = ("database", "migrations", "cache")


def readiness() -> dict:
    checks = {"database": check_database()}
    if checks["database"]["ok"]:
        checks["migrations"] = check_migrations()
    checks["cache"] = check_cache()
    return {"ok": all(c["ok"] for c in checks.values()), "checks": checks}


def full_status() -> dict:
    base = readiness()
    checks = dict(base["checks"])
    if checks["database"]["ok"]:
        checks["queues"] = check_queues()
        checks["integrations"] = check_integrations()
    checks["worker"] = check_worker()
    checks["backups"] = check_backups()
    return {"ok": all(c["ok"] for c in checks.values()), "customer": settings.CUSTOMER, "release": settings.RELEASE, "at": timezone.now().isoformat(), "checks": checks}


# ── Alerts ───────────────────────────────────────────────────────────────
ALERT_KEY = "medmind:alerts:last"


def alert_if_needed() -> list[str]:
    """
    Runs the full status and e-mails ADMINS when a check turns bad (and once when it recovers).
    State lives in the cache, so a failing check alerts once, not every pass.
    """
    status = full_status()
    failing = sorted(name for name, c in status["checks"].items() if not c["ok"])
    previous = cache.get(ALERT_KEY)
    previous = set(previous) if previous is not None else set()
    new, recovered = set(failing) - previous, previous - set(failing)
    cache.set(ALERT_KEY, failing, None)
    if new:
        lines = [f"{name}: {json.dumps(status['checks'][name])}" for name in sorted(new)]
        log.error("health alert: %s failing", ", ".join(sorted(new)))
        _send(f"ALERT {', '.join(sorted(new))} failing", "\n".join(lines))
    if recovered:
        log.warning("health recovered: %s", ", ".join(sorted(recovered)))
        _send(f"Recovered: {', '.join(sorted(recovered))}", "These checks are healthy again.")
    return failing


def _send(subject: str, text: str) -> None:
    if not settings.ADMINS:
        return
    try:
        mail_admins(f"{settings.RELEASE}: {subject}", text, fail_silently=False)  # prefix "[MedMind <customer>]" from EMAIL_SUBJECT_PREFIX
    except Exception as e:
        log.error("alert e-mail failed: %s", type(e).__name__)
