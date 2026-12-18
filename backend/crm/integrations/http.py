"""
Minimal HTTP client for provider REST APIs (standard library only — no new dependency).

Maps transport and HTTP failures to ProviderError with a `retryable` flag:
network errors, timeouts, 408, 429 and 5xx are retryable; other 4xx are not.
Never logs request bodies, tokens or response bodies (they can contain patient data).
"""
from __future__ import annotations

import base64
import json
import socket
import urllib.error
import urllib.parse
import urllib.request

from django.conf import settings

from .base import ProviderError, log

RETRYABLE_STATUS = {408, 425, 429, 500, 502, 503, 504}


def _open(req: urllib.request.Request, timeout: float):
    """Seam for tests: patch `crm.integrations.http._open`."""
    return urllib.request.urlopen(req, timeout=timeout)


def request(method: str, url: str, *, bearer: str = "", basic: tuple[str, str] | None = None, json_body=None, form: dict | None = None, raw: bool = False):
    headers = {"Accept": "application/json", "User-Agent": "MedMind-CRM/1.0"}
    data = None
    if bearer:
        headers["Authorization"] = f"Bearer {bearer}"
    if basic:
        headers["Authorization"] = "Basic " + base64.b64encode(f"{basic[0]}:{basic[1]}".encode()).decode()
    if json_body is not None:
        data = json.dumps(json_body).encode()
        headers["Content-Type"] = "application/json"
    elif form is not None:
        data = urllib.parse.urlencode(form).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    host = urllib.parse.urlsplit(url).netloc
    try:
        with _open(req, settings.INTEGRATION_HTTP_TIMEOUT) as resp:
            body = resp.read()
            if raw:
                return body, resp.headers.get("Content-Type", "")
            return json.loads(body or b"{}")
    except urllib.error.HTTPError as e:
        code = _provider_code(e)
        log.warning("provider http error host=%s status=%s code=%s", host, e.code, code)
        raise ProviderError(code, retryable=e.code in RETRYABLE_STATUS, status=e.code) from None
    except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError) as e:
        log.warning("provider network error host=%s error=%s", host, type(e).__name__)
        raise ProviderError("network_error", retryable=True) from None
    except json.JSONDecodeError:
        raise ProviderError("invalid_response", retryable=True) from None


def _provider_code(e: urllib.error.HTTPError) -> str:
    """Extract the provider's error code without keeping its message text."""
    try:
        data = json.loads(e.read() or b"{}")
    except Exception:
        return f"http_{e.code}"
    err = data.get("error") if isinstance(data, dict) else None
    if isinstance(err, dict) and err.get("code") is not None:
        return f"meta_{err.get('code')}"  # Graph API: {"error": {"code": 131047, ...}}
    if isinstance(data, dict) and data.get("code") is not None:
        return f"twilio_{data.get('code')}"  # Twilio: {"code": 21211, ...}
    return f"http_{e.code}"
