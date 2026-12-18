# 37 — External Dependencies and Integration Status

_2026-12-18. What MedMind AI needs from outside, what it costs, and what has actually been verified. QNT has **zero budget before the first paying customer**: nothing below was purchased, and no external account was created in this work._

## 1. Status vocabulary (used strictly)
| Status | Meaning |
| --- | --- |
| **Implemented** | Code exists and is covered by automated tests |
| **Locally tested** | Exercised end-to-end on this machine, with no third party (local sink, signed simulated webhook, or a built-in channel) |
| **Sandbox tested** | Exercised against the provider's free test environment. **None yet** |
| **Live tested** | Real message delivered on the real provider with real credentials. **None** |
| **Requires paid account** | Cannot go live without spending money (customer's or QNT's) |
| **Requires customer credentials** | Must use the clinic's own business account (ADR-005) |

## 2. Integrations
| Channel / service | Implemented | Locally tested | Sandbox | Live | Paid? | Customer credentials? | Free path to test before a customer |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Website live chat (widget + API) | ✓ | ✓ (cross-origin page → inbox → staff reply → widget, 2026-12-18) | n/a | n/a (built-in, no third party) | No | No (only their website origin) | Already done |
| WhatsApp Cloud API | ✓ (send, templates, signed webhook, statuses, dedupe, retry) | ✓ with HMAC-signed simulated webhooks (tests) | ✗ | ✗ | Meta charges per conversation beyond free tier; test number free | **Yes**: Meta Business + WhatsApp number | Meta developer app + free **test number** (up to 5 recipient numbers) |
| Facebook Messenger | ✓ | ✓ (signed simulated webhooks) | ✗ | ✗ | No (Meta platform) | **Yes**: Facebook Page | Meta developer app in development mode with a test page |
| Instagram messaging | ✓ | ✓ (signed simulated webhooks) | ✗ | ✗ | No | **Yes**: Instagram professional account linked to a Page | Same Meta app, test account |
| Twilio SMS | ✓ (send, signed status webhook) | ✓ (signature-validated simulated callbacks) | ✗ | ✗ | **Yes** (per SMS; Egypt sender rules) | **Yes**: Twilio account | Twilio trial credit (verified numbers only) |
| E-mail channel + system mail (SMTP) | ✓ | ✓ via Mailpit local SMTP sink (delivered to the sink, not to a real mailbox) | ✗ | ✗ | Usually (provider) | **Yes**: SMTP account | Any free-tier SMTP after signup; until then Mailpit |
| AI model provider (Anthropic) | ✓ (off by default; rules engine is the default and fully free) | ✓ with the rules engine; model path covered by tests with a fake provider | ✗ | ✗ | **Yes** (API usage) | Optional (customer may bring its own key) | Not needed: `MEDMIND_AI_PROVIDER=rules` |

No integration is **live**. Nothing in this repository claims otherwise. Moving any row to "Sandbox tested" needs the owner to create the free test account (§4).

## 3. Infrastructure and services
| Need | Free now (development) | At the first customer (bought only after payment) | Who pays / owns |
| --- | --- | --- | --- |
| Source hosting + CI | GitHub Free private repository; Actions free minutes | Same (Team plan only if needed) | QNT |
| Container registry | GHCR (private packages, free storage/egress limits for private repos) | Same | QNT |
| Server | Local Docker (`deploy/local-test`) | VPS, customer cloud or on-prem (doc 35 §1) | **Customer** preferred |
| Domain + TLS | `localhost` + Caddy internal CA | Customer's domain; Let's Encrypt (free) | Customer |
| Database | PostgreSQL 17 in Docker | Same, on the customer server | n/a |
| Backups | Local volume + restic encrypted copy to a local path (tested) | restic to a second disk or an object-storage bucket | Customer (bucket) |
| Monitoring | Built-in `/health/ready/`, alert e-mails, container logs | A free external uptime monitor per domain | QNT |
| E-mail | Mailpit (local) | SMTP provider | Customer |
| Security scanning | Trivy, pip-audit, npm audit (all free, run locally and in CI) | Same | n/a |

## 4. Exact free steps the owner can take now (no money)
1. Create the **private** GitHub repository `medmind-ai` (GitHub Free) and push `main` (doc 34 §D).
2. Meta developer account → app (type *Business*) → add WhatsApp → use the **test number**, add your own phone as a recipient; set `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN` (temporary token), `WHATSAPP_PHONE_NUMBER_ID` in the **local-test** env only. The webhook needs a public HTTPS URL: use a free tunnel only for this test, then close it.
3. Optional: Twilio trial (free credit) with your verified phone.
4. Record each result in doc 38 as **Sandbox tested** with date and evidence. Never as Live.

## 5. After the first paying customer (funding order)
1. Agree scope, branches, channels and hosting option; calculate third-party costs.
2. Collect the setup payment.
3. Buy or have the customer buy **only** what that deployment needs (server, domain, SMTP, WhatsApp number, backup bucket), in the customer's name where possible.
4. Install with doc 35; configure backups, monitoring, security (doc 36).
5. Complete the legal steps (consent wording, PDPC position, signed agreements) **before** real patient data is loaded.

## 6. Open-source runtime dependencies
- Python (backend/requirements-prod.txt) and npm production dependencies: pip-audit and `npm audit --omit=dev` both report **0 known vulnerabilities** (2026-12-18), after upgrading Django 5.2.19 → 5.2.20.
- Docker base images: `python:3.13-slim` (Debian 13), `node:22-alpine`, `postgres:17-alpine`, `caddy` official; scanned with Trivy (doc 36).
- Dependabot config is committed (`.github/dependabot.yml`); it activates when the repository is on GitHub.
