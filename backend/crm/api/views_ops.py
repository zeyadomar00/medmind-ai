"""
Operations endpoints (Prompt 04).

    GET  /health/          liveness — process is up (no database, no auth). For container health checks.
    GET  /app/config/      public UI flags for this deployment (demo mode on/off). No data.
    GET  /health/ready/    readiness — database, migrations, cache. 503 when not ready. No auth, no details.
    GET  /system/status/   full status for owners/managers: queues, worker, backups, integrations, release.
    POST /client-errors/   the web app reports a browser error (rate limited, truncated, no personal data kept).
"""
import logging
from urllib.parse import urlsplit

from django.conf import settings
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .. import ops
from .auth import MANAGERS, require_roles
from .views_integrations import _rate_ok

client_log = logging.getLogger("crm.client")


@require_GET
def health(request):
    return JsonResponse({"ok": True, "release": settings.RELEASE})


@require_GET
def app_config(request):
    """What the UI may show before sign-in. Demo shortcuts (demo accounts, "reset demo data")
    appear only where demo data is allowed: never in a customer deployment (preflight blocks it)."""
    return JsonResponse({"demo": bool(settings.ALLOW_DEMO_DATA)})


@require_GET
def ready(request):
    result = ops.readiness()
    # Only names and booleans: no engine, host or error details to anonymous callers
    return JsonResponse({"ok": result["ok"], "checks": {k: v["ok"] for k, v in result["checks"].items()}}, status=200 if result["ok"] else 503)


@api_view(["GET"])
@require_roles(*MANAGERS)
def system_status(request):
    return Response(ops.full_status())


def _clip(value, n: int) -> str:
    return str(value or "")[:n].replace("\n", " ").replace("\r", " ")


@csrf_exempt  # may fire before login / after the session expired; nothing is changed server-side
@require_POST
def client_errors(request):
    import json

    if not _rate_ok(request, "client-errors", 30):
        return JsonResponse({"ok": False}, status=429)
    try:
        data = json.loads(request.body[:8192] or b"{}")
    except ValueError:
        return JsonResponse({"ok": False}, status=400)
    if not isinstance(data, dict):
        return JsonResponse({"ok": False}, status=400)
    # Path only — query strings and fragments can carry ids, names or tokens
    page = urlsplit(_clip(data.get("url"), 300)).path[:200]
    client_log.error(
        "client error kind=%s page=%s release=%s message=%s at=%s",
        _clip(data.get("kind"), 20) or "error",
        page,
        _clip(data.get("release"), 40),
        _clip(data.get("message"), 300),
        _clip(data.get("source"), 200),
    )
    return JsonResponse({"ok": True}, status=202)
