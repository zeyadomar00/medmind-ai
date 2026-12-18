# MedMind AI — Clinic CRM (Phase 1 demo)

A bilingual (English / Arabic, full RTL) AI-assisted CRM for multi-branch clinics.
Phase 1 is a **frontend-only demo** with realistic Egyptian mock data that runs entirely
in the browser, built so the data layer can be swapped for a Django REST API without
touching the UI.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build
npm run typecheck
```

No backend, keys or database are needed. Data is generated on first load and saved
in `localStorage` (`medmind.db`). **Reset demo data** (sidebar, bottom) restores it.

## What's in Phase 1

| Module | Highlights |
| --- | --- |
| **Dashboard** | 8 operational KPIs with period comparison (7d / 30d / 90d / 6m) incl. 90-day patient retention, leads and appointment-activity charts, funnel, sources, today's schedule, follow-ups, activity, rule-based AI insights (each shows the data it is based on) |
| **Leads** | Table with search, filters, sorting, paging, bulk assign / stage / export / delete, CSV export, detail drawer (timeline, conversations, notes, tasks, inline edits, tags) |
| **Pipeline** | dnd-kit Kanban (mouse, touch, keyboard), optimistic moves with undo, Lost column with reason, summary strip, filters, quick-add per stage |
| **Patients** | Table with filters, bulk actions, CSV export; profile with stats, AI summary + next action, timeline, conversations, appointments (book / confirm / complete → record the patient's 1–5★ rating), tasks, notes, documents (upload / delete) |
| **Inbox** | 3-column unified inbox (WhatsApp, Instagram, Messenger, web chat), 7 views, replies, internal notes, templates, AI assist (draft, improve, shorten, translate, summarize, next action), contact context panel |

Appointments, Tasks, Automations, Campaigns, Analytics, AI Business Analyst and
AI Receptionist show "coming soon" pages (Phase 2–3). Appointments can already be
booked from a patient profile, the inbox or **Create → New appointment**.

### AI in this demo

All AI features are **rule-based and deterministic**: they read the actual records and
never invent data. Every AI reply is placed in the composer as a draft and is only sent
after a staff member clicks **Approve & send**; sent messages are labelled "AI-assisted".
In production these functions become LLM endpoints with the same request/response shapes.

### Demo behaviours worth knowing

- Data is generated relative to *now*. On a new day, an untouched demo is regenerated; a
  demo you've edited is time-shifted so your changes are kept (history moves by the exact
  elapsed time, appointments by whole days).
- After your first reply in a conversation, the contact "types" and answers once, so the
  inbox feels alive. This only happens in mock mode.
- Language and theme switch without changing the URL. Numbers use Western digits in both
  languages.
- **Operations only.** MedMind tracks how the clinic runs — leads, patients, appointments,
  ratings, conversations and staff activity. It stores no prices, payments, revenue or
  marketing spend; the AI analyst says so plainly if asked about money, and the AI
  receptionist hands fee questions to a team member.

## Architecture

```
src/
  app/                    Next.js App Router pages (thin — they render a feature view)
  features/<module>/      Feature UI + TanStack Query hooks (api.ts)
  components/ui           Design-system primitives (Radix-based, shadcn-style)
  components/shared       Domain widgets (badges, filters, states…)
  lib/api/index.ts        ← single API facade used by the whole UI
  lib/api/http.ts         Fetch client for Django
  lib/mock-api/           In-browser "backend": db (localStorage), handlers, AI rules
  mock-data/              Seeds + deterministic generator
  i18n/                   en.ts / ar.ts dictionaries, formatters, RTL
  types/                  Domain + API types (mirror the REST payloads)
```

Every UI call goes through `src/lib/api/index.ts`. Each function has two branches:
the mock handler and the HTTP call. List endpoints return DRF-style pagination
(`{ count, page, pageSize, results }`).

## Django backend

A working Django REST backend lives in [`backend/`](backend/README.md): models, session
login with roles, per-branch access, the same demo data, and every endpoint below
(15 API tests). Quick start:

```powershell
npm run export-demo                                   # demo data → backend/crm/fixtures/demo.json
cd backend; .\.venv\Scripts\python manage.py seed_demo; .\.venv\Scripts\python manage.py runserver 8000
npm run dev:django                                    # UI on :3001 against Django (mock stays on :3000)
```

`npm run dev:django` sets `NEXT_PUBLIC_API_MODE=django`; requests go to `/api/*`, which
Next.js proxies to Django (`DJANGO_URL`, default `http://127.0.0.1:8000`). In Django mode
the app requires sign-in (`/login`) and staff only see their own branch unless they are
an owner or manager. See [backend/README.md](backend/README.md) for setup, logins and rules.

### Endpoints

All JSON is camelCase; the shapes match `src/types`:

| Area | Endpoints |
| --- | --- |
| Reference | `GET /reference/` (clinic, branches, staff, services, current user) |
| Dashboard | `GET /dashboard/?period=&branchId=` |
| Leads | `GET/POST /leads/`, `GET/PATCH /leads/:id/`, `GET /leads/:id/detail/`, `POST /leads/:id/stage/`, `POST /leads/bulk-stage/`, `/leads/bulk-assign/`, `/leads/bulk-delete/` |
| Patients | `GET/POST /patients/`, `GET/PATCH /patients/:id/`, `GET /patients/:id/detail/`, `GET /patients/tags/`, `POST /patients/bulk-update/`, `/patients/bulk-delete/`, `POST /patients/:id/documents/`, `DELETE /documents/:id/` |
| Appointments | `POST /appointments/`, `PATCH /appointments/:id/` (status; `rating` 1–5 on completed visits) |
| Conversations | `GET /conversations/`, `GET /conversations/counts/`, `GET/PATCH /conversations/:id/`, `POST /conversations/:id/messages/`, `/read/`, `/assign/`, `/resolve/` |
| AI assist | `POST /conversations/:id/ai/draft/`, `/ai/summary/`, `/ai/dismiss/`, `GET /reply-templates/` |
| Tasks & notes | `GET/POST /tasks/`, `PATCH /tasks/:id/`, `GET/POST /notes/` |
| Global | `GET /search/?q=`, `GET /notifications/`, `GET /nav-counts/?branch=`, `POST /demo/reset/` |
| Auth | `GET /auth/csrf/`, `POST /auth/login/`, `POST /auth/logout/`, `GET /auth/me/` |

The mock handlers in `src/lib/mock-api/handlers/` and the Django views in `backend/crm/api/`
implement the same filtering, side effects (activities, stage changes, feedback) and shapes.

## Stack

Next.js 16 (App Router, Turbopack) · React 19 · TypeScript · Tailwind CSS v4 ·
Radix UI · TanStack Query · Zustand · React Hook Form + Zod · Recharts · dnd-kit ·
cmdk · sonner · Lucide · IBM Plex Sans Arabic / Inter.
