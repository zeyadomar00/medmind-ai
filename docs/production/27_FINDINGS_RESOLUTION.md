# 27 — Findings Resolution (F1–F9)

_2026-12-18 · resolves the findings of doc 25 §3 for the **dedicated deployment per customer** model (doc 24). Nothing is committed or pushed. Test results: doc 28._

## Summary table

| Finding | Original Issue | Implemented Fix | Tests | Status |
| --- | --- | --- | --- | --- |
| **F1** | Demo account shortcuts (fake `@cmc-eg.com` staff) shown on the sign-in page of every Django-mode deployment. Found during the fix: **"Reset demo data"** (sidebar, top bar, role matrix) was also offered in real deployments | New public endpoint `GET /api/v1/app/config/` → `{"demo": <ALLOW_DEMO_DATA>}`. New hook `useDemoMode()`. Sign-in demo accounts, sidebar/top-bar reset and the role-matrix "Reset demo" row render only when `demo` is true. `canResetDemo` moved to `src/lib/demo.ts` and requires the flag. Mock mode (the static demo) is unchanged | `test_dedicated.DemoUiFlagTests` (3: endpoint off, on, static gate scan). `src/lib/demo.test.ts` (3). Local stack over HTTPS: `{"demo": false}`. Dev UI: demo shortcuts still present (`demo: true`) | ✅ Resolved |
| **F2** | Reply templates and the rules-based AI used the hardcoded name "Cairo Medical Center"; the "Branches & hours" template listed demo branches and hours. Found during the fix: inbox and campaign previews in the web app also inserted the demo name | `crm/services/ai.py`: `clinic_name()` reads `ClinicSettings.profile.name`; `{branches_hours}` is built from this deployment's `Branch` rows and opening hours (0, 1 or many branches; closed days and Friday hours). `GET /reply-templates/` returns filled templates. Frontend previews use `useClinicName()`. The demo name comes **only** from the demo fixture data (seed sets the profile; a fallback reads the fixture only when `ALLOW_DEMO_DATA=1`). Neutral fallback "our clinic / العيادة" | `test_dedicated.ClinicIdentityTests` (6, incl. a source scan that fails if any demo clinic or branch name appears in backend code), `DemoSeedIdentityTests` (1). Local stack: templates show "Pilot Test Clinic" and its two branches | ✅ Resolved |
| **F3** | `deploy.yml` allowed only `pilot` / `production` with one set of host secrets | `deploy.yml` takes a free-text `customer` (slug-validated) and runs in the GitHub environment of that name: its own reviewers, host, user, path, SSH key and `DEPLOY_MODE`. Inputs are passed through env vars (no shell injection) | Workflow YAML parses (js-yaml). Slug rule shared with `new-customer.sh` and tested in `deploy/tests/test-scripts.sh`. **Not run on GitHub** (no remote) | ✅ Implemented · ⏳ GitHub run pending |
| **F4** | `offsite.sh` used a fixed restic tag/host `medmind`; nothing stopped two customers sharing a repository path; backups did not say whose they were | `backup.sh` requires `MEDMIND_CUSTOMER` and writes `db-*.meta` (customer, database, time). `restore.sh` **refuses** (exit 4) a backup of another customer or an unlabelled one, unless `--accept-customer <label>`. `offsite.sh` requires the slug, a repository path ending in `/<slug>`, a matching newest label, and tags `medmind-<slug>`. `verify-restore.sh` writes `.last-verify`; `/system/status/` shows `state: foreign` and `lastVerify` | `deploy/tests/test-scripts.sh` (34 checks incl. foreign/unlabelled restore refusal, offsite refusals). `test_dedicated.DeploymentIdentityTests` (foreign label, lastVerify). Local stack: `.meta` written, verify OK, `.last-verify` written, restore of an `other-clinic` backup refused with exit 4 | ✅ Resolved (offsite run needs a bucket) |
| **F5** | Terms of Service written as a SaaS "clinic subscription" (plan, price, billing cycle, other customers' data) | Rewritten as "Licence, Deployment and Maintenance Terms" between QNT and the customer; dedicated deployment, updates and maintenance clause, termination with export and final backup. Legal protections kept. Privacy Policy and Data Handling Policy (DPA outline) now name QNT and the dedicated deployment | Document review | ✅ Resolved (draft; lawyer review pending) |
| **F6** | Doc 06 DB-05 said "revisit only for a SaaS model" | Single-tenant is final (ADR-002); no tenant columns. A test asserts the schema has no tenant/subscription/billing/invoice/payment models | `test_dedicated.SingleCustomerSchemaTests` (3) | ✅ Resolved |
| **F7** | Deployment guide described only one QNT-chosen server | Doc 16 §1 points to the hosting options in doc 24 §3; §3–5 rewritten per customer (new-customer.sh, registry vs source mode, one GitHub environment per customer, release flow in waves) | Document review | ✅ Resolved |
| **F8** | Images built on each customer's server from the full source (`docker compose build`) | `release.yml` builds images once per tag and pushes them to QNT's private GHCR; `make-bundle.sh` produces a deploy bundle with **no source and no secrets**. `deploy.sh` / `rollback.sh` registry mode: checks the bundle's release, `pull`, `up --no-build`. Compose images are `${MEDMIND_IMAGE_PREFIX:-medmind}-…`. Source mode kept for QNT-managed hosts | `test-scripts.sh` (bundle contents, no `.env`/secrets, deploy refusals). Compose config valid. **Release workflow not run** (no GitHub remote or registry) | ✅ Implemented · ⏳ GitHub/GHCR run pending |
| **F9** | No deployment identity, naming convention or register | `MEDMIND_CUSTOMER` slug required by compose, `deploy.sh`, `preflight`, backups; alert subjects `[MedMind <slug>]`; status shows the slug (managers only, never public). `new-customer.sh` creates a customer's env and fresh secrets (refuses to overwrite). `register-entry.sh` + `templates/DEPLOYMENT_REGISTER.csv`; `deploy/.releases/history.log` on each host | `test_dedicated.DeploymentIdentityTests` (preflight empty/invalid/valid, status vs public endpoints, alert prefix). `test-scripts.sh` (new-customer, register). Local stack: status `customer: localtest`, prefix `[MedMind localtest]` | ✅ Resolved (the register itself lives in QNT's private system) |

## Per finding

### F1 — Demo UI in real deployments
- **Problem.** Demo shortcuts, and also "Reset demo data", appeared in every Django-mode deployment, because the frontend only distinguished mock mode from API mode.
- **Inspection.** `login-view.tsx`, `sidebar.tsx`, `topbar.tsx`, `settings-view.tsx` (role matrix); the backend already refuses demo resets when `ALLOW_DEMO_DATA=0`, so this was a UI exposure, not a data risk.
- **Fix.** The backend states whether this deployment is a demo (`/app/config/`). The UI asks once (cached) and hides every demo element when false. If the call fails, `demo` is treated as false (safe default).
- **Business logic.** Unchanged: demo reset rules for owners and managers stay as they were, inside demo environments.

### F2 — Hardcoded clinic identity
- **Problem.** Staff could send patients the wrong clinic name, branches and hours.
- **Fix.** Everything comes from this deployment's database: profile name, `Branch` rows, opening hours. No code change is needed per customer.
- **Why the demo still shows its name.** The demo seed writes the demo clinic's profile from `fixtures/demo.json`. An existing dev database seeded before this change gets the same name through the demo-only fallback. A customer deployment never reaches that fallback (`ALLOW_DEMO_DATA=0`, enforced by preflight).

### F3 — Per-customer deploy workflow
- One GitHub environment per customer slug. A reviewer approves each customer's deploy. Secrets never cross customers.

### F4 — Backups per customer
- Labels make a backup's owner explicit. The restore and offsite scripts refuse cross-customer operations. The override needs the exact label typed and is documented as "same customer only" (doc 18 §5.2).

### F5–F7 — Documentation
- Done in the previous step and re-checked now. All docs 01–25 and the legal drafts were searched for SaaS wording. The remaining mentions of "subscription" or "SaaS" only say that the product is **not** SaaS, or refer to the clinic's own third-party accounts (Meta, Twilio).

### F8 — Release artefacts
- One build, one image digest for every customer of a release. No source on customer hosts in registry mode. A host can't accidentally deploy a bundle of another release.

### F9 — Identity and register
- The slug identifies the deployment everywhere QNT looks: alerts, backups, deploy history, status, register.
- The slug is not shown to anonymous callers (`/health/`, `/app/config/` tested).

## Database changes
**None.** No migration was added (`makemigrations --check`: no changes). Clinic identity uses the existing `ClinicSettings.config["profile"]` and `Branch` tables.

## Business-logic changes (documented reasons)
| Change | Reason |
| --- | --- |
| Reply templates filled on the server from clinic data | F2: wrong clinic identity sent to patients |
| Demo UI hidden when the deployment is not a demo | F1: demo elements in customer deployments |
| Demo seed sets the clinic profile from the fixture | Keeps the demo identical after removing the hardcoded name |
| Restore refuses another customer's backup | F4: prevents cross-customer data mixing |

## Additional fix found during validation (not one of F1–F9)
| Item | Problem | Fix | Tests | Status |
| --- | --- | --- | --- | --- |
| Login CSRF | The anonymous auth endpoints (`/auth/login/`, `/auth/password/reset/`, `/auth/password/reset/confirm/`) accepted POSTs without a CSRF token, because DRF checks CSRF only for signed-in sessions. A third-party page could sign a browser in to another account. Pre-existing, low impact (staff accounts are invite-only) | `CsrfAlwaysSessionAuth` on those three endpoints. The SPA already sends `X-CSRFToken` on every POST, so no frontend change | `test_dedicated.AnonymousAuthCsrfTests` (2). Browser: 403 without token, 200 with | ✅ Resolved |
