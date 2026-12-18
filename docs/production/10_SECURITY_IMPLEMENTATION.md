# 10 — Security Implementation

## Current status

The Prompt 01 security findings are closed or mitigated in code, except items that depend on hosting decisions (TLS termination, secret store, shared cache, object storage). Status per finding:

| Prompt 01 finding | Status | How |
| --- | --- | --- |
| SEC-01 insecure SECRET_KEY / DEBUG fallbacks | **Mitigated** (P01) | refuses to start with dev key when `DJANGO_DEBUG=0` |
| SEC-02 cookies/HSTS | **Mitigated** | Secure cookies + nosniff + referrer policy when `DEBUG=0`; HSTS/SSL redirect via env |
| SEC-03 campaign data cross-branch | **Fixed** | `views_campaigns` scoping; test flipped from expected-failure to pass |
| SEC-04 automation runs cross-branch | **Fixed** | `views_automations.runs` branch filter |
| SEC-05 no brute-force protection | **Fixed** | per-IP throttle + per-account lockout |
| SEC-06 demo password / seeding on real data | **Fixed** | `seed_demo` and `demo/reset` refuse unless `MEDMIND_ALLOW_DEMO_DATA=1` (off by default when `DEBUG=0`) |
| SEC-07 no reset/invite flow | **Fixed** | reset + invite e-mails, `/reset-password` page |
| SEC-08 cross-branch doctor / assignee | **Fixed** | `wrong_branch`, `validate_assignee()` |
| SEC-09 no audit log | **Fixed** | `AuditLog` + `GET /audit-log/` |
| SEC-10 session lifetime | **Improved** | 8 h idle timeout; 2FA still open |
| SEC-11 mock build has no auth | **Open** | needs build-time guard (Prompt 03, frontend) |
| SEC-12/13 local DBs, demo e-mails | **Open (low)** | git-ignored; demo domains unchanged |

## Controls

### Secrets & configuration
- Every secret comes from the environment (`backend/.env` locally, a secret manager in production): `DJANGO_SECRET_KEY`, `DATABASE_URL`, `DJANGO_EMAIL_HOST_PASSWORD`. Documented in `backend/.env.example` (no real values). `.env*` files are git-ignored.
- Production switches: `DJANGO_DEBUG=0`, `DJANGO_ALLOWED_HOSTS`, `DJANGO_CSRF_TRUSTED_ORIGINS`, `DJANGO_SECURE_SSL_REDIRECT`, `DJANGO_HSTS_SECONDS`, `DJANGO_BEHIND_HTTPS_PROXY`, `MEDMIND_FRONTEND_URL`, `MEDMIND_ALLOW_DEMO_DATA=0`.

### CORS / CSRF
- **CORS is intentionally disabled.** The browser only talks to the web app's origin, which proxies `/api/*`. Adding `django-cors-headers` would widen the attack surface for no benefit. If a second origin is ever needed, allow-list it explicitly — never `*` with credentials.
- CSRF: Django middleware + DRF session auth; `SameSite=Lax`; trusted origins from env.

### File uploads
- `validate_document()` (`crm/api/views_patients.py`): extension allow-list (`.pdf .jpg .jpeg .png .webp .heic .dcm`), size 1 KB–`MEDMIND_DOCUMENT_MAX_KB` (20 MB), known kind, file name stripped of paths and control characters (`../../etc/x` → `x`). Test `test_document_upload_validation`.
- Today only metadata is stored. When object storage arrives: private bucket, server-generated keys (never the user's file name), content-type sniffing, AV scan, signed short-lived download URLs.

### Sensitive data access
- Branch isolation and object-level checks on every endpoint (see 07); IDOR matrix test over 18 endpoints.
- Full patient record reads are **audited** (`patient_viewed`).
- Error responses never include stack traces when `DEBUG=0`; server logs keep them.

### Audit log (`crm.AuditLog`)
Append-only; written by `crm/services/audit.py::audit()`, which never breaks a request. Fields: time, actor (+ e-mail snapshot), action, object type/id, branch, IP, user agent, small JSON meta (never passwords or message bodies).

Recorded actions: `login`, `login_failed`, `login_locked`, `logout`, `password_changed`, `password_reset_requested`, `password_reset_done`, `staff_invited`, `staff_created`, `staff_updated`, `staff_deactivated`, `staff_reactivated`, `branch_saved`, `service_saved`, `settings_changed`, `patient_viewed`, `patient_created`, `patients_deleted`, `leads_deleted`, `document_added`, `document_deleted`, `appointment_created`, `appointment_rescheduled`, `appointment_cancelled`, `schedule_saved`, `time_off_added`, `time_off_deleted`, `campaign_sent`, `demo_reset`.

Read via `GET /api/audit-log/` (owners/managers). IP is taken from `REMOTE_ADDR`, or `X-Forwarded-For` only when `DJANGO_BEHIND_HTTPS_PROXY=1`.

### Production settings (`DJANGO_DEBUG=0`)
`SESSION_COOKIE_SECURE`, `CSRF_COOKIE_SECURE`, `SECURE_CONTENT_TYPE_NOSNIFF`, `SECURE_REFERRER_POLICY=same-origin`, optional `SECURE_SSL_REDIRECT`, `SECURE_HSTS_SECONDS`, `SECURE_PROXY_SSL_HEADER`; startup refuses the dev secret key. `manage.py check --deploy` with a strong key leaves only W004/W008 (HSTS/redirect — enable once HTTPS is confirmed end-to-end).

### Rate limiting
DRF throttles (`settings.REST_FRAMEWORK`). **Throttle counters use the cache: LocMem is per process.** With several workers, configure a shared cache (`DJANGO_CACHE_BACKEND` = Redis/Memcached, or Django's `DatabaseCache` after `createcachetable`). The per-account lockout uses the database and is already shared.

### Backups
See `09_DATABASE_MIGRATION.md` — nightly `pg_dump`, off-site copy, monthly restore drill.

## Findings still open

| ID | Finding | Severity | Evidence | Recommended solution | Dependencies | Complexity |
| --- | --- | --- | --- | --- | --- | --- |
| S2-01 | No 2FA for owners/managers | Medium | — | TOTP (`django-otp`) for privileged roles | Dependency approval | M |
| S2-02 | Throttle cache per process | Medium | `CACHES` LocMem | Redis or DatabaseCache in production | Infra | S |
| S2-03 | No Content-Security-Policy header | Medium | frontend responses | CSP via Next.js headers (`default-src 'self'`) | Prompt 03 | S |
| S2-04 | Production build could be made in mock mode | Medium | `NEXT_PUBLIC_API_MODE` | Build guard | Prompt 03 | S |
| S2-05 | Unbounded `pageSize` | Low | `params.paginate`; UI asks 100 000 | Server-side export + cap 500 | Prompt 03 | M |
| S2-06 | Audit log has no retention/export policy | Low | — | Retention per Egyptian PDPL (Law 151/2020) after legal review | Legal | S |
| S2-07 | PBKDF2 hasher | Info | Django default | Optionally Argon2 (`argon2-cffi`) | Approval | S |
