# 12 — WhatsApp Business Platform setup

_Official WhatsApp Business Platform (Cloud API) only. No unofficial libraries or WhatsApp-Web automation; those break WhatsApp's terms and get numbers banned._

> **Deployment model (2026-12-18):** MedMind AI is sold as a **dedicated deployment per customer** (clinic or clinic group), not SaaS. See docs 24–27. Everything below is done **once per customer**, with the clinic's own Meta Business Portfolio, app, WhatsApp Business Account and number. The webhook URL is that customer's deployment domain, and the tokens go only into that deployment's `production.env` (ADR-005).

## 1. Accounts (clinic owner does this)

1. **Meta Business Portfolio** at business.facebook.com, then complete **business verification** (commercial register / tax card). Without verification, Meta limits how many people you can message.
2. **Meta developer app** at developers.facebook.com. Choose *Create app → Business → add product "WhatsApp"*.
3. In *WhatsApp → API Setup*, Meta gives a **test number** and lets you add up to 5 recipient numbers. Use these for the sandbox test in 15.
4. **Production number:** add a real phone number. It must not be active in the WhatsApp or WhatsApp Business app (or must be migrated). Set the display name; Meta reviews it.
5. **Permanent token:** *Business settings → System users → Add* (admin), then assign the app and the WhatsApp account with *full control*. Generate a token with `whatsapp_business_messaging` and `whatsapp_business_management`. The token shown in API Setup expires after 24 h; only use it for a quick test.

## 2. Configuration

Put these in the server environment (or `backend/.env` locally). Never commit them and never paste them into chat:

| Variable | Where to find it |
| --- | --- |
| `WHATSAPP_ACCESS_TOKEN` | System-user token (step 5) |
| `WHATSAPP_PHONE_NUMBER_ID` | WhatsApp → API Setup → *Phone number ID* (not the phone number) |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | WhatsApp → API Setup → *WhatsApp Business Account ID* |
| `META_APP_SECRET` | App settings → Basic → *App secret* |
| `META_WEBHOOK_VERIFY_TOKEN` | A random string you choose (e.g. 32 random characters) |
| `META_GRAPH_VERSION` | The Graph API version shown in your app (default `v21.0`) |
| `MEDMIND_PUBLIC_BASE_URL` | `https://<your backend domain>` |
| `MEDMIND_SIMULATE_CHANNELS` | `0` in production |

Restart the web server and the worker. `GET /api/v1/integrations/` should show WhatsApp `mode: live`. Then run `POST /api/v1/integrations/whatsapp/check/`; it should return `ok: true` with your number's display name.

## 3. Webhook

1. Meta app → WhatsApp → Configuration → **Callback URL** `https://<backend>/api/v1/webhooks/whatsapp/`, **Verify token** = `META_WEBHOOK_VERIFY_TOKEN`. Meta calls the URL with `hub.challenge` and MedMind echoes it.
2. **Subscribe** to the `messages` field. That field carries both incoming messages and delivery statuses.
3. The URL must be public HTTPS with a valid certificate. For local testing, use a tunnel (e.g. `cloudflared tunnel --url http://localhost:8000`) and set `MEDMIND_PUBLIC_BASE_URL` to the tunnel address.

Every POST is checked against `X-Hub-Signature-256` with the app secret; a missing or wrong signature gets 403 and is not processed.

## 4. Message templates (needed outside the 24-hour window)

WhatsApp only lets a business send **free text within 24 hours of the contact's last message** (the customer-service window). Outside that window, and for anything the clinic starts itself (reminders, follow-ups, campaigns), only **pre-approved templates** may be sent.

- Create templates in *WhatsApp Manager → Message templates*. Suggested set, Arabic and English, category **Utility**:
  - `appointment_reminder`: "أهلاً {{1}}، بنفكرك بميعادك {{2}}…"
  - `follow_up`: "{{1}}"
  - `post_visit`: "{{1}}"
  - `reactivation` (category **Marketing**; needs patient opt-in)
- MedMind lists the approved ones at `GET /api/v1/integrations/whatsapp/templates/`, cached for 10 min.
- The inbox enforces the window. A free-text reply after 24 h returns `409 template_required`; staff then send a template (`template: {name, lang, params}`). Sending templates from the inbox has no UI yet (Prompt 04).
- Automations' `send_message` always uses a template (`templateName`, or the action's `template` key) with the contact's first name and the appointment time as parameters. Template names must match the approved ones exactly.

## 5. Policies MedMind follows

- **Opt-in:** only message patients who gave the clinic their number for this purpose. Marketing templates need explicit opt-in. Keep proof (the intake form).
- **Human approval:** AI-written replies are never sent automatically; a staff member approves each one (see 13).
- **No medical advice by AI:** medical questions are escalated to staff (see 13).
- **Quality rating:** watch the number's quality rating (shown in the health check). Many blocks or reports lower your messaging limits.
- **Opt-out:** if a patient asks to stop, tag them (`no_whatsapp`) and add the tag as an automation condition (`tag is not no_whatsapp`). An automatic opt-out list is a recommended follow-up.

## 6. Media

Inbound images, audio, video and documents are stored as references (`attachments: [{type, mediaId, mime}]`). Staff download them through `GET /api/v1/media/<messageId>/<index>/`. That endpoint is branch-checked, served as `attachment` with `no-store`, and fetches the file from Meta on demand, because Meta's media URLs expire. MedMind does not keep copies yet; moving media to clinic storage needs the object storage decided in 10.

## 7. Patient identification and assignment

- The sender's `wa_id` (e.g. `201012345678`) is compared with patient phones, then lead phones, after normalizing to the international format. A match links the conversation.
- Unknown numbers open a conversation **without** creating a lead, so no gender or service is guessed. It belongs to `MEDMIND_INBOUND_BRANCH_ID` (or the first branch) and is assigned round-robin to that branch's receptionists and coordinators.
- Staff (or an approved AI booking request) create the lead or patient.

## 8. Go-live checklist

- [ ] Business verified; display name approved.
- [ ] Permanent system-user token in the secret store.
- [ ] Webhook verified and subscribed to `messages`.
- [ ] Templates approved in Arabic and English.
- [ ] `run_worker` running as a service, with automatic restart.
- [ ] `MEDMIND_SIMULATE_CHANNELS=0`.
- [ ] Health check `ok`.
- [ ] Sandbox end-to-end test from 15 passed and recorded.
