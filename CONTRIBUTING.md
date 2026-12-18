# Contributing to MedMind AI (QNT TECH)

## Branches
- `main`: production. Protected: pull request + 1 approval, required checks (Frontend, Backend, Security scans, Deployment scripts, Docker images), up to date before merge, no force-push, no deletion, administrators included.
- Work branches: `feat/<short-name>`, `fix/<short-name>`, `sec/<short-name>`, `docs/<short-name>`, `ops/<short-name>`. Short-lived; rebase or merge `main` before review.
- Hotfix: `fix/…` from `main`, PR, tag a PATCH release.

## Commits
Imperative subject (≤ 72 chars), body says **why**. Commit as yourself with your GitHub noreply e-mail.

## Pull requests
Use the template. CI must be green. A PR that changes the database includes its migration and states in the release notes whether rollback is code-only.

## Data rules (non-negotiable)
- Synthetic data only in development, tests, fixtures, screenshots and demos. **Never** real patient data or real customer names.
- No secrets in the repository. Secrets live in each customer's `deploy/secrets/` on its own host and in QNT's password manager.
- One deployment = one customer. No tenant columns, no shared patient databases, no SaaS code paths (docs 24–25).
- No prices, payments or billing modules in the product.
- Every new endpoint enforces roles and branch scope on the server and has a test for it.

## Releases
`vMAJOR.MINOR.PATCH` tags on `main` only. See docs/production/39_RELEASE_AND_MAINTENANCE_POLICY.md.
