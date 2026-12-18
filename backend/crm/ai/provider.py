"""
Language-model access for MedMind.

Two providers behind one function, `structured()`:

* "rules"  — deterministic fallbacks written in Python (the default; no cost, no network).
* "claude" — Claude through the official `anthropic` SDK (`pip install -r requirements-ai.txt`,
  credentials in ANTHROPIC_API_KEY). Enabled only with MEDMIND_AI_PROVIDER=claude.

The model only ever returns JSON that matches a schema we give it. It never receives
credentials, never runs SQL or code, and its output is validated by the caller before
anything happens. Every call is logged as metadata only (AiRequestLog: feature, model,
status, latency, tokens) — prompts and answers are not stored.
"""
from __future__ import annotations

import importlib.util
import json
import logging
import time

from django.conf import settings
from django.utils import timezone

from .. import models as m

log = logging.getLogger("crm.ai")

FALLBACK_BETA = "server-side-fallback-2026-07-01"


class AiUnavailable(Exception):
    """The model can't be used for this request — callers fall back to rules."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def provider_name() -> str:
    if settings.AI_PROVIDER == "claude" and importlib.util.find_spec("anthropic") is not None:
        return "claude"
    return "rules"


def status() -> dict:
    wanted = settings.AI_PROVIDER
    sdk = importlib.util.find_spec("anthropic") is not None
    return {
        "provider": provider_name(),
        "requested": wanted,
        "model": settings.AI_MODEL if provider_name() == "claude" else "",
        "sdkInstalled": sdk,
        "problem": "sdk_not_installed" if wanted == "claude" and not sdk else "",
    }


_client = None


def client():
    """Seam for tests (patch `crm.ai.provider.client`)."""
    global _client
    if _client is None:
        import anthropic  # official SDK; reads ANTHROPIC_API_KEY (or another configured credential)

        _client = anthropic.Anthropic(timeout=settings.AI_TIMEOUT, max_retries=settings.AI_MAX_RETRIES)
    return _client


def _record(feature: str, status_: str, started: float, *, staff=None, object_id="", usage=None, error="", provider="claude"):
    try:
        m.AiRequestLog.objects.create(
            at=timezone.now(), feature=feature, provider=provider, model=settings.AI_MODEL if provider == "claude" else "", status=status_,
            latency_ms=int((time.monotonic() - started) * 1000), input_tokens=getattr(usage, "input_tokens", 0) or 0,
            output_tokens=getattr(usage, "output_tokens", 0) or 0, error=error[:120], staff=staff, object_id=object_id[:32],
        )
    except Exception:  # monitoring must never break the feature
        log.exception("could not record AI request")


def record_rules(feature: str, *, staff=None, object_id="", status_="ok"):
    _record(feature, status_, time.monotonic(), staff=staff, object_id=object_id, provider="rules")


def structured(feature: str, system: str, user: str, schema: dict, *, staff=None, object_id: str = "", max_tokens: int = 4000, effort: str = "low") -> dict:
    """One Claude call that must return JSON matching `schema`. Raises AiUnavailable on any problem."""
    if provider_name() != "claude":
        raise AiUnavailable("provider_rules")
    import anthropic

    started = time.monotonic()
    try:
        response = client().beta.messages.create(
            model=settings.AI_MODEL,
            max_tokens=max_tokens,
            betas=[FALLBACK_BETA],
            fallbacks="default",  # if the model declines on a safety classifier, the API retries on a fallback model
            # The system prompt is stable per feature → cached; the per-request data goes in the user turn
            system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": user}],
            output_config={"effort": effort, "format": {"type": "json_schema", "schema": schema}},
        )
    except anthropic.RateLimitError:
        _record(feature, "error", started, staff=staff, object_id=object_id, error="rate_limited")
        raise AiUnavailable("rate_limited") from None
    except anthropic.AuthenticationError:
        _record(feature, "error", started, staff=staff, object_id=object_id, error="auth_failed")
        log.error("AI authentication failed — check ANTHROPIC_API_KEY")
        raise AiUnavailable("auth_failed") from None
    except anthropic.APIStatusError as e:
        _record(feature, "error", started, staff=staff, object_id=object_id, error=f"http_{e.status_code}")
        raise AiUnavailable(f"http_{e.status_code}") from None
    except anthropic.APIConnectionError:
        _record(feature, "error", started, staff=staff, object_id=object_id, error="network_error")
        raise AiUnavailable("network_error") from None

    if response.stop_reason == "refusal":
        _record(feature, "refused", started, staff=staff, object_id=object_id, usage=response.usage, error="refusal")
        raise AiUnavailable("refused")
    if response.stop_reason == "max_tokens":
        _record(feature, "error", started, staff=staff, object_id=object_id, usage=response.usage, error="max_tokens")
        raise AiUnavailable("truncated")
    text = next((b.text for b in response.content if getattr(b, "type", "") == "text"), "")
    try:
        data = json.loads(text)
    except (TypeError, ValueError):
        _record(feature, "error", started, staff=staff, object_id=object_id, usage=response.usage, error="invalid_json")
        raise AiUnavailable("invalid_json") from None
    _record(feature, "ok", started, staff=staff, object_id=object_id, usage=response.usage)
    return data
