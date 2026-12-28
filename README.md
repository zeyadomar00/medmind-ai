# MedMind AI — Clinic CRM

Bilingual (Arabic RTL / English) clinic management and patient-communication software for Egyptian clinics and clinic groups. Owned, installed and maintained by **QNT TECH**.

**Not SaaS.** Every customer (one clinic or a clinic group) gets its **own dedicated deployment**: its own app, PostgreSQL database, file storage, credentials, backups and channel accounts. Branches live inside one customer's deployment, with branch-level permissions. See [docs/production/24_DEPLOYMENT_MODEL.md](docs/production/24_DEPLOYMENT_MODEL.md).

![MedMind dashboard](docs/images/01-dashboard.png)

## Screenshots

All screenshots use the built-in demo clinic (generated sample data, no real patients).

| | |
| --- | --- |
| **Unified Inbox** — AI draft waiting for staff approval<br>![Inbox](docs/images/02-inbox.png) | **Patient profile** — AI summary, visits, marketing opt-out<br>![Patient profile](docs/images/06-patient-profile.png) |
| **Leads**<br>![Leads](docs/images/03-leads.png) | **Pipeline**<br>![Pipeline](docs/images/04-pipeline.png) |
| **Patients**<br>![Patients](docs/images/05-patients.png) | **Appointments**<br>![Appointments](docs/images/07-appointments.png) |
| **Tasks**<br>![Tasks](docs/images/08-tasks.png) | **Automations**<br>![Automations](docs/images/09-automations.png) |
| **Campaigns**<br>![Campaigns](docs/images/10-campaigns.png) | **Analytics**<br>![Analytics](docs/images/11-analytics.png) |
| **AI Business Analyst**<br>![AI Business Analyst](docs/images/12-ai-analyst.png) | **AI Receptionist**<br>![AI Receptionist](docs/images/13-ai-receptionist.png) |
| **Team**<br>![Team](docs/images/14-team.png) | **Settings**<br>![Settings](docs/images/15-settings.png) |
| **Sign in**<br>![Sign in](docs/images/00-login.png) | **Arabic (RTL) dashboard**<br>![Arabic dashboard](docs/images/16-dashboard-ar.png) |
| **Arabic inbox**<br>![Arabic inbox](docs/images/17-inbox-ar.png) | **Arabic patients**<br>![Arabic patients](docs/images/18-patients-ar.png) |

## Modules

| Area | What it does |
| --- | --- |
| Dashboard | Operational KPIs by period and branch, funnel, sources, today's schedule, follow-ups, AI insights tied to real data |
| Unified Inbox | WhatsApp, Instagram, Messenger, SMS (Twilio) and website live chat in one place; notes, templates, assignment, AI drafts that staff approve |
| Leads and Pipeline | Lead table, Kanban pipeline with undo, follow-ups, stale-lead rules, auto-assign |
| Patients | Profiles, timeline, conversations, appointments, ratings, tasks, notes, documents (metadata) |
| Appointments and Doctor Scheduling | Day/week views, per-branch doctor schedules and time off, conflict-safe booking (row locks on PostgreSQL) |
| Tasks, Automations, Campaigns | Task lists; trigger → condition → action automations with run history; campaigns that skip patients who opted out of marketing (STOP / إلغاء الاشتراك, or staff toggle) |
| Analytics and AI Business Analyst | Database-backed answers with their sources; no arbitrary SQL; no invented metrics |
| AI Receptionist | Egyptian Arabic and English; real availability; books only offered slots; hands off medical, complaint and emergency messages; **staff approve every outgoing message** |
| Team and Settings | Roles (owner, manager, receptionist, doctor, …), invites, branches, services, hours, booking rules |

**Operations only:** no prices, payments, revenue or billing (intentionally removed).

## Run it locally (free, no accounts needed)

```powershell
npm install
npm run dev                 # static demo in the browser, synthetic data: http://localhost:3000
```

Against the Django backend (SQLite, synthetic Egyptian demo data):

```powershell
cd backend; python -m venv .venv; .\.venv\Scripts\pip install -r requirements.txt
.\.venv\Scripts\python manage.py migrate; .\.venv\Scripts\python manage.py seed_demo
.\.venv\Scripts\python manage.py runserver 8000
cd ..; npm run dev:django   # UI on http://localhost:3001 (proxies /api/* to Django)
```

Demo logins are in [backend/README.md](backend/README.md). Channels run **simulated** in development (`MEDMIND_SIMULATE_CHANNELS=1`) and the AI uses the built-in rules provider, so the demo needs no paid service. Real patient data must never be used in development.

Production-like stack on your machine (Docker, PostgreSQL 17, HTTPS on `127.0.0.1:8443`): [deploy/local-test/README.md](deploy/local-test/README.md).

## Tests

```powershell
npm run lint; npm run typecheck:strict; npm test; npm run build
cd backend; .\.venv\Scripts\python manage.py test crm     # SQLite; CI runs the same suite on PostgreSQL 17
sh deploy/tests/test-scripts.sh                            # deployment and backup scripts (Git Bash / Linux)
```

## Installing for a customer

Follow the installation package: [docs/production/35_CUSTOMER_INSTALLATION_PACKAGE.md](docs/production/35_CUSTOMER_INSTALLATION_PACKAGE.md). In short:

1. `deploy/scripts/new-customer.sh <slug> <domain> [image-prefix]` on the customer's host: env file and fresh secrets.
2. `deploy/scripts/deploy.sh vX.Y.Z`: images, preflight, backup, migrate, start, health checks.
3. `bootstrap_clinic` creates the clinic, the first branch and the owner (invite e-mail).

## Repository layout

```
src/                      Next.js 16 App Router UI (features/, components/, lib/api facade, i18n/)
backend/                  Django 5.2 + DRF API, worker, integrations, AI (crm/), settings (config/)
deploy/                   Caddy, env template, backup/restore, deploy/rollback/new-customer scripts, tests
docker-compose.prod.yml   One customer's production stack
.github/                  CI, release (private GHCR images), per-customer deploy, templates, Dependabot
docs/production/          Architecture, security, operations, backup, release and installation docs (01–39)
docs/legal/               Draft legal documents (need an Egyptian lawyer's review)
docs/guides/              Admin, employee and user guides
```

Every UI call goes through `src/lib/api/index.ts` (mock handler or HTTP). Shapes match `src/types`.

## Releases and contributions

- Branch `main` is production; work happens on short-lived branches with pull requests. See [CONTRIBUTING.md](CONTRIBUTING.md).
- Version tags `vMAJOR.MINOR.PATCH` build the release images once (`release.yml`); each customer is deployed separately with approval (`deploy.yml`). Policy: [docs/production/39_RELEASE_AND_MAINTENANCE_POLICY.md](docs/production/39_RELEASE_AND_MAINTENANCE_POLICY.md).
- Security issues: [SECURITY.md](SECURITY.md).

## Stack

Next.js 16 · React 19 · TypeScript · Tailwind CSS v4 · Radix UI · TanStack Query · Zustand · React Hook Form + Zod · Recharts · dnd-kit · Django 5.2 · Django REST Framework 3.18 · PostgreSQL 17 · gunicorn · Caddy · Docker Compose.

Proprietary software © QNT TECH. All rights reserved.
