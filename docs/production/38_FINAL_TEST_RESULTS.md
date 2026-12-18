# 38 — Final Test Results

_2026-12-18, on the working tree that is committed with this report. Every line was run in this session; nothing here comes from an earlier run or is assumed. "Not run" is stated where it applies._

## 1. Backend (Django 5.2.20, Python 3.13)
| Suite | Database | Result |
| --- | --- | --- |
| `manage.py test crm` (all modules) | **PostgreSQL 17** (inside the production backend image, local stack) | **162 tests, OK** (1 skipped: the UI source check, because the image has no frontend files) |
| `manage.py test crm` | **SQLite** (developer machine) | **162 tests, OK** (1 skipped: the row-lock concurrency test, PostgreSQL only; it passed above) |
| `manage.py check` | both | 0 issues |
| `makemigrations --check --dry-run` | SQLite | No changes detected |
| `check --deploy` | production settings in the container | 2 warnings, both by design: W004 (HSTS) and W008 (SSL redirect). Caddy sends HSTS and redirects to HTTPS at the edge (verified with `curl -I`) |
| Migration 0010 SQL | PostgreSQL | `ADD COLUMN marketing_opt_out boolean DEFAULT false NOT NULL` + `ADD COLUMN marketing_opt_out_at` (additive; dev DB kept all 146 patients) |

New tests in this milestone:
- `WebChatWidgetTests` (4): widget served without `innerHTML`; CORS only for allowed origins; preflight + `text/plain` visitor flow; non-object JSON → 400.
- `ReleaseAiTests` (4): Egyptian-Arabic emergency escalated with an Arabic reply mentioning 123 and no booking; Arabic booking offers real slots and stays pending approval; analyst answers in Arabic with references; analyst never runs text as SQL.
- `EmailChannelTests` (1): subject is the clinic name, not the sender address.
- `MarketingOptOutTests` (3): STOP/«إلغاء الاشتراك» opts out and campaigns skip the patient; sentences such as «عايز إلغاء الحجز» do not; staff API toggle both ways.

## 2. Frontend (Next.js 16.4.6, React 19)
| Check | Result |
| --- | --- |
| ESLint | **0 errors**, 36 warnings (was 59; remaining listed in doc 29 L1) |
| TypeScript strict (`--noUnusedLocals --noUnusedParameters`) | exit 0 |
| Vitest | **3 files, 11 tests passed** |
| Production build (`NEXT_PUBLIC_API_MODE=django`) | Compiled successfully; 18/18 static pages |

## 3. UI checks in the browser (dev servers, Django API mode)
| Check | Result |
| --- | --- |
| English LTR, light | `dir=ltr`, `lang=en`. Console: one HTTP 403 from an earlier page load (an API call refused by permissions), no script errors |
| Arabic RTL (patient profile, inbox) | Layout mirrored; new «الرسائل التسويقية» row correct |
| Dark mode + mobile 375×812 (Arabic dashboard) | Renders correctly, no overflow seen |
| Marketing toggle | Click → saved on the server (`marketingOptOut: true`), toast shown; switched back (`false`) |
| Pipeline "Follow-ups due" | Bug fixed in code (was always 0); covered by type check and build. No dedicated UI test |
| Website chat widget | Page on another origin (127.0.0.1:5510) → visitor message in the inbox → staff reply shown in the widget; no console errors |

Tablet width and every screen in every mode were **not** screenshotted one by one.

## 4. Infrastructure (local production-like stack, `https://localhost:8443`)
| Check | Result |
| --- | --- |
| `docker compose config` (local-test env) | valid |
| Containers | backend, worker, frontend, db healthy; proxy, backup up. Memory well under limits |
| `/api/v1/health/ready/` | `ok: true` (database, migrations, cache) |
| Security headers | CSP, HSTS, `X-Frame-Options: DENY`, COOP present |
| `preflight` with `localhost` | correctly **BLOCKS** (`ALLOWED_HOSTS` must be a real domain) |
| Deployment script tests (`deploy/tests/test-scripts.sh`) | **34 passed, 0 failed** |
| Backup → verify-restore | ✅ (doc 18 §6) |
| Restore of another customer's backup | ✅ refused, exit 4 |
| restic encrypted copy + restore | ✅ (doc 18 §6) |
| `deploy/local-test/setup.sh` on an empty folder | generates secrets, never overwrites |

## 5. Security scans
See doc 36 §2: secrets 0; pip-audit 0; npm audit 0; Trivy backend image 0 HIGH/CRITICAL; Trivy frontend image 0 HIGH/CRITICAL.

## 6. Integrations
| Channel | What was run |
| --- | --- |
| Website chat | End-to-end in the browser (above) |
| SMTP / e-mail channel | Mailpit local sink: `sendtestemail` and `EmailAdapter.send_text` delivered **to the sink** |
| WhatsApp, Messenger, Instagram, Twilio | Automated tests with signed simulated webhooks and mocked provider responses only. **No sandbox or live test** |
| AI | Rules engine (default). External model path only with a fake provider in tests |

## 7. Not run (needs something outside this machine)
- GitHub Actions workflows (`ci.yml`, `release.yml`, `deploy.yml`): YAML parsed and jobs reviewed; **never executed** (no GitHub remote).
- GHCR push and pull.
- Deploy to a real server, real domain/TLS, real SMTP, Meta/Twilio sandbox or live.
- Load/performance testing and an external penetration test.
