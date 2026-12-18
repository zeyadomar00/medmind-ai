# 05 — Production Roadmap

> **Deployment model (2026-12-18):** MedMind AI is sold as a **dedicated deployment per customer** (clinic or clinic group), not SaaS. See docs 24–27. The roadmap's production steps apply **per customer deployment**. Install and update process: docs 16 and 24 §7.

## Current status

**Demo-complete, not production-ready.** The code base is healthy (clean types, passing tests, consistent architecture), but production needs: version-controlled history and CI, a real database, closing the branch-scoping and login-throttling gaps, deployment configuration, and real channel/storage integrations. Nothing below has been started beyond the foundation work in Prompt 01.

Complexity scale: **S** ≤ 1 day · **M** 2–5 days · **L** 1–3 weeks.

## Phase 0 — Foundation (Prompt 02, recommended next)

| # | Item | Severity addressed | Refs | Dependencies | Complexity |
| --- | --- | --- | --- | --- | --- |
| 0.1 | Review `.gitignore`, then **first commit** on `main`; push to a private remote | F-01 | 01 | Your approval + Git host | S |
| 0.2 | Clean root: remove/move the ~1.6 GB `*.zip` archives and `db.backup.sqlite3` | F-02 | 01 | Your confirmation | S |
| 0.3 | Add ESLint (`eslint-config-next`), Prettier, `ruff`; format once in a dedicated commit | F-06 | 01 | **Dependency approval** | S |
| 0.4 | CI: typecheck, typecheck:strict, lint, build, Django tests, migrations check, `npm audit` | T-04 | 04 | 0.1 | S |
| 0.5 | Fix **SEC-03** (campaign scoping) and **SEC-04** (automation runs) — flip the expected-failure test | High | 03 | — | S–M |
| 0.6 | Login throttling with DRF `ScopedRateThrottle` (no new dependency) | SEC-05 | 03 | — | S |
| 0.7 | Guard `seed_demo` / `demo/reset` to refuse when `DEBUG=0` | SEC-06 | 03 | — | S |
| 0.8 | Production build guard: fail if `NEXT_PUBLIC_API_MODE` ≠ `django` for production | SEC-11, A-09 | 02/03 | — | S |
| 0.9 | Validate doctor/staff branch on booking and bulk-assign | SEC-08 | 03 | — | S |

## Phase 1 — Data & runtime

| # | Item | Refs | Dependencies | Complexity |
| --- | --- | --- | --- | --- |
| 1.1 | PostgreSQL (`DATABASE_URL`), `select_for_update` in slot check, connection pooling | A-01 | `psycopg` (approval), managed DB | M |
| 1.2 | Server-side analytics aggregation (date-bounded, paged); keep TS compute for demo | A-03, F-04 | 1.1 | L |
| 1.3 | Search index for conversations / Postgres full-text | A-04 | 1.1 | M |
| 1.4 | Background worker + scheduler for automations and reminders | A-05 | Infra choice (cron / Celery / RQ) | M |
| 1.5 | Object storage for documents (signed URLs, size/type limits, AV scan) | A-11 | `django-storages` + bucket (approval) | M |
| 1.6 | Structured logging + request IDs + error tracking (e.g. Sentry) | A-08 | Optional dep (approval) | S |

## Phase 2 — Security & compliance (healthcare data)

| # | Item | Refs | Complexity |
| --- | --- | --- | --- |
| 2.1 | Invite / password-reset flow; remove demo password from any shared environment | SEC-06/07 | M |
| 2.2 | Audit log for patient/lead reads, changes and exports | SEC-09 | M |
| 2.3 | Idle session timeout; optional TOTP 2FA for owners/managers | SEC-10 | M |
| 2.4 | Security headers: CSP, HSTS (after HTTPS verified), frame-ancestors | SEC-02/14 | S |
| 2.5 | Data-protection review against Egypt's Personal Data Protection Law (Law 151/2020): consent, retention, export/delete requests | — | M (legal input) |
| 2.6 | Backups + restore drill; encrypted at rest | — | S |

## Phase 3 — Integrations

| # | Item | Refs | Complexity |
| --- | --- | --- | --- |
| 3.1 | WhatsApp Business API (send + inbound webhook), then Instagram/Messenger | A-12 | L |
| 3.2 | SMS / e-mail provider for campaigns and reminders | A-12 | M |
| 3.3 | Optional LLM behind the existing AI interfaces (same request/response shapes, human approval kept, no invented numbers) | 02 | L |

## Phase 4 — Quality & scale

| # | Item | Refs | Complexity |
| --- | --- | --- | --- |
| 4.1 | Vitest for TS engines; Playwright smoke tests (AR + EN, mobile width) | T-01 | M |
| 4.2 | Parity tests for mirrored TS/Python engines | A-02 | M |
| 4.3 | Split the largest components when touched | F-05 | M |
| 4.4 | Refresh README / runbooks; deployment guide | F-08 | S |

## Decisions needed from you before Prompt 02

1. Approve the **first commit** (and which Git host/remote).
2. Approve **dev dependencies**: ESLint + `eslint-config-next`, Prettier, `ruff` (and later Vitest/Playwright).
3. Confirm deleting or moving the root **`*.zip` archives** and `backend/db.backup.sqlite3`.
4. Target hosting (e.g. a VPS with Docker, or managed platform) and database (managed PostgreSQL?).
5. Whether demo mode must remain deployable publicly (if yes, as a separate, clearly labelled deployment).
