# 36 — Final Security Sign-off (engineering)

_2026-12-18. Engineering sign-off for the code and the deployment configuration as they stand in this repository. **It is not a compliance certification** and does not replace the clinic's legal review (Egypt PDPL), a penetration test, or hardening of a real host. Each result below was produced by a command run in this session unless it says otherwise._

## 1. Verdict
- **Code and configuration: no open CRITICAL or HIGH engineering finding.**
- **Real patient data: NOT approved yet.** It depends on legal items C1–C2 and on a hardened real host (doc 29 H-items).

## 2. Scans (run 2026-12-18)
| Check | Tool | Result |
| --- | --- | --- |
| Secrets in tracked files and full git history | regex scan (keys, tokens, private keys, passwords, connection strings) | 0 hits |
| Secrets in the working tree | Trivy 0.58.1 `fs --scanners secret` | 0 findings |
| Env and secret files | `git check-ignore` | `.env.local`, `backend/.env`, `deploy/env/production.env`, `deploy/secrets/`, `deploy/local-test/{localtest.env,secrets}` ignored; only `*.example` tracked |
| Python dependencies (production) | pip-audit | Django 5.2.19 had 5 CVEs → **upgraded to 5.2.20** → 0 known vulnerabilities |
| npm production dependencies | `npm audit --omit=dev` | 0 vulnerabilities |
| Backend image | Trivy image (HIGH, CRITICAL, fixed only) | before: 11 HIGH (Debian) + 5 HIGH (pip's vendored libs) → after `apt-get upgrade` and removing pip from the runtime image: **0 / 0** |
| Frontend image | Trivy image | before: 1 CRITICAL + many HIGH in the bundled npm, 3 HIGH busybox → after `apk upgrade` and removing npm/yarn/corepack from the runtime: **0 / 0** |
| Django deployment checks | `manage.py check --deploy` (production settings) | see doc 38 |

## 3. Controls verified
| Area | Control | Evidence |
| --- | --- | --- |
| Tenancy | One deployment per customer. `MEDMIND_CUSTOMER` is required, and preflight blocks a missing or invalid slug, debug mode and demo data. A backup labelled for another customer is refused (exit 4) | doc 28; `test_dedicated` (25 tests); deploy script tests (34) |
| Authentication | Session cookies: HttpOnly, Secure and SameSite. Per-IP throttle + per-account lockout. 8 h idle timeout. Password reset with a one-time token | tests |
| CSRF | Enforced for session writes, including login and password reset (`CsrfAlwaysSessionAuth`) | `test_csrf_enforced_for_session_writes` |
| Authorization | Role checks (`require_roles`). Branch isolation for receptionist, coordinator and doctor. Doctors limited to tags/status. Analyst limited to managers | tests in `crm/tests.py`, `test_prompt03` |
| CORS | Same-origin app; **only** the public web chat answers cross-origin, only for origins in `MEDMIND_WEBCHAT_ORIGINS`, never with credentials | `WebChatWidgetTests` |
| Webhooks | Meta `X-Hub-Signature-256` HMAC; Twilio `X-Twilio-Signature`; replay/dedupe by external id; rate limits | `test_prompt03` |
| AI safety | Drafts need staff approval. Emergency, medical and complaint messages escalate. Slots only from real availability. Analyst uses catalogue queries only (no SQL from text). Reply in the patient's language | `test_prompt03`, `test_release` |
| Patient data access | Full-record reads and deletions audited in an append-only `AuditLog` | tests |
| Marketing consent | Opt-out by keyword or staff toggle; campaigns exclude opted-out patients | `MarketingOptOutTests` |
| Web headers (Caddy) | HSTS, `X-Frame-Options: DENY`, nosniff, Referrer-Policy, Permissions-Policy, CSP `frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`, COOP same-origin | `curl -I https://localhost:8443` on the local stack |
| Containers | Non-root app users; secrets mounted as files (`*_FILE`), never in images or env files; memory/CPU/PID limits; health checks; restart policies; log rotation | `docker compose config`; `docker stats` |
| Backups | Daily dumps, retention, restore refuses another customer's backup, `verify-restore` restores into a throw-away database. **restic** encrypted copy tested locally: init → backup → `check` → restore, checksum matched, and no plaintext found in the repository files | doc 18 §6 |
| CI/CD | Least-privilege `permissions`; secret scan, dependency audits and image scans in CI; image CRITICAL blocks release; deploy only manual with per-customer environment approval | workflow files (parsed). **The workflows have not been run on GitHub** (no remote yet) |

## 4. Accepted risks and follow-ups
| Risk | Level | Mitigation / plan |
| --- | --- | --- |
| No two-factor sign-in | Medium | Lockout, strong passwords, idle timeout, audit. Add TOTP (doc 29 L6) |
| CSP has no `script-src` policy yet | Low | `frame-ancestors`, `object-src`, `base-uri` and `form-action` are set. A nonce-based script policy needs Next.js middleware; planned |
| Local backups are not encrypted at rest | Medium | Encrypted disk/volume on each host; offsite copy encrypted with restic (doc 29 M6) |
| Document upload not built (metadata only) | n/a | No file-upload attack surface yet; type/size limits are already defined |
| GitHub Actions, GHCR and deploy workflows never run | Medium | First run after the private repository exists (doc 34 §J) |
| Third-party channels never tested against real providers | n/a for security | Signature checks are tested with real algorithms and fixtures |

## 5. Before real patient data (checklist)
- [ ] Legal: PDPC position and consent wording approved (docs/legal).
- [ ] Host hardened per doc 16 §3 and doc 19; disk encrypted; SSH keys only.
- [ ] `preflight` passes with the real domain; HTTPS certificate valid.
- [ ] Offsite encrypted backup running; restore test logged.
- [ ] CI green on GitHub; release image scanned; deployed by tag.
- [ ] Owner and managers trained on roles, branch access, opt-out and AI approval.

Signed (engineering): _pending the owner's review_. No legal or compliance sign-off is implied.
