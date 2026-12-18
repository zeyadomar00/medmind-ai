# 39 — Release and Maintenance Policy

_2026-12-18. How MedMind AI versions are made, shipped to each dedicated customer deployment, and kept secure. Contract terms that depend on this: `docs/legal/SUPPORT_AND_MAINTENANCE_AGREEMENT.md`._

## 1. Branches
| Branch | Purpose | Rules |
| --- | --- | --- |
| `main` | Production. Every commit is releasable | Protected: PR + 1 approval, required checks (Frontend, Backend, Security, Deployment scripts, Docker images), up to date, no force-push/deletion, admins included |
| `feature/<short-name>`, `fix/<short-name>` | Work | Short-lived; PR into `main` |
| `hotfix/<version>` | Urgent fix for a released version | From the tag; PR into `main`; patch tag |
There is no per-customer branch or fork: one code base, configuration per customer (doc 24).

## 2. Versions and tags
- Semantic versioning `vMAJOR.MINOR.PATCH`, annotated tags on `main` only (`git tag -a v1.0.0 -m "…"`).
  - **PATCH:** fixes and security only, no schema change that breaks older code.
  - **MINOR:** features; additive migrations only (new tables/columns with defaults).
  - **MAJOR:** anything needing a non-additive migration or a manual step.
- Pre-releases for pilots: `v1.1.0-rc.1`.
- Release notes (GitHub release, drafted by `release.yml`) must state:
  - features and fixes;
  - **Migrations:** none / additive / non-backward-compatible (then rollback = restore);
  - **Security:** yes/no, with CVE ids if any;
  - required config changes (`production.env` keys).

## 3. Build and publish
1. Tag pushed → `release.yml` builds the backend and frontend images **once** with `--pull`.
2. It scans them with Trivy and **fails on CRITICAL**.
3. It pushes them to the **private** GHCR (`ghcr.io/<org>/medmind-backend:vX.Y.Z`, `-frontend:vX.Y.Z`) and attaches the deploy bundle.
4. No credentials are baked into images: secrets are mounted at run time as Docker secrets (`*_FILE`).
5. Customer hosts pull with a **read-only** token.

## 4. Deploying to customers
- Manual only: **Actions → Deploy**, with the customer slug and tag; a QNT reviewer approves that customer's GitHub environment.
- Waves: internal/local test → pilot customer → others, in each customer's agreed maintenance window.
- `deploy.sh` always runs preflight → **backup** → migrate → start → health check, and logs to `deploy/.releases/history.log`.
- Rollback: `rollback.sh` (code), or restore (doc 18) when the notes say "non-backward-compatible".

## 5. Security maintenance
| Activity | Frequency |
| --- | --- |
| CI security job (npm audit, pip-audit, Trivy secret scan) | Every PR and push to `main` |
| Image vulnerability scan (Trivy, CRITICAL blocks) | Every CI run and every release |
| Dependabot updates (npm, pip, Docker, Actions) | Weekly PRs once on GitHub |
| Rebuild images on fresh base images (OS patches) | At least monthly, as a PATCH release |
| Security fix for a HIGH/CRITICAL issue that affects MedMind | Patch release within 7 days (CRITICAL: 72 h), deployed to all customers |
| Restore test (`verify-restore.sh`) per customer | Monthly, logged in doc 18 §6 |
| Review of staff accounts and access with each clinic owner | Quarterly |

## 6. Supported versions
- The latest MINOR receives all fixes.
- The previous MINOR receives security fixes for 90 days after a new MINOR.
- Customers are kept within one MINOR of the latest.

## 7. Data and migrations
- Migrations are reviewed in the PR. `makemigrations --check` runs in CI.
- Additive by default: e.g. 0010 adds `Patient.marketing_opt_out` with default `false`; existing rows are kept.
- Never delete customer data in a migration without a release note, a backup and the customer's written approval.
- The demo data and demo UI never exist in customer deployments (preflight blocks them).

## 8. End of support / contract end
Export for the customer, final encrypted backup handed over, then QNT deletes that deployment's data and backups after written confirmation (Terms §13).
