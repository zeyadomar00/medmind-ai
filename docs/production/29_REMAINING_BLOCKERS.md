# 29 — Remaining Blockers

_2026-12-18 · updated after the final execution milestone (doc 34). Earlier: F1–F9 (doc 27), validation (doc 28). Classes: **CRITICAL** (blocks any real patient data), **HIGH** (blocks the first customer go-live), **MEDIUM** (fix before the second customer or soon after go-live), **LOW** (quality), **EXTERNAL DEPENDENCY** (needs an account, credential, purchase or third party; your approval)._

## CRITICAL
| # | Item | Why | Owner / next step |
| --- | --- | --- | --- |
| C1 | **Legal review and PDPC position** for health data (Egypt PDPL, Law 151/2020 and its Executive Regulations) | Health data is sensitive data; a licence or registration position, explicit consent and transfer permits are required before real patients | Egyptian lawyer + clinic (controller). Until then: test data only |
| C2 | **Consent wording** shown to patients on every channel (WhatsApp, SMS, web chat) and in the Privacy Policy | Needed for lawful processing and for cross-border channels | Lawyer + clinic; draft wording now in `docs/legal/PATIENT_CONSENT.md`. Marketing opt-out is implemented (STOP keywords + staff toggle; campaigns skip opted-out patients). If the lawyer requires **opt-in** for marketing, the default must change before the first campaign |

## HIGH
| # | Item | Why | Next step |
| --- | --- | --- | --- |
| H1 | **Offsite encrypted backup** not running on a real host | Without it, losing the server loses the data since the last manual copy | restic encryption + restore was tested locally to a local repository (doc 18 §6). On the customer host: a second disk or a bucket, one repository + password per customer |
| H2 | **Hosting choice and server** for the first customer (H1 QNT-managed, H2 customer cloud, H3 on-premise; doc 24 §3) and data location | Decides the DPA wording and any transfer permit | Your decision with the clinic; no purchase made |
| H3 | **Real domain + TLS** | Preflight correctly blocks without a real `ALLOWED_HOSTS` domain | DNS record for the customer's app domain |
| H4 | **SMTP** for invites, password resets and alerts | Owners can't receive the set-password e-mail; alerts go nowhere | Pick a provider (doc 21) |
| H5 | **Release pipeline run on GitHub** (`ci.yml`, `release.yml`, `deploy.yml`) and the private registry | Implemented and validated locally only; there is no GitHub remote | Create the private repository/organisation, push (with your approval), run CI and a first tagged release |

## MEDIUM
| # | Item | Why | Next step |
| --- | --- | --- | --- |
| M1 | **Document upload** (files) not built; documents are metadata-only | Clinics will expect attachments | Upload endpoint with type/size limits and malware scanning decision; storage and backups are ready |
| M2 | **Uptime monitor** from outside the server | `/health/ready/` exists; nothing polls it externally | Choose a monitor (free tiers exist) per customer domain |
| M3 | **Server hardening checklist** applied on a real host | Documented (doc 16 §3, doc 19); never applied to a real server | First host setup |
| M4 | **Deployment register** location | Template and `register-entry.sh` exist; the register must live in a private QNT system | Choose the place (private sheet / internal repo) |
| M5 | **Dependabot / dependency updates** not enabled | Needs the GitHub repository | Enable after H5 |
| M6 | Local backups are not encrypted at rest on the host | Offsite copies are encrypted; local ones rely on disk encryption | Use an encrypted disk/volume on each host (provider option or LUKS) |

## LOW
| # | Item | Note |
| --- | --- | --- |
| L1 | 36 ESLint warnings (0 errors), down from 59 | Remaining: `Date.now()` during render (17), setState inside effects (16), two intentional hard navigations, one recursive undo callback. Fixing them changes render behaviour; left for a dedicated refactor with UI tests |
| L5 | Automatic time-based data purging not built | The clinic deletes on a schedule (DATA_RETENTION_POLICY.md) |
| L6 | No two-factor sign-in | Strong passwords, lockout, 8 h idle timeout and audit exist; add TOTP before multi-branch groups |
| L2 | The dev database shows the demo name through the demo-only fallback until the next demo reset/seed writes the profile | Dev only; no effect on customer deployments |
| L3 | A bogus 836-byte local-test backup `db-20261218-1153.*` (also in `weekly/`) in the local-test backups volume | Local test volume only; delete it yourself (`docker compose … exec backup` then remove the files). I was not allowed to delete it from a scripted shell |
| L4 | Frontend Docker build needs network access to npm; one build attempt failed with a transient npm network error and succeeded on retry | CI builds images, not customer hosts (registry mode) |

## EXTERNAL DEPENDENCY
| # | Service | What is needed | Status |
| --- | --- | --- | --- |
| E1 | **WhatsApp Business Platform (Meta)** | The clinic's Business Portfolio, app, WABA, number, permanent token, app secret, approved templates (doc 12) | Implemented + locally tested with signed simulated webhooks; **not sandbox or live tested**. Free Meta test number possible (doc 37 §4) |
| E2 | **Twilio SMS** | The clinic's account SID, token, Egypt sender | Not live |
| E3 | **Messenger / Instagram** | The clinic's page and permissions | Not live |
| E4 | **Anthropic (optional AI)** | API key used for that customer only; clinic approval; transfer permit | Off by default (`rules`) |
| E5 | **SMTP provider** | Account and DNS (SPF/DKIM) on the customer's domain | Pending (H4) |
| E6 | **Offsite bucket (S3-compatible)** | Account, bucket, write-only key per customer | Pending (H1) |
| E7 | **GitHub organisation + GHCR** | Private repo, environments per customer, read-only pull token per host | Pending (H5). `gh` CLI not installed here and no remote exists; free to create (doc 37 §4) |
| E8 | **Server / VPS or customer infrastructure** | Per H2 | Pending |

No provider integration is claimed live. Each becomes live only after an end-to-end test with that clinic's own credentials (doc 15).
