# 16 — Deployment Guide

_Prompt 04. **Nothing has been provisioned, bought or exposed publicly.** Everything below was built and run **locally** in Docker, bound to `127.0.0.1` only. Paid infrastructure waits for your approval._

## 1. Hosting options (evaluation)

> **Deployment model:** every customer (clinic or clinic group) gets its **own** deployment on its **own** host, with its own database, secrets and backups. The options below apply **per customer**. Customer-owned cloud and on-premise hosting are also supported (doc 24 §3). The steps in this guide are repeated for each customer, with the naming conventions in doc 24 §4.

Prices are rough monthly figures. Confirm them with each provider before buying.

| Option | What | Approx. cost / month | Pros | Cons |
| --- | --- | --- | --- | --- |
| **A. One VPS + Docker Compose (this repo)** | 1 server (2–4 vCPU, 4–8 GB RAM, 80 GB SSD) runs proxy, web, API, worker, PostgreSQL and backups. Offsite backup bucket | **$20–60** + storage $1–5 | Cheapest. Everything here is tested against it. Can be hosted **in Egypt** with a local provider | You patch the OS. A single server is a single point of failure (mitigated by tested backups: RTO 4 h) |
| B. VPS for the app + **managed PostgreSQL** | Same, with the database as a managed service (automatic backups, point-in-time recovery) | $60–150 | Better RPO (minutes) and easy DB failover | Managed databases are usually **outside Egypt**, so a PDPC cross-border permit is needed |
| C. PaaS (Render / Railway / Fly) | Platform runs the containers and the database | $50–150 | Little server work | Data outside Egypt, less control, worker and cron pricing |
| D. Hyperscaler (AWS ECS + RDS, Azure) | Fully managed, multi-AZ | $150–400+ | Scale and high availability | Cost, complexity; no Egypt region at most hyperscalers, so a cross-border permit is needed |

**Recommendation.**

- **Pilot:** Option **A** on one VPS.
  - If a reliable provider with an **Egyptian data centre** is available, host there. That avoids a cross-border transfer of health data (Law 151/2020: transfers need a PDPC licence or permit plus explicit consent).
  - Otherwise use an EU region and get the transfer permit first.
  - Add an offsite, encrypted backup bucket.
- **Production (several clinics or higher availability):** move to **B**: managed PostgreSQL with point-in-time recovery, in the same jurisdiction decision. The same images run unchanged with `DATABASE_URL` pointed at the managed database.

**Decision needed from you:** hosting provider and data location. No account has been created and nothing has been purchased.

## 2. What runs

```
Internet ──443──► proxy (Caddy: HTTPS, Let's Encrypt, security headers)
                    ├── /api/*, /admin/*  ──► backend (gunicorn + Django, non-root, read-only FS)
                    ├── /static/*         ──► admin assets (volume)
                    └── everything else   ──► frontend (Next.js standalone, non-root, read-only FS)
internal network (no internet, no published ports):
    backend · worker · db (PostgreSQL 17) · backup (pg_dump daily + media archive)
worker also has egress for Meta / Twilio / Anthropic
```

| File | Purpose |
| --- | --- |
| `docker-compose.prod.yml` | The whole stack: networks, volumes, health checks, secrets, resource-safe defaults |
| `backend/Dockerfile`, `backend/docker-entrypoint.sh` | API / worker / migrate image (Python 3.13, gunicorn 27, user 10001) |
| `Dockerfile` | Web app image (Node 22, Next.js standalone, user `node`) |
| `deploy/caddy/Caddyfile` | HTTPS and routing |
| `deploy/env/production.env.example` | Every setting, with no secrets |
| `deploy/backup/*.sh` | Backup, restore verification, restore |
| `deploy/scripts/new-customer.sh` | Prepares a **new customer's** env file and fresh secrets on its own host |
| `deploy/scripts/deploy.sh`, `rollback.sh` | Release and rollback for **this** customer (registry or source mode) |
| `deploy/scripts/make-bundle.sh` | Deploy bundle for a release: compose file + scripts, **no source, no secrets** |
| `deploy/scripts/register-entry.sh` | One CSV line for QNT's deployment register (no secrets, no patient data) |
| `deploy/tests/test-scripts.sh` | Tests of the scripts' customer-isolation rules (CI job *Deployment scripts*) |
| `deploy/local-test/` | The local production-like test (127.0.0.1:8443) |
| `.github/workflows/ci.yml` | CI checks on every pull request |
| `.github/workflows/release.yml` | On a version tag: builds the images once, pushes them to QNT's **private** registry, attaches the deploy bundle to a draft release |
| `.github/workflows/deploy.yml` | Manual, approved deploy of one release to **one customer** (GitHub environment = customer slug) |

**Container security.**

- Non-root users and read-only root filesystems.
- `no-new-privileges`, all Linux capabilities dropped (the proxy keeps only `NET_BIND_SERVICE`).
- Secrets are mounted as files (`/run/secrets/*`), not passed as environment variables.
- PostgreSQL has no published port.
- Logs are rotated (5 × 20 MB per container).

## 3. Server preparation (per customer, when approved)

Every customer gets its **own** host (doc 24 §2–3). Repeat this section for each customer.

1. Create the server (Ubuntu 24.04 LTS), with an SSH key only, no password login.
   - Firewall: allow 22 from QNT's admin IPs only, plus 80 and 443.
   - Enable automatic security updates (`unattended-upgrades`).
2. Install Docker Engine and the Compose plugin from Docker's official repository.
3. Create a deploy user in the `docker` group and a folder `/srv/medmind`.
   - **Registry mode (default, required on customer-owned or on-premise hosts):** the folder only receives the deploy bundle (`deploy.yml` ships it on every release). Log in once to the private registry with a **read-only** token: `docker login ghcr.io -u <qnt-bot> --password-stdin`.
   - **Source mode (QNT-managed hosts only):** `git clone` the repository into the folder.
4. DNS: create an `A` record for the customer's app domain pointing to the server IP. Caddy obtains the certificate automatically once DNS resolves.
5. Configuration and secrets, generated **for this customer only** (never copied from another customer):
   ```sh
   ./deploy/scripts/new-customer.sh nile-dental app.niledental.com ghcr.io/qnt-tech/medmind   # omit the prefix for source mode
   ```
   - It writes `deploy/env/production.env` (slug, compose project `medmind-<slug>`, domain, image prefix) and random `deploy/secrets/{db_password,database_url,django_secret_key}` (mode 600).
   - It refuses to run if the host already has an env file or secrets.
   - Store a copy of the secrets in QNT's password manager under the customer's name.
6. Fill in SMTP, `MEDMIND_ADMINS` and `ACME_EMAIL` in `production.env`. Leave channel credentials empty until each channel is set up with **the clinic's own accounts** (docs 11, 12; ADR-005).

## 4. First deploy

```sh
./deploy/scripts/deploy.sh v1.0.0          # images → preflight → backup → migrate → start → health
docker compose -f docker-compose.prod.yml --env-file deploy/env/production.env \
  run --rm backend bootstrap_clinic --clinic-en "..." --clinic-ar "..." --branch-en "..." --branch-ar "..." \
  --owner-en "..." --owner-ar "..." --owner-email owner@clinic.example
./deploy/scripts/register-entry.sh         # paste the line into QNT's deployment register
```

- `deploy.sh` refuses to run without `MEDMIND_CUSTOMER`. In registry mode it also refuses a deploy bundle of another release. `preflight` blocks a missing or invalid customer slug, demo data, debug mode and unsafe settings.
- The owner receives a one-time "set your password" e-mail. They then add branches, services, staff, doctor schedules and clinic hours. The clinic's name, branches and hours are used in reply templates automatically (no code change per customer).
- No demo data and **no demo UI** exist in a customer deployment: `MEDMIND_ALLOW_DEMO_DATA=0`, and `/api/v1/app/config/` returns `demo: false`, which hides the demo account shortcuts and "Reset demo data".

## 5. Releases (one build, many customers)

1. A pull request runs CI (`ci.yml`): lint, strict types, unit tests, build, Django checks, the migration check, the full test suite on PostgreSQL 17, the deployment-script tests and both Docker images.
2. Merge to the protected `main` branch, then tag (`v1.0.1`) with release notes: features, fixes, **migration notes** (schema change? code-only rollback possible?) and a **security** flag.
3. `release.yml` runs on the tag. It builds both images **once**, pushes them to QNT's **private** registry, and attaches the deploy bundle to a draft release.
4. For each customer, in the agreed maintenance window and in waves (doc 24 §7): **Actions → Deploy → Run workflow** (`deploy.yml`), enter the **customer slug** and the tag.
   - A **required QNT reviewer approves** that customer's environment.
   - The job ships the bundle and runs `deploy.sh` on that customer's host only.
5. Nothing deploys automatically: no deploy runs on push, merge or tag.

**Branch protection (set in GitHub → Settings → Branches → `main`):**

- require a pull request with 1 approval;
- require the status checks *Frontend*, *Backend*, *Security scans*, *Deployment scripts* and *Docker images*;
- require the branch to be up to date;
- no force-push, no deletion;
- include administrators.

**One GitHub environment per customer deployment**, named exactly like its slug (`nile-dental`, `nile-dental-pilot`), each with:
- required reviewers;
- deployments only from protected branches and tags;
- **that customer's secrets only**: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`, `DEPLOY_PATH`;
- variable `DEPLOY_MODE`: `registry` (default) or `source`.

**Rollback:** `./deploy/scripts/rollback.sh` returns this customer to its previous release.
- Migrations so far only add tables and columns, so older code runs on the newer schema.
- When a release can't guarantee that, its notes must say so, and rollback becomes a restore (doc 18).
- Every deploy and rollback is appended to `deploy/.releases/history.log` on the host.

## 6. Verified locally (2026-12-18)

| Check | Result |
| --- | --- |
| Both images build (`docker compose build`) | ✅ backend 292 MB, frontend 316 MB |
| Migrations 0001–0009 on **PostgreSQL 17** from an empty database | ✅ This was the pending item from Prompt 02 |
| Every service healthy (db, backend, worker, frontend, proxy; backup running) | ✅ |
| HTTPS through the proxy (`localhost:8443`, Caddy internal certificate): `/login`, `/dashboard`, `/api/v1/health/`, `/admin/login/`, `/static/…` → 200; `/api/v1/auth/me/` → 401 | ✅ |
| Security headers (HSTS, nosniff, DENY, Referrer-Policy, Permissions-Policy; no `Server` or `X-Powered-By`) | ✅ |
| Only `127.0.0.1:8443` published; port 80 and PostgreSQL not reachable from the host | ✅ |
| `bootstrap_clinic` on the empty production database | ✅ |
| Backup → restore verification on PostgreSQL | ✅ checksum + row counts match; full restore drill back to ready in 10 s (doc 18 §6) |
| Full test suite inside the production image against PostgreSQL 17 | ✅ 129 tests OK (doc 21) |
| Invite link → set password → sign in over HTTPS; `Secure` + `HttpOnly` cookies; write with CSRF 201, without 403 | ✅ |

**Not verified:**

- a real domain with a Let's Encrypt certificate;
- a real SMTP provider;
- running on a cloud server;
- GitHub Actions itself. The workflows are written, but the repository has no commits or remote yet, so they have never run.
