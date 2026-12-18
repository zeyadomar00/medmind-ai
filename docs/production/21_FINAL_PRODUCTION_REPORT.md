# 21 — Final Production Report (Prompt 04)

**Date:** 2026-12-18 · **Scope:** deployment and launch preparation of MedMind AI.
Nothing was purchased, deployed publicly or committed. Everything ran locally; the production-like stack is bound to `127.0.0.1`.

## Launch decision: 🟡 READY WITH RESTRICTIONS

**Ready for a pilot at one clinic, on a separate pilot server, with test data only.**
**Not ready for real patient data** until the go-live gate in doc 20 §7 is passed.

### Restrictions
1. **No real patient data** until the legal review, PDPC position, consent wording and offsite backups are done (Egypt PDPL treats health data as sensitive).
2. **Channels off** (WhatsApp, Messenger, Instagram, SMS) until the clinic's own accounts are verified end to end (doc 12). Web chat and the inbox work.
3. **The AI receptionist uses the built-in `rules` provider** unless an AI provider and its data terms are approved.
4. **Hosting must be approved and bought by you.** The recommendation is in doc 16 §1.
5. **The first deploy must re-run the verifications that local testing couldn't cover** (below).

## Evidence

### Automated tests (all run on 2026-12-18)
| Suite | Result |
| --- | --- |
| Django: full `crm` suite **inside the production backend image against PostgreSQL 17** | ✅ **129 tests, OK** |
| Django: full `crm` suite on SQLite (development) | ✅ **129 tests, OK** (1 skipped: a PostgreSQL-only check) |
| Prompt 04 tests (`crm.test_prompt04`): health and readiness, alerts, browser error reports, preflight, bootstrap, **17-step launch journey** | ✅ included above |
| `manage.py check`, `makemigrations --check` | ✅ no issues, no missing migrations |
| Frontend: `eslint` | ✅ 0 errors (59 warnings, see tech debt) |
| Frontend: `tsc --noEmit --noUnusedLocals --noUnusedParameters` | ✅ |
| Frontend: Vitest | ✅ 8/8 |
| Frontend: production build (`next build`, Django mode) | ✅ compiled, 18 pages |

The first PostgreSQL run found 2 problems, both in the **tests**, not the app:
- The old suite assumed development settings (simulated channels, demo data allowed). These are now pinned on the test base class.
- One preflight test expected SQLite. It now accepts either database.

Re-run: 129/129 OK.

### Production QA — the 17 workflows (`ProductionJourneyTests.test_launch_checklist`, empty database, real channel mode)
| # | Workflow | Result |
| --- | --- | --- |
| 1 | Owner creates the clinic (`bootstrap_clinic` + invite) | ✅ |
| 2 | Owner signs in from the invite link | ✅ |
| 3 | Owner adds branches | ✅ |
| 4 | Owner adds staff (invite e-mails) | ✅ |
| 5 | Doctor schedules | ✅ |
| 6 | Services | ✅ |
| 7 | Lead created | ✅ |
| 8 | Lead moves through the pipeline | ✅ |
| 9 | Lead converts to patient | ✅ |
| 10 | Appointment booked (conflicts and out-of-hours refused) | ✅ |
| 11 | Inbound message arrives (web chat) | ✅ |
| 12 | AI drafts a reply; staff approve | ✅ |
| 13 | Automation runs | ✅ |
| 14 | Task assigned and completed | ✅ |
| 15 | Analytics show the data | ✅ |
| 16 | AI analyst answers from data (Arabic question), and empty periods say "no data" | ✅ |
| 17 | Another branch's employee can't access the records (403/404) | ✅ |

The same sequence was checked by hand on the production-like stack over HTTPS:
- invite → set password → sign in;
- `Secure` + `HttpOnly` cookies;
- create a branch with CSRF → 201, without → 403;
- `/system/status/` all green.

### UI (browser, demo data in development)
| View | Result |
| --- | --- |
| English LTR, desktop 1440×900: dashboard | ✅ |
| Arabic RTL, desktop: inbox (sidebar on the right, mirrored layout) | ✅ |
| Arabic RTL, tablet 768×1024: appointments week view | ✅ |
| Arabic RTL and English LTR, mobile 375×812: patients (no horizontal page overflow; `dir` switches) | ✅ |
| Console errors during the run | ✅ none |
| Browser error report → server log, query string stripped | ✅ |

### Infrastructure (local production-like stack)
- Images build: backend 292 MB, frontend 316 MB.
- Non-root containers, read-only filesystems, all capabilities dropped.
- All services healthy.
- Migrations applied on PostgreSQL 17 from empty.
- HTTPS via Caddy, security headers present, only 443 published (on localhost).
- Backup → verify → **full restore drill: ready again in 10 s**, data back to the backup state.
- Details: doc 16 §6 and doc 18 §6.

## What changed in Prompt 04
- **Health and monitoring:**
  - `/health`, `/health/ready`, `/system/status`;
  - JSON logs with request ids and slow-request logging;
  - worker heartbeat;
  - e-mail alerts on failure and recovery;
  - browser error reporting (built in, no third-party service).
- **Docker:** production images, compose stack (Caddy, frontend, backend with gunicorn, worker, PostgreSQL 17, backup), file-based secrets, `preflight` command, `bootstrap_clinic` command.
- **Backups:** daily dump with checksum and row-count manifest, retention, verify-restore, guarded restore, offsite script (restic).
- **CI/CD:**
  - CI: lint, types, tests, build, migration check, PostgreSQL tests, image build and security checks;
  - manual, approved deploy workflow.
- **Tooling:** ESLint 9 + Vitest added (approved). `gunicorn` added (approved).
- **Docs:** 16–21, user, admin and employee guides; privacy, terms, data handling and incident response drafts.

No features were removed, no UI was redesigned, and no business logic changed. The only app-code changes are additive: the health endpoints, the error boundary that reports and offers retry, and the settings for secret files and hosts.

## Not verified (needs a real environment)
| Item | Why | Where |
| --- | --- | --- |
| Let's Encrypt certificate on a real domain | no domain or server yet | doc 16 |
| Real SMTP delivery (invites, alerts) | no provider yet | doc 17 §2 |
| GitHub Actions CI and deploy workflows | repository not pushed; nothing committed | doc 16 §5 |
| Offsite encrypted backups | bucket not approved | doc 18 §4 |
| Live WhatsApp, Meta and Twilio channels; external AI provider | credentials and accounts needed | docs 12–13 |
| Performance under real load | no pilot traffic yet | doc 17 §4 |
| Legal review and PDPC registration or licence | lawyer needed | `docs/legal/` |

## Technical debt and known limits
- **59 ESLint warnings** (React Compiler rules: `set-state-in-effect`, `purity`, etc.). Set to warn; not bugs found in testing; fix gradually.
- **Patient documents are metadata only.** There are no file uploads yet. The media volume and backup are ready for them.
- **RPO is 24 h on the pilot** (daily dump). For production use managed PostgreSQL with point-in-time recovery or WAL archiving.
- `/admin/` is public behind login and lockout. Optionally restrict it by IP.
- npm blocked esbuild's postinstall script (allowScripts). Vitest works; review it if native builds are needed.

## Egypt data protection: summary (not legal advice)
Law 151/2020 and its Executive Regulations (Decree 816/2025, issued Nov 2025) apply to clinics and to MedMind as processor.
- **Health data is sensitive data:** it needs explicit written consent and a PDPC licence.
- **Cross-border transfer** (hosting outside Egypt) needs a PDPC licence or permit, plus consent.
- **The compliance deadline is reported around late 2026.** Confirm the current PDPC position with counsel.

Sources:
- [Lexology (1)](https://www.lexology.com/library/detail.aspx?g=334b6157-bbeb-474d-ba67-11140e89cc07)
- [Lexology (2)](https://www.lexology.com/library/detail.aspx?g=3767ec4b-5459-40f9-84f3-de333175650f)
- [Shalakany — New Executive Regulations (PDF)](https://shalakany.com/wp-content/uploads/2025/12/New-Executive-Regulations-for-Egypts-Personal-Data-Protection-Law-.pdf)
- [Sharkawy & Sarhan — Executive Regulations and the Data Protection Centre](https://www.shandpartners.com/insights/briefings/telecoms-media-technology/the-issuance-of-the-executive-regulations-of-the-data-protection-law-and-the-establishment-of-the-data-protection-centre/)
- [Shehata & Partners — Executive Regulations (PDF)](https://shehatalaw.com/wp-content/uploads/2026/01/Shehata-Partners-Publications-Data-Protection-Executive-Regulations-English.pdf)
- [LawLab Africa — Egypt](https://research.lawlab.africa/egypt/)
- [RecordingLaw — Egypt data privacy laws](https://www.recordinglaw.com/world-laws/world-data-privacy-laws/egypt-data-privacy-laws/)

## Your next steps (in order)
1. Review and approve the hosting option (doc 16 §1). Buy the server and domain.
2. Create the GitHub repository and approve the first commit and push. Then turn on branch protection and environments.
3. Pick an SMTP provider and an offsite bucket.
4. Deploy the pilot (doc 16 §4, doc 20 §2), then run the smoke checklist.
5. Send `docs/legal/*` to an Egyptian lawyer. Start the PDPC process.
6. Run the pilot on test data for at least 2 weeks, then use the go-live gate (doc 20 §7).

## Addendum (2026-12-18): deployment model
Product decision: MedMind AI is a **dedicated deployment per customer**, not SaaS. See doc 24 (deployment model) and doc 25 (architecture decisions and findings F1–F9). The launch decision above applies to **one customer's pilot deployment**. **Update (same day): findings F1–F9 are resolved and validated** (docs 26–28). Demo UI is hidden in customer deployments, clinic identity comes from each deployment's data, deployments carry a customer identity, backups are labelled and guarded per customer, and releases ship as private images. Remaining blockers: doc 29.
