# 34 — Final Release Report

_2026-12-18 · MedMind AI (QNT TECH) · dedicated deployment per clinic or clinic group, **not SaaS**. Evidence for every statement is in docs 35–39 and 18; tests in doc 38._

## Classification: **READY FOR PILOT WITH RESTRICTIONS**
- **Ready:** a local or customer-owned installation with **test or synthetic data**, built-in channels (website chat, staff inbox) and the rules-based AI. Every test suite is green on PostgreSQL and SQLite, the images are clean of HIGH/CRITICAL findings, and the backup/restore chain is proven locally.
- **Not ready for real patient data** until:
  - (1) the clinic's legal review and PDPC position, plus consent wording;
  - (2) a hardened real host with a domain, TLS and SMTP;
  - (3) CI/release run once on the private GitHub repository;
  - (4) each external channel tested with the clinic's own credentials.
- Under the zero-budget rule these are owner and customer actions, not code work (doc 37).

## A. Implemented in this milestone
- **Website live chat widget:** embeddable `widget.js` (Arabic/English, RTL, no cookies, XSS-safe), CORS limited to `MEDMIND_WEBCHAT_ORIGINS`, and `text/plain` posts so there is no preflight.
- **Marketing consent:**
  - `Patient.marketing_opt_out` (+ timestamp), added by an additive migration;
  - STOP / «إلغاء الاشتراك» keywords set it automatically and add an internal note;
  - staff toggle on the patient profile (AR/EN);
  - campaigns exclude opted-out patients.
- **AI:** the receptionist replies in the language of the latest message.
- **E-mail:** messages use the clinic name as the subject.
- **Infrastructure:**
  - CPU, memory and PID limits on every container;
  - CSP and COOP headers;
  - image hardening (OS upgrades; npm, yarn and pip removed from the runtime images).
- **CI/CD:**
  - security job (npm audit, pip-audit, Trivy secret scan);
  - Trivy image scans in CI and release (CRITICAL blocks);
  - `--pull` builds;
  - Dependabot;
  - PR and issue templates, CONTRIBUTING, SECURITY.
- **Local reproducible install:** `deploy/local-test/setup.sh` + example env.
- **Docs and legal drafts:**
  - docs 34–39;
  - legal drafts: PATIENT_CONSENT, DATA_RETENTION_POLICY, INSTALLATION_AGREEMENT, SUPPORT_AND_MAINTENANCE_AGREEMENT;
  - README rewritten;
  - docs 08, 11, 13, 16, 18, 29 and the admin and employee guides updated.

## B. Fixed
| Issue | Fix |
| --- | --- |
| Django 5.2.19: 5 known CVEs | → 5.2.20 |
| Backend image: 11 HIGH (OS) + 5 HIGH (pip vendored libs) | OS upgrade; pip/ensurepip removed at runtime → 0 |
| Frontend image: 1 CRITICAL + HIGH in bundled npm; busybox HIGH | `apk upgrade`; npm/yarn/corepack removed → 0 |
| Arabic message got an English AI reply (including emergencies) | Language detected per message |
| E-mail subject was the sender address | Clinic name |
| Pipeline "Follow-ups due" always 0 (array index passed as the date) | Correct callback |
| Campaigns ignored marketing consent; README claimed "consent-aware" | Opt-out implemented; README corrected |
| Login/password-reset CSRF (previous phase) | CSRF enforced |
| 23 ESLint warnings (inline components, ref read during render, mutable render variable, unstable memo deps) | Fixed without behaviour change |

## C. Tests actually passed
Backend 162/162 on PostgreSQL 17 and on SQLite (1 environment-specific skip each). Frontend: ESLint 0 errors, strict tsc, Vitest 11/11, production build. Deploy scripts 34/34. Backup → verify-restore ✅, cross-customer restore refused ✅, restic encrypted restore ✅. Details: doc 38.

## D. Git / GitHub
- Branch renamed `master` → `main` (history kept).
- One local commit with the noreply identity.
- **No remote exists and `gh` is not installed:**
  - nothing was pushed;
  - no repository was created;
  - no workflow ran.
- Secrets: none tracked, none in history (doc 36).

## E. Docker / GHCR
- Both images build from fresh bases with `--pull`. Trivy: 0 HIGH/CRITICAL.
- Secrets only at runtime (`*_FILE`); non-root users.
- `release.yml` publishes `ghcr.io/<org>/medmind-{backend,frontend}:vX.Y.Z` after the scan. **It has not run yet.**

## F. Infrastructure
- Compose stack: Caddy (TLS, headers), Next.js, gunicorn, worker, PostgreSQL 17, backup.
- Health checks, restart policies, named volumes, log rotation, resource limits.
- `preflight` blocks unsafe configuration.
- `new-customer.sh` creates per-customer secrets. Deploy, rollback and register scripts are tested (34).

## G. Integrations
- **Locally tested:** website chat (end-to-end); SMTP via a local sink.
- **Implemented, with signed simulated tests only:** WhatsApp, Messenger, Instagram, Twilio.
- **Sandbox or live tested:** none. Status matrix: doc 37.

## H. Security
No open CRITICAL/HIGH engineering finding. Accepted risks: no 2FA, CSP without `script-src`, local backup at-rest encryption depends on the host disk, CI never executed. Doc 36.

## I. Legal (drafts only, no compliance claim)
- Privacy Policy, Terms, DPA outline (DATA_HANDLING_POLICY §8), Incident Response.
- New this milestone: Patient + marketing consent, Data retention, Installation agreement, Support & maintenance agreement.
- All need an Egyptian lawyer: PDPL 151/2020, health data sensitive, PDPC licence/permits, cross-border transfer.

## J. Owner actions (exact)
1. **GitHub (free):**
   - install GitHub CLI (`winget install GitHub.cli`), then `gh auth login`;
   - `gh repo create medmind-ai --private --source . --remote origin`, then `git push -u origin main`;
   - set branch protection (doc 39 §1) and make the GHCR packages private.
2. Watch the first CI run; fix anything it finds. Then `git tag -a v1.0.0-rc.1` → push the tag → check `release.yml`.
3. **Optional, free:** a Meta developer app with the WhatsApp test number; a Twilio trial (doc 37 §4). Record the results as "Sandbox tested".
4. Delete the bogus local-test backup `db-20261218-1153.*` (also in `weekly/`).
5. With the first paying customer: lawyer review of `docs/legal`; hosting choice; domain; SMTP; install with doc 35; sign the acceptance checklist.

## K. Readiness
| Use | Ready? |
| --- | --- |
| Sales demo with synthetic Egyptian data (local) | ✅ Yes |
| Pilot install on customer-owned infrastructure with test data | ✅ Yes, with doc 35 |
| Real patient data | ❌ Not until C1–C2 (legal) and the host/backup/CI items in doc 29 are closed |
| Live WhatsApp/SMS/Meta messaging | ❌ Not until tested with the clinic's own accounts |
