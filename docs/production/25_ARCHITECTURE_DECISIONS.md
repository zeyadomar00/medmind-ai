# 25 — Architecture Decisions (dedicated deployment model)

_Status of every decision below: **Accepted** (product decision of 2026-12-18, confirmed with the instruction to implement F1–F9). Deployment details: doc 24. Resolution of the findings: doc 27._

## 1. Decision records

### ADR-001 — One independent deployment per customer
- **Context:** QNT sells MedMind AI to each clinic or clinic group separately. Patient data is sensitive health data under Egypt's PDPL.
- **Decision:** every customer gets its own frontend, backend, worker, PostgreSQL, storage, secrets, domain and backups, on its own host. No component that stores or processes patient data is shared between customers.
- **Consequences:**
  - ➕ Isolation doesn't depend on application code.
  - ➕ A breach or outage stays at one customer.
  - ➕ Each customer can choose where its data lives.
  - ➕ Backup, restore and offboarding are simple.
  - ➖ QNT runs N stacks, so updates must be automated and tracked (ADR-008).
  - ➖ There are fixed costs per customer.

### ADR-002 — Single-tenant database schema (no tenant column) — **kept as is**
- **Context:** the schema has no `Clinic` or tenant key. `ClinicSettings` is a singleton (`pk=1`). Doc 06 DB-05 already chose this.
- **Decision:** keep it. One database = one customer. Do **not** add tenant columns, schemas-per-tenant or row-level tenant security.
- **Consequences:**
  - ➕ No query can leak across customers.
  - ➕ No migration is needed.
  - ➖ Combining two customers' data is a deliberate export or import, never a query. That is intended.

### ADR-003 — Branches are the partition inside a deployment
- **Decision:**
  - multi-branch stays as implemented;
  - branch-scoped roles stay enforced at object level;
  - owner and manager see all branches.
- Separate legal entities = separate customers (doc 24 §5).

### ADR-004 — Configuration split: clinic-editable in the database, infrastructure in the environment
- **Decision:**
  - What the clinic manages lives in its database, edited in the app: profile, hours, booking, services, pipeline, AI receptionist, automations.
  - Credentials and infrastructure live in the deployment's env file and secrets, managed by the QNT operator: channels, AI provider and key, SMTP, domain, alerts, backups.
- No per-customer code branches or forks.

### ADR-005 — Channels use the customer's own business accounts
- **Decision (default):**
  - Each clinic has its own Meta Business Portfolio, WhatsApp Business Account and phone number, and its own Meta app (or Twilio account).
  - Tokens are stored only in that deployment.
  - Webhooks point at that deployment's domain.
- **Alternative (future, needs a separate decision):** QNT registers as a Meta Tech Provider with one app, and a per-number webhook override points each number at its customer's deployment. That is less setup for clinics, but QNT then holds a credential used across customers. Not adopted now.

### ADR-006 — AI provider chosen per deployment
- **Decision:**
  - `MEDMIND_AI_PROVIDER` per deployment; the default is `rules`, so no data leaves the server.
  - An external provider is turned on only after that clinic approves it in its DPA, with that clinic's own key or a key dedicated to that customer.
  - AI stays draft-only, with human approval (doc 13).

### ADR-007 — Docker Compose stack as the portable unit
- **Decision:** the same `docker-compose.prod.yml` runs on any host option (doc 24 §3): QNT VPS, the customer's cloud, on-premise, or with managed PostgreSQL. Host-specific settings live only in env and secrets. **One customer per host.**

### ADR-008 — Controlled, per-customer releases
- **Decision:**
  - versioned tags;
  - release notes with migration and security flags;
  - rollout in waves;
  - per-customer `Deploy` runs approved by a QNT reviewer;
  - backup before every deploy;
  - a deployment register with no patient data (doc 24 §7).
- No automatic deploys on push.

### ADR-009 — Monitoring without central patient data
- **Decision:**
  - Each deployment monitors itself and e-mails its own alert list.
  - QNT may run a central uptime check against `/health/ready/` (booleans only) and receive alert e-mails.
  - No central log store or dashboard that holds customer records.
  - A central log service, if one is ever added, must take only logs that are already free of patient data, and needs its own approval.

### ADR-010 — Backups per customer, with separate encryption keys
- **Decision:**
  - Each deployment has its own local backups and its own offsite restic repository with its own password.
  - Bucket keys are limited to that customer's bucket or prefix.
  - Losing one customer's key never exposes another customer's backups.

### ADR-013 — Deployment identity and register
- **Decision:**
  - Every deployment has a slug `MEDMIND_CUSTOMER`, required by compose, `deploy.sh` and `preflight`.
  - It labels alert e-mails, backups (`db-*.meta`), the status endpoint (managers only) and the deploy history.
  - It is never exposed to anonymous callers.
  - QNT keeps a deployment register filled from `register-entry.sh` (names, versions, dates; no secrets, no patient data).

### ADR-014 — Release artefacts: one build in CI, private registry, deploy bundle
- **Decision:**
  - Images are built once per release in CI (`release.yml`) and pushed to QNT's private registry.
  - Customer hosts pull them with a read-only token and receive only the deploy bundle (compose file + scripts).
  - Building from source on the host is allowed only on QNT-managed hosts.

### ADR-011 — No licensing or billing code in the product
- **Decision:**
  - Commercial terms (licence, maintenance, hosting fees) are handled by contract, outside the software.
  - No subscription tables, payment integration or feature plans.
  - (The financial modules removed earlier stay removed.)
- If licence enforcement is ever needed, it gets its own ADR. The default answer is "contractual only".

### ADR-012 — Demo stays separate from customer deployments
- **Decision:**
  - Demo data and demo-only UI exist only in development, demo or sales environments (`MEDMIND_ALLOW_DEMO_DATA=1`).
  - Customer deployments must not show demo accounts, demo names or demo content.
- Enforced since F1/F2 (doc 27): `/app/config/` → `demo: false`, and the UI hides every demo shortcut.

## 2. Components reviewed

| Area | Result |
| --- | --- |
| Database schema and migrations 0001–0009 | ✅ single-tenant; no tenant key; nothing to migrate |
| `ClinicSettings` singleton | ✅ correct for one customer per database |
| Auth, roles, branch scoping, audit | ✅ per deployment; no cross-customer identity |
| API URLs | ✅ no tenant in path or host routing |
| Integrations (Meta/Twilio adapters, webhooks, outbound queue) | ✅ credentials per deployment (env); see ADR-005 |
| AI (receptionist, analyst) | ✅ per deployment; clinic data comes from its own database |
| Worker, alerts, health | ✅ per deployment |
| Subscription, billing, plans, central dashboards | ✅ none exist (the only "subscription" in code is Meta's webhook verification) |
| Docker stack, backup scripts | ✅ per deployment; naming needs a per-customer convention (F4) |
| CI/CD deploy workflow | ⚠️ assumes one pilot and one production target (F3) |
| Frontend | ⚠️ demo shortcuts on the login page in real deployments (F1) |
| Reply templates | ⚠️ demo clinic's name, branches and hours hardcoded (F2) |
| Legal templates | ⚠️ written as a SaaS subscription (F5); updated in this change |

## 3. Findings: components that assume SaaS or a single shared deployment

**No component assumes a multi-tenant SaaS database.** The findings below assumed either *one single deployment* or the *demo clinic*. **All nine are resolved. See doc 27 for the implemented fix and the tests of each.**

| # | Finding | Evidence | Impact | Proposal | Change type |
| --- | --- | --- | --- | --- | --- |
| **F1** | The login page shows the 5 **demo account shortcuts** ("Demo accounts", `@cmc-eg.com` e-mails) in **Django mode**, so in every real customer deployment | `src/features/auth/login-view.tsx` lines 17–23 and 99–115 (`!isMock` → shown) | Unprofessional; shows fake staff e-mails on a real clinic's sign-in page; breaks ADR-012. No passwords are exposed | Show them only when the backend says demo data is allowed. Option A: build flag `NEXT_PUBLIC_DEMO_LOGIN=1`, off in the production Dockerfile. Option B: a public `demo: true/false` flag from the backend | small frontend change (+ backend flag for B) |
| **F2** | **Reply templates and the rules-based AI** use a hardcoded clinic name "Cairo Medical Center", and the "Branches & hours" template lists demo branches and demo hours | `backend/crm/services/ai.py` line 11 `CLINIC_NAME`, line 46 `branches` template, line 55 `_fill` | A real clinic's staff could send patients the **wrong clinic name, branches and hours** | Fill `{clinic}` from `ClinicSettings.profile` and build the branches/hours text from the `Branch` table and the hours settings. Same result for the demo (it has those values in its data) | small backend change + tests; **no schema change** |
| **F3** | The deploy workflow allows only `pilot` / `production` | `.github/workflows/deploy.yml` input `environment: [pilot, production]` | Can't deploy to customer N without editing the workflow; one set of host secrets | Change the input to a free-text `customer` (validated slug) mapping to GitHub environment `<slug>`. Each environment holds its own host, user, path and SSH key and requires reviewers | CI change |
| **F4** | The offsite backup script uses a fixed restic tag and host `medmind`; examples assume one bucket path | `deploy/backup/offsite.sh` lines 7, 16–19 | Two customers sharing a bucket would be told apart only by path; risk of a misconfiguration mixing them | Require `CUSTOMER_SLUG`; use it in the tag, host and repository path; refuse to run without it. Document one repository plus one password per customer | script change |
| **F5** | Terms of Service are written as a **"clinic subscription"** with "plan, price, billing cycle" and "other customers' data" | `docs/legal/TERMS_OF_SERVICE.md` | Wrong commercial model | **Updated now** to a licence + deployment + maintenance agreement (documentation only) | docs ✅ |
| **F6** | Doc 06 DB-05 says "revisit only for a SaaS model" | `docs/production/06_DATABASE_ARCHITECTURE.md` | Leaves SaaS open | **Updated now:** single-tenant is the final decision, see ADR-002 | docs ✅ |
| **F7** | The deployment guide's hosting section describes one QNT-chosen server only | `docs/production/16_DEPLOYMENT_GUIDE.md` §1 | Missing customer-owned and on-premise options | **Updated now:** points to doc 24 §3 | docs ✅ |
| **F8** | Images are **built on the customer's server from the git source** (`deploy.sh` → `docker compose build`) | `deploy/scripts/deploy.sh` line 28 | On customer-owned or on-premise hosts (H2/H3) the **full source code** sits on customer infrastructure (IP exposure); builds also differ per host | CI builds versioned images once and pushes them to a **private registry** (e.g. GHCR). Customer hosts **pull** by tag with a read-only token. Compose uses `image:` tags; deploy does `pull` instead of `build` | CI + deploy script change |
| **F9** | No deployment register or customer naming convention yet | — | QNT can't see which customer runs which version | Create the register (doc 24 §7) in a private QNT system | process |

### Order used (all done 2026-12-18)
1. **F2** and **F1**: they affect what patients and staff see in any real deployment. Do them before the first pilot.
2. **F3**, **F4**, **F9**: needed before the second customer.
3. **F8**: needed before the first customer-owned or on-premise deployment.

**Database architecture:** no change is proposed. No migration needed (ADR-002).
