# 11 — Integrations

_Prompt 03. **No provider is live yet.** All six adapters are built and pass tests against simulated provider responses. A channel counts as live only after it is tested end-to-end with the clinic's own credentials (see 15)._

> **Deployment model (2026-12-18):** MedMind AI is sold as a **dedicated deployment per customer** (clinic or clinic group), not SaaS. See docs 24–27. Each deployment has **its own** channel accounts and credentials in its own env file: the clinic's own Meta Business / WhatsApp number / Twilio account, webhooks pointing at that deployment's domain (ADR-005). No credential is shared between customers.

## Architecture

```
                 ┌──────────────── crm/integrations/ ────────────────┐
 Meta / Twilio → │ webhook view → adapter.verify + parse → InboundMessage │ → services/inbound.py → Conversation + Message
   (HTTPS)       │                                                     │        (dedupe, identify, assign, priority)
                 │ adapter.send_text / send_template ← services/messaging.py ← inbox reply · approved AI reply · automation
                 └─────────────────────────────────────────────────────┘
                                     ↑ OutboundMessage queue (retries, idempotency)
 manage.py run_worker: retries due messages · runs AI receptionist jobs · automation sweeps and retries
```

| Piece | File | Responsibility |
| --- | --- | --- |
| Adapter base | `crm/integrations/base.py` | config from env, `mode()` (live/simulated/off), `status()`, `check()` (health), signature helpers, `ProviderError(code, retryable)` |
| HTTP client | `crm/integrations/http.py` | stdlib only; timeouts; maps 408/425/429/5xx/network → retryable; extracts provider error **codes** only (never bodies) |
| WhatsApp / Messenger / Instagram | `crm/integrations/meta.py` | Graph API send, templates, media download, webhook parse, 24-h window |
| SMS / E-mail / Web chat | `crm/integrations/others.py` | Twilio REST + signature; Django SMTP; built-in web chat |
| Outbound queue | `crm/services/messaging.py` | `queue_reply`, `queue_to_contact`, `deliver`, `process_due`, `retry_now`, `apply_status` |
| Inbound | `crm/services/inbound.py` | de-duplication, patient/lead identification, conversation, assignment, AI job |
| Endpoints | `crm/api/views_integrations.py` | webhooks, web chat, status, health check, templates, media, retry, AI endpoints |
| Worker | `crm/management/commands/run_worker.py` | background processing, safe to run more than one copy |

## Channel status

| Channel | Adapter | Inbound | Outbound | Live when these env vars are set | Status |
| --- | --- | --- | --- | --- | --- |
| WhatsApp Business (Cloud API) | `WhatsAppAdapter` | ✓ text, media, buttons, location | ✓ text (24 h window), approved templates | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` | Built, tested with fakes. **Not verified live** |
| Facebook Messenger | `MessengerAdapter` | ✓ text, attachments | ✓ text (24 h window) | `MESSENGER_PAGE_ACCESS_TOKEN`, `MESSENGER_PAGE_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` | Built, tested with fakes. **Not verified live** |
| Instagram Messaging | `InstagramAdapter` | ✓ | ✓ text (24 h window) | `INSTAGRAM_ACCESS_TOKEN`, `INSTAGRAM_ACCOUNT_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` | Built. **Not verified live** |
| SMS (Twilio) | `SmsAdapter` | ✓ | ✓ + status callbacks | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `MEDMIND_PUBLIC_BASE_URL` | Built, signature verified in tests. **Not verified live** |
| E-mail | `EmailAdapter` | — (needs an inbound-parse provider) | ✓ via SMTP | `MEDMIND_EMAIL_CHANNEL=1` + `DJANGO_EMAIL_*` | Outbound only |
| Website live chat | `WebChatAdapter` | ✓ public widget API | ✓ | none (built in) | **Locally tested end-to-end** (internal, no third party). Embeddable widget `/api/v1/webchat/widget.js`, origins allow-listed by `MEDMIND_WEBCHAT_ORIGINS` (see doc 37) |

`GET /api/v1/integrations/` shows each channel's mode, which variables are **missing (names only, never values)**, and the result of the last health check. `POST /api/v1/integrations/<channel>/check/` (owners/managers) calls the provider with the stored credentials.

### Real vs simulated

| Mode | When | What happens on send |
| --- | --- | --- |
| `live` | all variables present | Provider API call; status `queued` → `sent` → `delivered`/`read` or `failed` |
| `simulated` | missing variables and `MEDMIND_SIMULATE_CHANNELS=1` (default in development) | Nothing leaves the server; the message shows status **`simulated`** with its own icon and tooltip ("this channel isn't connected") |
| `off` | missing variables and simulation off (production default) | `409 channel_not_connected`; nothing is stored |

## Reliability

| Concern | Implementation |
| --- | --- |
| Credentials | Environment only; never in DB, logs, API responses or the frontend. Status endpoint test asserts no secret value appears |
| Webhook authenticity | Meta: `X-Hub-Signature-256` HMAC-SHA256 of the raw body with the app secret. Twilio: `X-Twilio-Signature` HMAC-SHA1 over the public URL and sorted params. Bad or missing signature → 403, nothing stored. GET handshake checks the verify token |
| Webhook duplicates | `WebhookEvent(provider, event_key)` is unique, and `Message.external_id` is unique. Redelivered events are ignored |
| Webhook failures | Each event is processed in its own transaction. On an unexpected error → `WebhookEvent.status=failed`, response 500 so the provider retries (already-processed events are de-duplicated) |
| Rate limits | Webhooks: `MEDMIND_WEBHOOK_RATE_PER_MIN` per IP (600). Web chat: 30/min per IP |
| Outbound retries | Retryable errors back off at 30 s → 1 min → 2 min … up to 1 h, with ±20 % jitter. `MEDMIND_OUTBOUND_MAX_ATTEMPTS` is 5. After that → `failed` with the provider's error code. Staff can retry from the message |
| Duplicate sends | `OutboundMessage.idempotency_key` is unique. The inbox accepts `idempotencyKey` (double click / network retry → the same message, one provider call). Automations use `auto:<automation>:<subject>:<template>` |
| Concurrent workers | A row is claimed with a conditional `UPDATE … WHERE status='queued'` before the provider call. Rows stuck in `sending` for more than 10 min are re-queued |
| Delivery receipts | Statuses only move forward (`sent → delivered → read`, late receipts are ignored). `failed` always wins and records the code |
| Health checks | WhatsApp: phone number, verified name and quality rating. Messenger: page name. Instagram: username. Twilio: account status. SMTP: connect. Results are cached for 24 h and shown in the status endpoint |

## Observability (what is logged, what is not)

Logger `crm.integrations` (console, `DJANGO_LOG_LEVEL`):

- **Logged:**
  - integration failures: host, HTTP status and provider error code;
  - webhook rejections: reason and IP;
  - inbound and outbound events: internal ids, channel, attempt number, error code;
  - delivery failures;
  - health-check failures.
- **Not logged:** tokens, message text, full phone numbers or contact ids (only the last 3 characters, e.g. `***223`), request/response bodies.

Logger `crm.ai` and the `AiRequestLog` table cover AI calls; logger `crm.automations` covers automation runs; logger `crm.worker` covers the worker. Audit-log actions added: `ai_reply_approved`, `ai_reply_rejected`, `message_retried`, `integration_checked`, `analyst_query`.

## Required external accounts, credentials and costs

Costs change; check the provider's pricing page before you sign up.

| Provider | Account needed | Credentials | Cost model |
| --- | --- | --- | --- |
| Meta (WhatsApp Cloud API) | Meta Business Portfolio (verified), Meta developer app, WhatsApp Business Account, a phone number not used in the WhatsApp app | System-user permanent token, phone-number id, WABA id, app secret, your own verify token | Meta charges per delivered **template** message by category (marketing / utility / authentication) and recipient country (Egypt rates on Meta's WhatsApp pricing page). Replies inside the 24-h service window are currently free. No Meta fee for the Cloud API hosting itself |
| Meta (Messenger / Instagram) | Facebook Page / Instagram professional account linked to the same app, App Review for `pages_messaging` / `instagram_manage_messages` | Page access token, page id / IG account id | No per-message fee |
| Twilio | Twilio account, an SMS-capable sender for Egypt (alphanumeric sender ID registration may be required) | Account SID, auth token, from number/sender | Per SMS segment to Egypt (see Twilio's Egypt SMS pricing). Trial credit available. **Test credentials** (magic number `+15005550006`) send nothing |
| SMTP provider | e.g. the clinic's Google Workspace / Microsoft 365, or a transactional e-mail service | Host, user, password | Usually included in the mailbox plan / free tier |
| Anthropic (optional AI) | Claude Console account with billing | API key (`ANTHROPIC_API_KEY`) in the server environment | Token-based. Default model Claude Opus 5.5 is $4 / M input and $20 / M output tokens. A receptionist suggestion is about 3–4 k input and 300 output tokens, roughly **$0.02**. Prompt caching lowers repeated system-prompt cost |
| Hosting | none new | — | The worker is one more process (`manage.py run_worker`) next to the web server |
