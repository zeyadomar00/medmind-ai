# 03 — Security Findings

_Method: code review of every Django view and the auth layer, `manage.py check --deploy`, a secret scan of every file Git would track (file/line only — no values printed), `npm audit --omit=dev`. Environment files were **not opened**; only `.env.example` files were read._

## Current status

- **Authentication** is Django session auth with CSRF; login is generic about failures (`invalid_credentials`), case-insensitive, and blocks inactive users. ✅
- **Authorization** is enforced server-side via `require_roles` and branch helpers on leads, patients, appointments, conversations, tasks, notes, search, dashboard and analytics. ✅
- **Gaps**: three endpoint groups skip branch scoping (SEC-03/04), there is no login throttling (SEC-05), and production hardening relied on environment discipline (SEC-01/02 — now guarded).
- **Secrets**: none found in files that would be tracked. Local `.env` files exist and are now git-ignored. The **documented demo password** appears in 3 tracked files (SEC-06).
- **Dependencies**: `npm audit --omit=dev` → **0 vulnerabilities** (run 2026-12-17). Python deps pinned; Django 5.2 is the current LTS. No `pip-audit` run (tool not installed — would need approval).

## Findings

| ID | Finding | Severity | Evidence | Recommended solution | Dependencies | Complexity |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-01 | Insecure fallbacks: `SECRET_KEY` defaults to a known dev value and `DEBUG` defaults to on if env vars are missing | **Critical** (if deployed as-is) → **mitigated** | `backend/config/settings.py` lines 28–29; `check --deploy` W009, W018 | **Done:** with `DJANGO_DEBUG=0` the app now refuses to start on the dev/short key (verified). Remaining: deployment must set `DJANGO_DEBUG=0` and a 50+ char random key from a secret manager | Hosting secret store | S |
| SEC-02 | Cookies not HTTPS-only; no HSTS/SSL redirect | High → **partly mitigated** | `check --deploy` W004, W008, W012, W016 | **Done:** with `DEBUG=0`, `SESSION_COOKIE_SECURE`, `CSRF_COOKIE_SECURE`, `nosniff`, `Referrer-Policy` are on; SSL redirect/HSTS/proxy header are opt-in env vars. Verified: only W004/W008 remain (deployment-dependent) | TLS at proxy | S |
| SEC-03 | **Campaign data not branch-scoped** — any signed-in staff (incl. doctors, other branches) can list campaigns, preview audiences (patient names) and read **recipient lists with names + phone numbers** for every branch | **High** (patient PII) | `crm/api/views_campaigns.py`: `campaigns()` GET, `campaign()` GET, `audience_preview()`, `recipients()` — no `branch_scope`/role check. Test: `BranchIsolationTests.test_campaign_recipients_are_branch_scoped` (**expected failure**, documents the gap) | Restrict reads to FRONT_DESK; filter recipients/preview by `branch_scope`; non-managers only see campaigns whose audience branch is theirs | — | S–M |
| SEC-04 | Automation runs and details not scoped | Medium | `crm/api/views_automations.py`: `automations()` GET, `automation()` GET, `runs()` — run rows include patient/lead names across branches | Filter runs by subject branch; restrict details to MANAGERS or scope | — | S |
| SEC-05 | **No brute-force protection** on login | High | `crm/api/views_auth.py::login_view` — no throttle, lockout or audit | DRF `ScopedRateThrottle` on login (no new dependency) + lockout/alerting (e.g. `django-axes`, approval) | Optional dep | S |
| SEC-06 | Demo password is public and identical for all seeded accounts | High if seeded data reaches a shared server | `backend/config/settings.py` (`DEMO_PASSWORD` default), `backend/README.md`, `backend/.env.example` | Never run `seed_demo` outside local dev (add a guard: refuse when `DEBUG=0`); production users get invite/reset flow | — | S |
| SEC-07 | No password reset / invite flow; new staff get an unusable password (admin must set it) | Medium | `crm/api/views_admin.py::_sync_user` | Invite e-mail with one-time link (Django `PasswordResetTokenGenerator`) | E-mail provider | M |
| SEC-08 | Booking accepts a doctor from another branch; bulk-assign accepts any staff id | Low | `views_patients.create_appointment` (no doctor-branch check); `views_leads.bulk_assign` (no staff validation) | Validate doctor/staff belong to the record's branch and are active | — | S |
| SEC-09 | No audit log of reads/changes to patient records (healthcare data) | Medium | `Activity` model logs some business events only | Append-only audit trail (who/what/when/IP) for patient & lead changes and exports | — | M |
| SEC-10 | Session lifetime 12 h, no idle timeout, no 2FA | Medium | `settings.py` `SESSION_COOKIE_AGE = 60*60*12` | Idle timeout; optional TOTP 2FA for owners/managers | Optional dep | M |
| SEC-11 | Mock mode has **no authentication** by design | Medium (deployment risk) | `components/layout/auth-gate.tsx:14` | Fail production builds unless `NEXT_PUBLIC_API_MODE=django` (see 02/A-09) | — | S |
| SEC-12 | Local SQLite DBs contain staff logins and demo patient data | Low | `backend/db.sqlite3`, `backend/db.backup.sqlite3` | Now git-ignored (`*.sqlite3`); delete backup when no longer needed | — | S |
| SEC-13 | Demo e-mails on real providers | Low | `src/mock-data/generate.ts:122` | Use reserved domains (`example.com`) | — | S |
| SEC-14 | CSRF cookie readable by JS (by design for the SPA) | Info | `settings.py` `CSRF_COOKIE_HTTPONLY = False` | Acceptable with same-origin + SameSite=Lax; keep CSP strict (add CSP header in Prompt 02) | — | S |

## Verified controls (tests)

| Control | Test |
| --- | --- |
| Login required, CSRF enforced, logout | `tests.AuthTests`, `test_production_audit.AuthenticationTests.test_logout_ends_session` |
| Deactivated staff lose session and cannot log in | `AuthenticationTests.test_deactivated_staff_cannot_sign_in_or_keep_session` |
| Generic error for unknown e-mail | `AuthenticationTests.test_login_is_case_insensitive_and_unknown_email_is_generic` |
| 403 on direct access to another branch's lead/patient/appointment/conversation/AI summary | `BranchIsolationTests.test_direct_access_to_other_branch_records_is_forbidden` |
| Cannot create in another branch; lists/search/bulk never leak | `BranchIsolationTests.*` |
| Role limits for doctor and front desk | `RoleTests.*`, `tests.ScopingTests` |
| No traceback leakage on server errors | `ErrorHandlingTests` |

## Secret-scan result

Files that would be tracked: 185 (3.0 MB). Matches for secret-like patterns were **code identifiers only** (`password` fields, CSRF `token`) plus the documented demo password in `backend/config/settings.py`, `backend/README.md`, `backend/.env.example`. No API keys, private keys, cloud credentials or tokens found. `.env`, `.env.local`, `backend/.env`, `*.sqlite3`, `*.zip`, `node_modules`, build folders are excluded by `.gitignore` (verified with `git status`).
