# 24 — Deployment Model: Dedicated Deployment per Customer

_Status: **approved and implemented** (product decision confirmed 2026-12-18; findings F1–F9 resolved, doc 27). Decision records: doc 25. Validation: doc 28._

## 1. The product model

**MedMind AI is not a SaaS platform.** QNT sells and deploys it **independently for each customer**. A customer is one clinic or one clinic group.

| | Dedicated deployment (this product) | SaaS (not used) |
| --- | --- | --- |
| Database | one PostgreSQL per customer | one shared database with a tenant column |
| Servers | one stack per customer | shared application servers |
| Secrets, keys, backups | per customer | shared |
| Cross-customer access | impossible by construction: no shared component holds patient data | prevented by application code only |
| Billing | contract / licence, outside the software | subscriptions inside the app |
| Updates | released by QNT, applied per customer under control | everyone at once |

**Inside one customer deployment:** many branches, many staff, branch-level permissions (see §5).

## 2. What one deployment contains

```
                 Customer "nile-dental"  (one server or one customer cloud account)
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │  Caddy (HTTPS, app.nile-dental.example)                                      │
 │     ├── frontend  (Next.js)                                                  │
 │     └── backend   (Django + gunicorn) ── worker (queues, automations, alerts)│
 │                         │                                                     │
 │                  PostgreSQL 17 (this customer only)                           │
 │  volumes: pgdata · media · static · backups · caddy                           │
 │  secrets: db password · Django secret key · channel tokens · AI key           │
 └──────────────────────────────────────────────────────────────────────────────┘
        │ encrypted offsite copy (own restic repository + own password)
        ▼
   object storage: bucket/prefix used by this customer only
```

| Component | Per customer | Where it is defined |
| --- | --- | --- |
| Frontend, backend, worker, proxy containers | ✅ | `docker-compose.prod.yml` |
| PostgreSQL database and `pgdata` volume | ✅ | same |
| File storage (`media`) | ✅ | same |
| Backups (local volume + offsite repository) | ✅ own encryption password | doc 18 |
| Secrets (`deploy/secrets/*`) and environment (`production.env`) | ✅ | doc 16 |
| Domain and TLS certificate | ✅ | `MEDMIND_DOMAIN` |
| E-mail sender (SMTP) | ✅ | `DJANGO_EMAIL_*` |
| WhatsApp / Meta / Twilio accounts and tokens | ✅ the clinic's own business accounts | doc 12 |
| AI provider and key, AI receptionist setup | ✅ `MEDMIND_AI_*` plus in-app settings | doc 13 |
| Clinic profile, hours, booking rules, pipeline, automations | ✅ in that customer's database | Settings |
| Alert recipients | ✅ `MEDMIND_ADMINS` | doc 17 |

**One customer per host.** The stack publishes ports 80 and 443, so two customers on one server would collide. Sharing a server between customers also breaks isolation. Use one VM, one cloud account or one on-premise machine per customer.

## 3. Hosting options (the stack is hosting-agnostic)

The deployable unit is the Docker Compose stack plus its env file and secrets. It needs:
- Docker Engine 24+ with the Compose plugin;
- 2 vCPU, 4 GB RAM and 40 GB SSD for one clinic group (scale up for larger ones);
- inbound 443 (also needed for WhatsApp, Meta and Twilio webhooks);
- outbound HTTPS (channels, e-mail, AI, offsite backups).

| Option | Who owns the infrastructure | Notes |
| --- | --- | --- |
| **H1. QNT-managed VPS per customer** (default) | QNT, one VM per customer; billed to the customer or included in the contract | simplest support; Egyptian data centre preferred (data protection, doc 19) |
| **H2. Customer's own cloud account** | customer (AWS / Azure / local cloud); QNT gets a limited operator account | customer controls location and billing; same compose stack |
| **H3. On-premise server at the clinic** | customer hardware | needs a public HTTPS endpoint for webhooks (static IP or a tunnel), a UPS, and offsite backups are mandatory |
| **H4. Managed database variant** | any of the above, with managed PostgreSQL | point the `database_url` secret at it and drop the `db` service; gives point-in-time recovery (better RPO) |

Moving between options = backup → restore on the new host (doc 18 §5.3).

## 4. Naming and isolation conventions

| Item | Convention | Example |
| --- | --- | --- |
| Customer id | short slug, assigned by QNT | `nile-dental` |
| Compose project | `COMPOSE_PROJECT_NAME=medmind-<slug>` | `medmind-nile-dental` |
| Domain | customer's own, or QNT subdomain | `app.niledental.com` |
| GitHub deploy environment | `<slug>` (and `<slug>-pilot` if needed); holds that customer's SSH host, user, path and key | `nile-dental` |
| Secrets | generated per customer; **never reused** between customers | doc 16 §3 |
| Offsite backups | separate bucket, or prefix plus a bucket key limited to that prefix; **own restic password** | `s3:…/medmind-backups/nile-dental` |
| Release | `MEDMIND_RELEASE=<version>` | `v1.4.2` |

## 5. Inside one deployment: branches

- Branches are the partition **inside** a customer: every lead, patient, appointment, conversation and task belongs to a branch.
- Owner and manager: all branches. Receptionist, coordinator and doctor: their own branch only. This is enforced on every API call (object-level checks, doc 07).
- A clinic group with several clinics = one customer with several branches, **if** they share patients and management. Separate legal entities that must not see each other's data = **separate customers**, so separate deployments.

## 6. Customer-specific configuration

| Kind | Where | Changed by |
| --- | --- | --- |
| Clinic profile, hours, booking rules, services, branches, team, pipeline, CRM rules, automations, campaigns, AI receptionist (tone, languages, FAQs) | the customer's database (`ClinicSettings`, tables) | the clinic's owner or managers, in the app |
| Enabled channels and their credentials | `production.env` / secrets (`MEDMIND_INTEGRATIONS`, `META_*`, `TWILIO_*`) | QNT operator, at the clinic's request |
| AI provider, model, key (or `rules`, no external AI) | `MEDMIND_AI_PROVIDER`, `MEDMIND_AI_MODEL`, key secret | QNT operator, after the clinic approves the provider (DPA) |
| Domain, e-mail, alerts, backup schedule, thresholds | `production.env` | QNT operator |

No code fork per customer. Customers differ only by configuration and data.

## 7. QNT update and maintenance process

1. **One codebase, versioned releases.** Semantic version tags (`v1.4.2`) on `main`, only after CI passes. Every release has notes with **migration notes** (does it change the schema? is rollback code-only?) and a **security** flag.
2. **Rollout in waves:**
   - QNT staging (test data);
   - a pilot customer, or a customer that agreed to early updates;
   - all other customers in agreed maintenance windows.
   - Never all customers at once.
3. **Per-customer deploy, approved:** run the `Deploy` workflow with the customer's environment and the tag. A QNT reviewer approves it. `deploy.sh` then:
   - takes a backup;
   - runs preflight;
   - updates the stack;
   - waits until the app is ready (doc 16).
4. **After the deploy:** smoke checklist (doc 17 §6). Record the result in the deployment register.
5. **Rollback:** `rollback.sh` to the previous tag. If the release had a schema change, restore the pre-deploy backup (doc 18).
6. **Security fixes:** a patch release for the current minor version, rolled out within the agreed time, faster than feature releases.
7. **Support window:** customers stay within the last 2 minor versions. Older versions are upgraded in the next window.
8. **Routine maintenance per customer:**
   - monthly: restore test and OS updates;
   - quarterly: secret rotation and access review;
   - details in doc 17 §5.

### Deployment register (QNT internal, no patient data)
One record per customer:
- customer, slug, hosting option, host, domain;
- current release and date;
- last successful backup and last restore test;
- enabled channels and AI provider (names only, no keys);
- contract contacts, maintenance window.

Keep it in a private QNT system (a private repository or a spreadsheet). **It never holds patient data, credentials or anything read from a customer's database.**

### What QNT may run centrally (allowed)
- the source repository, CI, and image builds;
- an uptime monitor that calls each customer's `/api/v1/health/ready/`, which returns booleans only;
- receiving alert e-mails (no patient data in them).

### What is not built (by decision)
- No subscription, plan or billing code in the app.
- No central multi-customer database.
- No cross-customer dashboards or reporting.
- No shared login across customers.

## 8. QNT access to a customer deployment
- Personal SSH keys per QNT operator, per customer host. No shared keys. Remove a key the day the person leaves.
- Production data is **not** copied out of the customer's environment.
  - Debugging uses logs (which carry no patient data) and the customer's own system status.
  - When a QNT engineer needs to look at records, the clinic must agree first (per the DPA), and the action is logged.
- Staff accounts for QNT inside the app only on request and time-limited (deactivate afterwards). Every action is in the audit log.

## 9. Customer lifecycle

| Step | What happens |
| --- | --- |
| Onboard | contract and DPA → choose hosting option → provision host → secrets → `deploy.sh <tag>` → `bootstrap_clinic` → training (doc 20) → register entry |
| Pilot | its own environment with test data; go-live gate (doc 20 §7) |
| Run | waves of updates, monitoring, monthly restore tests |
| Offboard | data export (CSV and a final database backup handed to the clinic, encrypted) → written confirmation → delete the host, volumes and offsite repository after the agreed period → deletion certificate |

## 10. Fit of the current implementation (review 2026-12-18)
The core is **already single-tenant**:
- one database per deployment;
- `ClinicSettings` is a singleton;
- there is no tenant column, no subscription code and no shared service holding patient data.

The gaps found against this model (doc 25 §3, F1–F9) are **resolved**: doc 27 lists each fix and its tests. No database change was needed.

**Tools that implement this model:**
- `deploy/scripts/new-customer.sh`: new customer env and secrets;
- `deploy.sh` / `rollback.sh`: per-customer release, registry or source mode;
- `make-bundle.sh` + `release.yml`: one build, private registry, no source on hosts;
- `deploy.yml`: one GitHub environment per customer;
- `register-entry.sh` + `docs/production/templates/DEPLOYMENT_REGISTER.csv`: the deployment register;
- backups labelled per customer, with the restore and offsite guards.
