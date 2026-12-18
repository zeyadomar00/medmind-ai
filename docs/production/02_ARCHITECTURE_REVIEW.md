# 02 — Architecture Review

> **Deployment model (2026-12-18):** MedMind AI is sold as a **dedicated deployment per customer** (clinic or clinic group), not SaaS. See docs 24–27. The "one database = one clinic" design reviewed here is the final architecture (ADR-002).

## Current status

The architecture is **sound for a demo and a good base for production**. The key design decision — one API facade with two interchangeable backends — is consistently applied and should be kept. The main production gaps are data-layer scale (SQLite, client-side analytics), duplicated business logic between the TS mock and Django, and missing operational plumbing (CI, deployment, background jobs).

### How a request flows

```
React view (src/features/*)
   └─ TanStack Query hook (features/*/api.ts)
        └─ src/lib/api/index.ts   ── mock ──▶ src/lib/mock-api/handlers/* ──▶ localStorage "medmind.db"
                                  └─ django ─▶ http.ts ─▶ /api/* (Next rewrite) ─▶ Django REST
                                                                                    ├─ crm/api/auth.py  (session, roles, branch)
                                                                                    ├─ crm/api/views_*  (validation, side effects)
                                                                                    ├─ crm/services/*   (domain logic)
                                                                                    └─ crm/api/present.py (camelCase JSON)
```

- **Same-origin proxy** (`next.config.ts` rewrites `/api/:path*` → `DJANGO_URL`) keeps session + CSRF cookies first-party; no CORS. Keep this in production (or put both behind one reverse proxy).
- **Contract = TypeScript types** (`src/types/index.ts`, `src/types/api.ts`); Django presenters mirror them by hand (`crm/api/present.py`). No schema generation.
- **Auth**: Django session auth (`crm.api.auth.SessionAuth` returns 401 so the SPA redirects), `IsStaff` default permission, `require_roles` decorator, `branch_scope()` / `check_branch()` helpers. Roles: owner, manager, receptionist, coordinator, doctor (`MANAGERS`, `FRONT_DESK` tuples).
- **Demo data**: `mock-data/generate.ts` → browser DB (versioned by `DB_VERSION`, time-shifted daily) and, via `npm run export-demo`, → `backend/crm/fixtures/demo.json` → `manage.py seed_demo`.

## Findings

| ID | Finding | Severity | Evidence | Recommended solution | Dependencies | Complexity |
| --- | --- | --- | --- | --- | --- | --- |
| A-01 | **SQLite** is the only configured database; appointment double-booking check is lock-free | **High** (for production) | `backend/config/settings.py` `DATABASES`; `crm/api/views_patients.py:229` comment "use select_for_update on Postgres" | PostgreSQL via `DATABASE_URL`; `select_for_update` on the doctor's appointments in `check_slot`; DB-level exclusion constraint later | `psycopg` (approval) | M |
| A-02 | Business rules duplicated in TS (mock) and Python (Django) | Medium | automation engine, campaign stats, AI rules, dashboard, clinic settings — see 01/F-03 | Production = Django only. Freeze mock as demo; add parity tests over the shared fixture for each mirrored engine | — | M |
| A-03 | Analytics & AI analyst run on a **full raw dataset in the browser** | Medium | `views_analytics.py::dataset`; `features/analytics/compute.ts`; `features/ai-analyst/engine.ts` | Move aggregation to Django (paged, date-bounded queries); keep TS compute for demo mode | A-01 | L |
| A-04 | Global search scans every conversation in Python | Medium | `crm/api/views_core.py` `search()` loops over all conversations and builds summaries per row | Search column / `SearchableMixin` on conversations, or Postgres full-text | A-01 | M |
| A-05 | No background job runner — automations rely on a manual cron command | Medium | `crm/management/commands/run_automations.py` | Scheduler (cron / Celery beat / RQ) in deployment; document in runbook | Infra decision | M |
| A-06 | Hand-written presenters, no API schema | Low | `crm/api/present.py`, `views_campaigns.present_campaign` | Optionally `drf-spectacular` + generated TS types; parity tests meanwhile | Approval | M |
| A-07 | Unexpected errors returned Django HTML instead of JSON | Low → **fixed** | `crm/api/errors.py` returned `None` for unknown exceptions | **Done:** logs the traceback (`crm.api` logger) and returns `{"code":"server_error"}` when `DEBUG=0`; dev behaviour unchanged | — | S |
| A-08 | No logging configuration | Low → **fixed** | `settings.py` had no `LOGGING` | **Done:** console logging, `DJANGO_LOG_LEVEL`; add request IDs / structured JSON in Prompt 02 | — | S |
| A-09 | Mode chosen at **build time**; mock build has no auth | Medium | `NEXT_PUBLIC_API_MODE` in `http.ts`; `components/layout/auth-gate.tsx:14` skips auth in mock | Production build must set `NEXT_PUBLIC_API_MODE=django`; add a build check that fails if a production deploy is built in mock mode | — | S |
| A-10 | Large single files | Low | 01/F-05 | Split when touched | — | M |
| A-11 | Documents store metadata only | Medium | `crm/models.py::Document`, `views_patients.add_document` | Object storage (S3-compatible) + signed URLs + virus scan | Infra, `django-storages` (approval) | M |
| A-12 | Messaging channels are simulated | Medium | inbox send stores the message only; campaigns "send" snapshots recipients | WhatsApp Business / Meta / SMS gateway adapters behind a service interface + inbound webhooks | Provider accounts | L |

## What to keep

- The API facade and the mock/Django split (great for demos, sales and UI work without a server).
- Same-origin proxy and session auth (simpler and safer than tokens in `localStorage` for a staff app).
- `branch_scope` / `check_branch` helpers — correct pattern; extend to the endpoints listed in `03_SECURITY_FINDINGS.md`.
- Typed i18n with a compile-time check for missing Arabic keys.
- Server-enforced settings (hours, booking notice, auto-assignment) mirrored in the UI.
