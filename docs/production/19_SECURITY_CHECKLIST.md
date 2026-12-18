# 19 — Security Checklist

✅ done and verified · 🟡 done, not verifiable until deployed · ⏳ open (owner named in doc 20) · ⚠️ accepted risk

## Application (Prompts 01–03, re-verified 2026-12-18)
| Item | Status | Evidence |
| --- | --- | --- |
| Session auth: HttpOnly, `Secure` and `SameSite=Lax` cookies; 8 h idle timeout | ✅ | HTTPS run through the proxy: `Set-Cookie: sessionid=…; HttpOnly; Secure; SameSite=Lax` |
| CSRF on every state-changing request | ✅ | Create branch: with token 201, without 403. Cross-site login without a token: 400 |
| Login lockout and rate limits (login, password reset, API, webhooks, browser error reports) | ✅ | Tests. Password-reset throttle hit (429) during manual QA |
| Password policy (10+ characters, common or numeric refused); one-time invite and reset links | ✅ | Tests; invite flow used end to end |
| Roles and branch scoping (object-level) | ✅ | Prompt 02 tests; QA journey step 17 (another branch's receptionist: 403/404) |
| Audit log of sensitive actions | ✅ | Tests; `bootstrap_clinic` writes `staff_created` |
| No secrets in code or git; `.env*`, `deploy/secrets/`, `deploy/env/*.env` git-ignored | ✅ | `.gitignore`; preflight reports names only |
| Integration credentials only from the environment; status endpoint never shows values | ✅ | Prompt 03 test |
| Webhook signatures (Meta HMAC-SHA256, Twilio HMAC-SHA1) | ✅ | Prompt 03 tests |
| AI: human approval, no medical advice, no invented slots or numbers; no SQL from the model | ✅ | Prompt 03 tests |
| Logs carry no tokens, message text, full phone numbers or bodies; browser reports drop query strings and mask phone numbers and e-mails | ✅ | Tests plus a manual check of the server log line |
| Demo data blocked outside development (`ALLOW_DEMO_DATA=0`, preflight) | ✅ | Prompt 02 tests; preflight test |

## Infrastructure (Prompt 04)
| Item | Status | Evidence |
| --- | --- | --- |
| HTTPS only, automatic certificates, HSTS (1 year) | 🟡 | Caddy config. Local run uses Caddy's internal CA; Let's Encrypt needs the real domain |
| Security headers: nosniff, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy; no `Server` / `X-Powered-By` | ✅ | `curl -I` through the proxy |
| Only 80/443 public; database, API and worker on an internal network | ✅ | Local run: only `127.0.0.1:8443` published; db has no port |
| Containers: non-root (uid 10001 / node), read-only root filesystem, `no-new-privileges`, all capabilities dropped | ✅ | Compose config; CI checks uid; containers healthy with these settings |
| Secrets as files (`/run/secrets`), never in image layers or `docker inspect` env | ✅ | Compose `secrets:`; Django reads `*_FILE` |
| `DEBUG=0`, refuses the dev secret key; `check --deploy` in `migrate` | ✅ | Migrate output: only the HSTS and SSL-redirect warnings, both handled by Caddy |
| `preflight` blocks unsafe production settings | ✅ | Tests |
| Dependency pinning (`requirements*.txt` pinned, `package-lock.json`); images from official bases | ✅ | |
| Dependency vulnerability scanning | ⏳ | Enable GitHub Dependabot alerts and security updates when the repository is pushed (free) |
| Backups encrypted offsite | ⏳ | `offsite.sh` (restic) written; bucket pending approval |
| Server hardening: SSH keys only, firewall, unattended upgrades | ⏳ | Doc 16 §3, at provisioning |
| External uptime monitor | ⏳ | Doc 17 §2 |
| Django admin `/admin/` reachable publicly (staff with `is_staff` only, same lockout rules) | ⚠️ | Optional: restrict it to office or VPN IPs in the Caddyfile (`@admin remote_ip …`) |
| Browser error reports accepted without sign-in (rate-limited, truncated, no storage beyond logs) | ⚠️ | Needed to capture errors on the login page |

## Customer isolation (dedicated deployments, docs 24–27)
| Item | Status | Evidence |
| --- | --- | --- |
| One database, storage, secret set and backup set per customer; no tenant columns, no shared services holding patient data | ✅ | `test_dedicated.SingleCustomerSchemaTests`; doc 25 ADR-001/002 |
| Fresh secrets per customer; a host can't be set up twice | ✅ | `new-customer.sh`; `deploy/tests/test-scripts.sh` |
| Deployment identity required (`MEDMIND_CUSTOMER`) by compose, deploy.sh and preflight | ✅ | tests + compose refuses to start without it |
| Backups labelled per customer; restore refuses another customer's backup; offsite refuses a repository of another customer | ✅ | `deploy/tests/test-scripts.sh` (exit 4 on foreign restore) |
| Deploy secrets per customer (one GitHub environment per customer); workflow inputs validated, not interpolated into shell | ✅ | `deploy.yml` |
| No application source on customer hosts (registry mode) | 🟡 | `release.yml` + `make-bundle.sh`; needs the GitHub organisation and private registry |
| No demo data or demo UI in customer deployments | ✅ | `ALLOW_DEMO_DATA=0` + preflight + `/app/config/` gate (F1) |
| No hardcoded clinic identity in code | ✅ | F2 + source-scan test |
| CSRF required on the **anonymous** auth endpoints too (login, password reset, reset confirm): blocks login CSRF. Found and fixed during the 2026-12-18 validation | ✅ | `CsrfAlwaysSessionAuth`; `test_dedicated.AnonymousAuthCsrfTests`; browser check: 403 without token, 200 with |

## Process
| Item | Status |
| --- | --- |
| Protected `main` branch, required CI checks and reviews | ⏳ needs the GitHub repository (doc 16 §5) |
| Deploys only by the manual, approved workflow | ✅ `deploy.yml` (`workflow_dispatch`, one environment per customer with reviewers); nothing deploys on push or tag (`release.yml` only builds) |
| Incident response procedure | ✅ `docs/legal/INCIDENT_RESPONSE.md` |
| Access review: operators and clinic staff, quarterly | ⏳ calendar entry |
| Penetration test / external security review before production | ⏳ recommended before onboarding more than one clinic |

## Rotation
| Secret | How | When |
| --- | --- | --- |
| `django_secret_key` | new random value in `deploy/secrets/django_secret_key`; `$C up -d backend worker`. **Signs everyone out**; invalidates reset links and web-chat tokens | quarterly / on exposure |
| DB password | `ALTER USER medmind PASSWORD '…'`; update `db_password` and `database_url`; restart backend, worker and backup | quarterly / on exposure |
| WhatsApp system-user token | Business settings → System users → generate; update the env; restart | when it expires / on exposure |
| Twilio auth token | Twilio console secondary token → promote; update; restart | on exposure |
| Staff passwords | owner resets from Team; staff use "Forgot password" | on leaving / on suspicion |

## Data protection (Egypt — Law 151/2020 and Executive Regulations, Decree 816/2025)
| Item | Status |
| --- | --- |
| Privacy notice, terms, data handling policy, DPA outline | 🟡 drafts in `docs/legal/`, **lawyer review required** |
| PDPC licence or registration (controller and processor; **sensitive health data** licence) | ⏳ legal |
| Hosting location / cross-border transfer permit | ⏳ decision (doc 16 §1) |
| Patient consent capture (explicit, written) and marketing opt-in | ⏳ clinic process plus intake form wording |
| Breach notification readiness | 🟡 procedure written |
