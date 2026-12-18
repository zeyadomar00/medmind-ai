# 35 — Customer Installation Package

_2026-12-18. The single entry point for installing MedMind AI for a new customer. Each customer gets a **dedicated deployment** (own server or VM, PostgreSQL, storage, secrets, backups and channel accounts); nothing is shared between customers (doc 24). This package links the detailed guides instead of repeating them._

> **Zero-cost rule (until the first paying customer):** nothing here is bought in advance. Each paid item is bought only after the customer signs and pays the setup fee, preferably **in the customer's name** (doc 37).

## 1. Server requirements
| Item | Minimum (1 branch, ≤10 staff) | Recommended (clinic group, 2–5 branches) |
| --- | --- | --- |
| CPU / RAM | 2 vCPU / 4 GB | 4 vCPU / 8 GB |
| Disk | 40 GB SSD (encrypted volume if the provider offers it) | 80 GB SSD + separate backup disk |
| OS | Ubuntu 24.04 LTS, 64-bit | same |
| Network | Public IPv4, ports 80/443 open; 22 only from QNT admin IPs | same + static IP |
| Software | Docker Engine + Compose plugin (official repo) | same |

Container memory caps (overridable in `production.env`):
- backend 1 GB, worker 512 MB, frontend 512 MB, db 2 GB, proxy 256 MB, backup 512 MB.
- Measured on the local stack: backend ~120 MB idle.

## 2. What the customer provides
- A domain or sub-domain for the app (e.g. `app.clinic.com`) and access to its DNS.
- An SMTP account (invites, password resets, alerts). Any provider; their own domain recommended.
- For each messaging channel they want: their own Meta Business / WhatsApp Business account, Facebook Page / Instagram professional account, or Twilio account (doc 12).
- Clinic data: branches, services, hours, doctors and schedules, staff names and e-mails.
- Signed installation agreement and their legal readiness for patient data (docs/legal).

## 3. Install steps (summary)
1. **Server preparation:** doc 16 §3 (SSH keys only, firewall, unattended upgrades, Docker, deploy user).
2. **Per-customer config and secrets:**
   - run `./deploy/scripts/new-customer.sh <slug> <domain> ghcr.io/<org>/medmind`;
   - it writes `deploy/env/production.env` plus random secrets (mode 600) and refuses to overwrite.
3. **Environment file:** fill in
   - `DJANGO_EMAIL_*`, `DJANGO_DEFAULT_FROM_EMAIL`, `MEDMIND_ADMINS`, `ACME_EMAIL`;
   - optional `MEDMIND_WEBCHAT_ORIGINS` (the clinic website origin);
   - leave channel keys empty until step 7.
   - Full key list with comments: `deploy/env/production.env.example`.
4. **Domain + SSL:** an `A` record → server IP. Caddy obtains and renews the Let's Encrypt certificate automatically. HTTPS, HSTS and security headers are set in `deploy/caddy/Caddyfile`.
5. **Database and app:**
   - `./deploy/scripts/deploy.sh vX.Y.Z` runs in this order: pull images → `preflight` (blocks unsafe config) → backup → migrate → start → health.
   - PostgreSQL 17 runs in its own container with a named volume.
6. **Clinic bootstrap:** `bootstrap_clinic --clinic-en … --clinic-ar … --branch-en … --branch-ar … --owner-en … --owner-ar … --owner-email …`. The owner gets a set-password e-mail (use `--print-link` if SMTP is not ready yet).
7. **Channels:** WhatsApp/Messenger/Instagram via doc 12 with the customer's Meta app; Twilio SMS with the customer's account; e-mail channel `MEDMIND_EMAIL_CHANNEL=1`. Check each one on **Settings → Integrations** (status + "test connection").
8. **Website chat:** add the site origin to `MEDMIND_WEBCHAT_ORIGINS`, redeploy, and give the clinic the embed line (ADMIN_GUIDE §5).
9. **Backups:**
   - local schedule is automatic (`BACKUP_HOUR`, retention 14 daily / 8 weekly / 12 monthly);
   - set up the encrypted offsite copy with restic (doc 18 §4; a local path or second disk works with no cloud account);
   - run `verify-restore.sh` once and record the result.
10. **Register:** `./deploy/scripts/register-entry.sh` → QNT's private deployment register.

## 4. Updates and migrations
- Releases are tags `vX.Y.Z` built once by CI and pushed to the private registry (doc 39).
- Per customer: **Actions → Deploy**, enter slug + tag, then a reviewer approves. Or on the host: `deploy.sh vX.Y.Z`, which always backs up before migrating.
- Rollback: `rollback.sh`. If a release's notes say "schema not backward compatible", restore instead (doc 18 §5).

## 5. Restore
- `restore.sh <backup>` refuses a backup labelled for another customer (exit 4) and never runs against a database it was not told to replace.
- Procedure and test log: doc 18 §5–6.

## 6. Troubleshooting
| Symptom | Check |
| --- | --- |
| Site does not load / no certificate | DNS points to the server? Ports 80/443 open? `docker compose … logs proxy` |
| `deploy.sh` stops at preflight | Read the listed problem: domain, debug, demo data or customer slug |
| Owner got no e-mail | SMTP settings; `manage.py sendtestemail you@…`; or `bootstrap_clinic --print-link` |
| `/api/v1/health/ready/` 503 | Which check is false: database, migrations, worker heartbeat or backup age |
| Channel shows "not connected" | Credentials missing or wrong: Settings → Integrations → test connection; webhook signature secret |
| Website chat blocked by the browser | Site origin missing from `MEDMIND_WEBCHAT_ORIGINS` (exact scheme + host, no trailing slash) |
| Backup alert | `docker compose … logs backup`; free disk; `.last-verify` age |
More: doc 17 (operations), doc 20 (pilot).

## 7. Guides to hand over
- Owner/manager: `docs/guides/ADMIN_GUIDE.md`.
- Staff (Egyptian Arabic): `docs/guides/EMPLOYEE_GUIDE.md`; `docs/guides/USER_GUIDE.md`.
- Security checklist for the host: doc 19, doc 36.
- Legal drafts the clinic must review with its lawyer: `docs/legal/` (Privacy, Terms, DPA outline in DATA_HANDLING_POLICY §8, Patient consent, Retention, Incident response, Installation and Support agreements).

## 8. Try it locally first (free)
`deploy/local-test/README.md` runs the full production stack (Caddy HTTPS on `https://localhost:8443`, PostgreSQL, worker, backups) on a laptop with Docker only: `setup.sh` generates throw-away secrets.

## 9. Acceptance checklist (sign with the customer)
- [ ] `https://<domain>` loads with a valid certificate; `/api/v1/health/ready/` → `ok: true`.
- [ ] Owner set a password and signed in; password rules and session timeout explained.
- [ ] Branches, services, hours, doctors and schedules entered; a test appointment booked and cancelled.
- [ ] A staff member of branch A cannot see branch B.
- [ ] Each connected channel: one inbound test message received and one reply delivered **on the real channel** (recorded with date).
- [ ] AI receptionist: drafts need approval; emergency text escalates.
- [ ] Backup ran; `verify-restore` OK; offsite copy present.
- [ ] Alerts e-mail received by `MEDMIND_ADMINS`.
- [ ] Demo data absent (`/api/v1/app/config/` → `demo: false`).
