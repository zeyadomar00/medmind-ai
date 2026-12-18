# 28 — Final Validation Report

_2026-12-18 · all results below were run on this machine today, after the F1–F9 changes (doc 27). Nothing is committed. External services were **not** tested (no credentials): they are marked pending, not passed._

## 1. Results against the baseline

| Check | Baseline (before this work) | Now | Result |
| --- | --- | --- | --- |
| Django suite, **PostgreSQL 17** (inside the production backend image) | 129 OK | **150 OK** (1 skipped: frontend-source check; no `src/` in the image) | ✅ +21 tests, 0 failures |
| Django suite, **SQLite** | 129 OK (1 skipped) | **150 OK** (1 skipped: PostgreSQL-only row-lock test) | ✅ |
| `manage.py check` | no issues | no issues | ✅ |
| `makemigrations --check` | no changes | **no changes** (no DB change) | ✅ |
| ESLint | 0 errors, 59 warnings | 0 errors, 59 warnings | ✅ unchanged |
| TypeScript strict (`--noUnusedLocals --noUnusedParameters`) | clean | clean (exit 0) | ✅ |
| Vitest | 8 tests | **11 tests, 3 files** | ✅ +3 |
| Production build (`next build`, Django mode) | OK | OK (18 pages) | ✅ |
| Deployment-script tests (`deploy/tests/test-scripts.sh`) | did not exist | **34 passed, 0 failed** | ✅ new |
| Workflow files (ci, deploy, release) | 2 files parse | 3 files parse (js-yaml) | ✅ syntax only; **not run on GitHub** |
| Compose config | valid | valid; refuses to start without `MEDMIND_CUSTOMER` | ✅ |

**Failures found during this run, and what was done:**
1. `test_backend_source_has_no_hardcoded_clinic_identity` failed on the first run. A demo branch name was still in a command docstring. Fixed; the test passes.
2. After adding CSRF to the anonymous auth endpoints, `tests.AuthTests.test_csrf_enforced_for_session_writes` failed (401 instead of 403). The test signed in **without** a CSRF token, which is now refused, so it never had a session. Updated to sign in the way the web app does (with the token). Its purpose, that signed-in writes without a token get 403, is unchanged and passes.
3. One frontend image build failed on a transient npm network error inside Docker. The retry succeeded. No code change.

No failure is hidden. Nothing was skipped to make a run pass.

## 2. Coverage of the requested areas

| Area | Tests | Result |
| --- | --- | --- |
| Authentication | `AuthTests`, `AuthenticationTests`, `AuthHardeningTests` (lockout, throttling, reset, invite), `AnonymousAuthCsrfTests` (new) | ✅ |
| Branch permissions (server-side) | `ScopingTests`, `BranchIsolationTests`, `RoleTests`, `ObjectLevelAccessTests` | ✅ |
| Patient isolation | `BranchIsolationTests`, `ObjectLevelAccessTests`, `PatientAndAppointmentTests` | ✅ |
| Booking | `WriteFlowTests`, `ConcurrentBookingTests` (row locks; **PostgreSQL only**, ran in the PG run) | ✅ |
| Doctor scheduling | `DoctorSchedulingTests` | ✅ |
| Webhook security | `WebhookTests` (Meta handshake and signature, Twilio signature, refused when not configured, duplicate deliveries stored once) with simulated payloads | ✅ (live: pending) |
| Audit log | `AuditTrailTests` | ✅ |
| Demo separation | `DemoSeparationTests`, `DemoUiFlagTests` (new), `DemoSeedIdentityTests` (new) | ✅ |
| Clinic identity (F2) | `ClinicIdentityTests` (new) | ✅ |
| Deployment identity (F9) | `DeploymentIdentityTests` (new), `PreflightTests` | ✅ |
| Single-customer schema | `SingleCustomerSchemaTests` (new) | ✅ |
| Backup and restore | `test-scripts.sh` + the stack run below | ✅ (offsite: pending) |

## 3. Local production-like stack (`medmind-localtest`, HTTPS on 127.0.0.1:8443)

Images rebuilt from the working tree; all services up (`db`, `backend`, `worker`, `frontend` healthy; `proxy`, `backup` running).

| Check | Result |
| --- | --- |
| `GET /api/v1/health/` | `{"ok": true, "release": "localtest"}` |
| `GET /api/v1/app/config/` | `{"demo": false}`: demo UI hidden |
| `GET /api/v1/system/status/` anonymous | 401 |
| Status (inside the container) | `customer: localtest`, `ok: true`, backups `fresh`, `lastVerify` result `ok` |
| Alert e-mail prefix | `[MedMind localtest]` |
| Reply templates | "Pilot Test Clinic"; branches "Main and Second branch"; this deployment's hours |
| `backup.sh once` | dump written, log shows `customer localtest`; `.meta` = `customer=localtest`, `database=medmind` |
| `verify-restore.sh` | row counts match; restore OK; `.last-verify` written |
| `restore.sh` on a backup labelled `other-clinic` | **REFUSED, exit 4** (no data touched) |
| `preflight` | blocks only `DJANGO_ALLOWED_HOSTS must list the real domain` (expected locally); warns about console e-mail, empty admins, HSTS 0 |
| Login without CSRF token | 403 `CSRF token missing` (via the web app's origin); with the token: accepted |
| Cookies | `Secure; SameSite=Lax` on HTTPS |

## 4. Development UI (demo environment, `ALLOW_DEMO_DATA=1`)
- `/api/v1/app/config/` → `{"demo": true}`; dashboard shows "Cairo Medical Center"; "Reset demo data" is present, as before.
- Reply templates use the demo clinic's name and branches from the demo data.
- No console errors.

## 5. Not tested (pending, needs credentials or infrastructure)
| Item | Why |
| --- | --- |
| GitHub Actions runs (`ci.yml`, `release.yml`, `deploy.yml`) and GHCR push/pull | No GitHub remote; pushing needs your approval |
| `offsite.sh` against a real bucket | No bucket |
| WhatsApp, Messenger/Instagram, Twilio, SMTP, Anthropic live calls | No credentials (doc 15) |
| A real server, domain and Let's Encrypt certificate | Not purchased or approved |
