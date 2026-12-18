# MedMind AI — Django REST backend

Django 5.2 + Django REST Framework. Serves every endpoint the frontend calls in
`NEXT_PUBLIC_API_MODE=django`, with session login, roles and per-branch access.
SQLite for development (switch `DATABASES` in `config/settings.py` for PostgreSQL).

## First-time setup (Windows / PowerShell)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python manage.py migrate
cd ..; npm run export-demo; cd backend      # writes crm/fixtures/demo.json from the frontend generator
.\.venv\Scripts\python manage.py seed_demo  # loads it (dates moved to today) + creates staff logins
```

## Run

```powershell
# terminal 1 — API on :8000
cd backend; .\.venv\Scripts\python manage.py runserver 8000
# terminal 2 — UI against the API on :3001 (the mock demo keeps running on :3000 with `npm run dev`)
npm run dev:django
```

Next.js proxies `/api/*` to Django (`next.config.ts`, override with `DJANGO_URL`),
so the session and CSRF cookies are same-origin — no CORS setup needed.

Admin: http://localhost:8000/admin (owner and manager accounts have access).

## Demo logins

Every staff member gets a login: **username = their email**, password =
`MedMind-Demo-2026` (set `MEDMIND_DEMO_PASSWORD` before seeding to change it).
These are local test credentials only — set real passwords before any shared deployment.

| Role | Email | Sees |
| --- | --- | --- |
| Owner | hesham.fawzy@cmc-eg.com | all branches, admin, delete, reset |
| Manager | omar.khaled@cmc-eg.com | all branches, delete, reset |
| Receptionist | salma.tarek@cmc-eg.com | Maadi only |
| Patient coordinator | rana.essam@cmc-eg.com | Nasr City only |
| Doctor | ahmed.hassan@cmc-eg.com | Nasr City only, read-mostly |

## Access rules

| | Owner / Manager | Receptionist / Coordinator | Doctor |
| --- | --- | --- | --- |
| Branches | any (`?branchId=` or all) | own branch only | own branch only |
| Leads: create / edit / stage / bulk | ✓ | ✓ | read only |
| Patients: create / edit / bulk update | ✓ | ✓ | tags & status only |
| Delete leads / patients, reset demo | ✓ | — | — |
| Appointments, tasks, notes, inbox | ✓ | ✓ | ✓ |

Records outside a user's branch return **403**; list endpoints are filtered silently.

## Layout

```
config/            settings, root urls
crm/models.py      domain models (string IDs like "ld_…", bilingual *_en / *_ar fields)
crm/api/           views (one module per area), auth & scoping, JSON presenters, urls
crm/services/      seed loader, dashboard & insights, inbox AI rules, shared domain ops
crm/tests.py       API tests (auth, scoping, permissions, flows) — `manage.py test crm`
```

The JSON shapes match `src/types` exactly (camelCase, `{en, ar}` names, DRF-style
pagination `{count, page, pageSize, results}`), so the UI needs no adapter.

## Not production-ready yet

- **AI** is the same rule-based logic as the mock (`crm/services/ai.py`); replace with LLM calls, keeping the return shapes.
- **Channels**: sending a message stores it; wire WhatsApp / Meta / web-chat gateways and inbound webhooks.
- **Documents** store metadata only; add file storage (S3 or similar) and signed URLs.
- **Login** has no rate limiting or 2FA; add django-axes (or similar) and HTTPS-only cookies.
- **Database**: move to PostgreSQL and add `select_for_update` to the appointment-conflict check.
