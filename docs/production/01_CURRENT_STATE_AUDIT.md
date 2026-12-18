# 01 — Current State Audit

_Prompt 01 · audit date 2026-12-17 · scope: whole repository (excluding `node_modules`, `backend/.venv`, build output, and the environment files `.env`, `.env.local`, `backend/.env`, which were deliberately **not opened**)._

## Current status

MedMind AI is a **feature-complete, demo-grade** bilingual clinic CRM with two interchangeable data backends:

| Area | State |
| --- | --- |
| Frontend | Next.js 16.4.6 (App Router, Turbopack), React 19.3, TypeScript 5.9 (`strict: true`), Tailwind v4, Radix UI, TanStack Query, Zustand. 119 TS/TSX files, ≈26.6k lines. 14 screens + login. Builds cleanly. |
| Backend | Django 5.2.19 LTS + DRF 3.18.3, Python 3.13, SQLite. ≈4.5k lines (excl. migrations). 7 migrations, 19 models. |
| Modes | `NEXT_PUBLIC_API_MODE=mock` (default; in-browser DB in `localStorage`, no auth) and `=django` (session auth, roles, branch scoping). |
| AI | Rule-based and deterministic in both modes — **no external LLM / API keys**. Drafts are never sent without a human click. |
| Tests | 24 original Django API tests + 17 added in this milestone = **41** (40 pass, 1 documented expected failure). No frontend tests. |
| Version control | Was **not** a Git repository. Initialised in this milestone; **nothing committed**. |
| Product scope | "Operations only": prices, payments, revenue and marketing spend were removed (migration `0007_operations_only`); appointments carry 1–5★ ratings. |

## Inventory

### Frontend (`src/`)
| Path | Role |
| --- | --- |
| `app/(app)/*/page.tsx` | 14 thin route files → feature views; `app/login` |
| `features/<module>/` | 16 modules: dashboard, inbox, leads, pipeline, patients, appointments, tasks, automations, campaigns, analytics, ai-analyst, ai-receptionist, team, settings, auth, records |
| `lib/api/index.ts` | **Single API facade** — every function has a mock branch and an HTTP branch |
| `lib/api/http.ts` | Fetch client: same-origin `/api`, CSRF header, 401 → `/login`, typed `ApiError` |
| `lib/mock-api/` | In-browser backend: `db.ts` (localStorage, versioned, time-shifting), 11 handler files, `automation-engine.ts`, `campaign-core.ts`, `derive.ts` |
| `mock-data/generate.ts` | Deterministic demo generator (990 lines), `DB_VERSION = 18` |
| `lib/clinic-settings.ts`, `hooks/use-clinic-settings.ts` | Working hours / booking rules store shared by calendar, booking and AI receptionist |
| `i18n/en.ts`, `i18n/ar.ts` | 1.3k lines each; `ar` is typed as `Dictionary`, so missing Arabic keys fail the typecheck |
| `components/ui`, `components/shared`, `components/layout` | Design system (medQ red `#CA3433`), shell, auth gate |

### Backend (`backend/`)
| Path | Role |
| --- | --- |
| `config/settings.py` | Env-driven settings; reads `backend/.env` (real env wins) |
| `crm/models.py` | Branch, Staff, Service, Lead, Patient, Appointment, Conversation, Message, Task, Note, Activity, Document, Automation, AutomationRun, Campaign, ClinicSettings (+ `PrefixedModel`, `SearchableMixin`) |
| `crm/api/` | 9 view modules, `auth.py` (roles/branch), `present.py` (camelCase JSON), `errors.py`, `params.py`, `urls.py` (~70 routes) |
| `crm/services/` | ai, automations, campaigns, clinic_settings, dashboard, records, activity, seed |
| `crm/management/commands/` | `seed_demo`, `run_automations` (cron) |
| `crm/fixtures/demo.json` | Demo data exported from the TS generator (`npm run export-demo`) |

### API surface (Django, all under `/api/`, trailing slash optional)
auth (csrf, login, logout, me) · reference · dashboard · leads (+detail, stage, bulk-stage/assign/delete) · patients (+detail, tags, bulk-update/delete, documents) · documents · appointments · conversations (+counts, messages, read, assign, resolve, ai/draft, ai/summary, ai/dismiss) · reply-templates · automations (+preview, runs, run) · campaigns (+audience-preview, send, recipients) · analytics/dataset · settings · staff · branches · services · tasks (+query, counts, bulk) · notes · search · notifications · nav-counts · demo/reset. Evidence: `backend/crm/api/urls.py`.

### Environment variables (names only — from `.env.example`, `backend/.env.example` and code)
| Variable | Used by | Note |
| --- | --- | --- |
| `NEXT_PUBLIC_API_MODE` | `src/lib/api/http.ts` | `mock` (default) / `django`; **build-time** |
| `NEXT_PUBLIC_API_URL` | `http.ts` | default `/api` |
| `DJANGO_URL` | `next.config.ts` | proxy target, default `http://127.0.0.1:8000` |
| `NEXT_DIST_DIR`, `PORT` | `next.config.ts`, `scripts/dev-django.mjs` | dev conveniences |
| `DJANGO_SECRET_KEY`, `DJANGO_DEBUG`, `DJANGO_ALLOWED_HOSTS`, `DJANGO_CSRF_TRUSTED_ORIGINS` | `backend/config/settings.py` | |
| `MEDMIND_DEMO_PASSWORD` | `settings.py`, `seed_demo` | password given to seeded logins |
| `DJANGO_LOG_LEVEL`, `DJANGO_SECURE_SSL_REDIRECT`, `DJANGO_HSTS_SECONDS`, `DJANGO_BEHIND_HTTPS_PROXY` | `settings.py` | **new in this milestone**, production-only |

### Documentation
`README.md` (partly outdated — see F-08), `backend/README.md`, `WORKFLOW.md`, `AGENTS.md` (auto-written by `next dev`).

## Findings

| ID | Finding | Severity | Evidence | Recommended solution | Dependencies | Complexity |
| --- | --- | --- | --- | --- | --- | --- |
| F-01 | No version control until this audit; no history, no branches, no CI | **High** | `git rev-parse` failed before init | First commit after review (needs your approval), then protected `main` + CI | Git host (GitHub/GitLab) | S |
| F-02 | ~1.6 GB of archives and backups in the project root | Medium | `.next-build.zip` (861 MB), `.next-django.zip` (601 MB), `scripts.zip` (163 MB), `next.config.zip`, `backend/db.backup.sqlite3` | Move out of the repo or delete after you confirm; now git-ignored | Your confirmation | S |
| F-03 | Business logic implemented twice (TS mock + Python) | Medium | `lib/mock-api/automation-engine.ts` ↔ `crm/services/automations.py`; `campaign-core.ts` ↔ `services/campaigns.py`; `handlers/ai.ts` ↔ `services/ai.py`; `handlers/dashboard.ts` ↔ `services/dashboard.py`; `lib/clinic-settings.ts` ↔ `services/clinic_settings.py` | Treat Django as source of truth in production; keep mock for demos only; add parity tests (started: `DemoDjangoConsistencyTests`) | — | M |
| F-04 | Analytics computes in the browser from a full raw dataset | Medium | `crm/api/views_analytics.py::dataset` returns all leads/patients/appointments/messages; `src/features/analytics/compute.ts` (859 lines) | Server-side aggregation endpoints with date filters before real data volumes | Prompt 02+ | L |
| F-05 | Large components (600–940 lines) | Low | `ai-analyst/engine.ts` 935, `analytics/compute.ts` 859, `settings-view.tsx` 844, `patient-profile.tsx` 832, `inbox/thread.tsx` 760 | Split by section when next touched; no urgent need | — | M |
| F-06 | No ESLint, Prettier or EditorConfig; no Python linter | Medium | `package.json` (no lint script/deps), no `eslint.config.*` | Add `eslint` + `eslint-config-next`, Prettier, `ruff` — **requires dependency approval** | Approval | S |
| F-07 | No CI pipeline | Medium | No `.github/`, no pipeline files | CI: typecheck, strict typecheck, build, `manage.py test`, `makemigrations --check` | F-01 | S |
| F-08 | README is out of date | Low | `README.md` says "15 API tests", lists Phase 2–3 screens as "coming soon" | Refresh README after Prompt 02 decisions | — | S |
| F-09 | Demo-data generator produces emails on real providers | Low | `src/mock-data/generate.ts:122` (`gmail.com`, `yahoo.com`, …) → `backend/crm/fixtures/demo.json` | Use `example.com`/`.test` domains so demo data can't match real people | — | S |
| F-10 | Unreviewed image in project root | Low | `image-1794999238995.jpg` (800×500) | Confirm purpose; now git-ignored | You | S |

## Changes made in this milestone (summary)
See `04_TESTING_REPORT.md` and the final report for the full list: `git init`, new `.gitignore`, `typecheck:strict` script, 3 unused imports removed, JSON 500 handler + logging, production-only security settings, a date-dependent test fixed, 17 new tests.
