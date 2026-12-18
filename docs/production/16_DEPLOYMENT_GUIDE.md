# 16 — Deployment Guide

_Prompt 04. **Nothing has been provisioned, bought or exposed publicly.** Everything below was built and run **locally** in Docker, bound to `127.0.0.1` only. Paid infrastructure waits for your approval._

## 1. Hosting options (evaluation)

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
| `deploy/scripts/deploy.sh`, `rollback.sh` | Release and rollback |
| `deploy/local-test/` | The local production-like test (127.0.0.1:8443) |
| `.github/workflows/ci.yml`, `deploy.yml` | CI checks; manual, approved deployment |

**Container security.**

- Non-root users and read-only root filesystems.
- `no-new-privileges`, all Linux capabilities dropped (the proxy keeps only `NET_BIND_SERVICE`).
- Secrets are mounted as files (`/run/secrets/*`), not passed as environment variables.
- PostgreSQL has no published port.
- Logs are rotated (5 × 20 MB per container).

## 3. Server preparation (when approved)

1. Create the server (Ubuntu 24.04 LTS), with an SSH key only, no password login.
   - Firewall: allow 22 from your IP, plus 80 and 443.
   - Enable automatic security updates (`unattended-upgrades`).
2. Install Docker Engine and the Compose plugin from Docker's official repository.
3. Create a deploy user in the `docker` group, then `git clone` the repository to `/srv/medmind`.
4. DNS: create an `A` record for `app.<clinic-domain>` pointing to the server IP. Caddy obtains the certificate automatically once DNS resolves.
5. Secrets (on the server only):
   ```sh
   install -d -m 700 deploy/secrets
   openssl rand -base64 32 | tr -d '\n' > deploy/secrets/db_password
   printf 'postgres://medmind:%s@db:5432/medmind' "$(cat deploy/secrets/db_password)" > deploy/secrets/database_url
   openssl rand -base64 64 | tr -d '\n' > deploy/secrets/django_secret_key
   chmod 444 deploy/secrets/*      # readable inside containers; the folder itself stays 700
   ```
6. `cp deploy/env/production.env.example deploy/env/production.env`, then fill in the domain, SMTP and `MEDMIND_ADMINS`. Leave the channel credentials empty until each channel is set up (docs 11 and 12).

## 4. First deploy

```sh
./deploy/scripts/deploy.sh v1.0.0          # build → preflight → backup → migrate → start → health
docker compose -f docker-compose.prod.yml --env-file deploy/env/production.env \
  run --rm backend bootstrap_clinic --clinic-en "..." --clinic-ar "..." --branch-en "..." --branch-ar "..." \
  --owner-en "..." --owner-ar "..." --owner-email owner@clinic.example
```

- The owner receives a one-time "set your password" e-mail.
- They then add branches, services, staff, doctor schedules and clinic hours in Settings and Team. Staff get their own invite e-mails.
- No demo data exists in production (`MEDMIND_ALLOW_DEMO_DATA=0` and `preflight` blocks it).

## 5. Releases

1. A pull request runs CI (`ci.yml`): lint, strict types, unit tests, build, Django checks, the migration check, the full test suite on PostgreSQL 17, and both Docker images.
2. Merge to the protected `main` branch, then tag (`v1.0.1`).
3. **Actions → Deploy → Run workflow** (`deploy.yml`): pick the environment and tag. A **required reviewer approves** the environment, then the server runs `deploy.sh`.
4. Nothing deploys automatically: no deploy runs on push or merge.

**Branch protection (set in GitHub → Settings → Branches → `main`):**

- require a pull request with 1 approval;
- require the status checks *Frontend*, *Backend* and *Docker images*;
- require the branch to be up to date;
- no force-push, no deletion;
- include administrators.

**Environments `pilot` and `production`:** required reviewers, and deployments only from protected branches and tags.

**Rollback:** `./deploy/scripts/rollback.sh` returns to the previous tag. Migrations so far only add tables and columns, so older code runs on the newer schema. When a release can't guarantee that, its notes must say so, and rollback becomes a restore (doc 18).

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
