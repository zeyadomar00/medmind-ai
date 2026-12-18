# 20 — Pilot Launch Guide

One clinic, limited users, a separate environment, **test data only** until the go-live gate (§7) is passed.

## 1. Pilot environment (separate from everything else)
| | Pilot |
| --- | --- |
| Server | its own VPS (doc 16, option A). Never shared with demo, production or **any other customer** |
| Customer slug | e.g. `nile-dental-pilot`, set by `deploy/scripts/new-customer.sh` (doc 16 §3). Separate secrets, database and backup repository from the later production deployment |
| Domain | e.g. `pilot.<your-domain>` |
| Database | its own PostgreSQL volume, its own secrets |
| Release | release tags only; deploy through the approved `Deploy` workflow with customer `<slug>-pilot` (its own GitHub environment) |
| Demo data | **off** (`ALLOW_DEMO_DATA=0`); the demo seed refuses to run |
| Channels | off until the clinic's own WhatsApp number is verified (`MEDMIND_INTEGRATIONS` empty). The AI receptionist uses the `rules` provider unless an AI provider is approved |

## 2. Before day one (operator checklist)
- [ ] Hosting approved and purchased **by the owner** (doc 16 §1). Domain DNS `A` record set.
- [ ] Server prepared (doc 16 §3); `deploy/env/production.env` and `deploy/secrets/*` filled in.
- [ ] `deploy.sh <tag>` succeeded; `preflight` shows **no blocking problems**.
- [ ] SMTP works: send a test invite to yourself.
- [ ] External uptime monitor on `/api/v1/health/ready/` (doc 17 §2).
- [ ] Offsite backup bucket set up and the first `offsite.sh` run completed (doc 18 §4). **Or** a written acceptance that the pilot runs without one, on test data only.
- [ ] `verify-restore.sh` passed on the server.
- [ ] Branch protection on `main`; GitHub environment `<slug>-pilot` with reviewers and that host's secrets only (doc 16 §5).
- [ ] Demo UI absent: `https://<domain>/api/v1/app/config/` returns `{"demo": false}`, and the sign-in page shows no demo accounts.
- [ ] Deployment register line added (`deploy/scripts/register-entry.sh`).

## 3. Clinic setup
```sh
$C run --rm backend bootstrap_clinic \
  --clinic-en "Clinic name" --clinic-ar "اسم العيادة" \
  --branch-en "Main branch" --branch-ar "الفرع الرئيسي" \
  --owner-en "Owner name" --owner-ar "اسم المالك" \
  --owner-email owner@clinic.example --phone +20...
```
This works only on an empty database. The owner receives an invite e-mail, sets their password, and follows the **Admin Guide** §2: profile, hours, branches, services, team, doctor schedules.

## 4. Test data
- Use made-up patients only, e.g. "مريض تجريبي ١", phone numbers `+20100000XXXX`, e-mails `@example.com`.
- Do not use the demo seed in the pilot.
- Suggested set: 20 test patients, 30 leads across sources, a week of appointments for 2 doctors, 5 conversations (web chat), 3 automations from the templates.

## 5. Training (2 sessions × 60 min)
| Session | Who | Content | Material |
| --- | --- | --- | --- |
| 1 — Setup and admin | owner, manager | settings, team, schedules, roles, analytics, AI analyst, system status, audit log | Admin Guide |
| 2 — Daily work | reception, coordinators, doctors | leads → pipeline → booking, inbox and approving AI drafts, tasks, privacy rules | Employee Guide (Arabic), User Guide |

Each trainee completes the QA journey once on test data: create lead → convert → book → confirm → complete.

## 6. Feedback and bug reporting
- One shared channel or sheet: **date/time, screen, what you did, what happened, expected, severity** (blocker / major / minor / idea). Screenshots **without patient data**.
- Errors in the browser are reported to the server automatically (`crm.client` log). Server errors e-mail the operators.
- Weekly 30-minute review with the clinic; fixes ship by the approved release process.
- Severity targets: blocker → same day (hotfix or rollback); major → within the week; minor or idea → backlog.

## 7. Go-live gate (real patient data)
Real patient data may be entered **only when every item is ticked and signed off by the owner**:
- [ ] Legal: privacy notice, terms and DPA reviewed by an Egyptian lawyer; clinic-signed DPA.
- [ ] PDPC: registration or licence for health data in progress or obtained, as advised by counsel; hosting location and cross-border transfer decided.
- [ ] Consent: intake consent wording approved; reception trained to collect it.
- [ ] Security: doc 19 has no ⏳ in "Infrastructure" (offsite backup, server hardening, uptime monitor, Dependabot).
- [ ] Operations: 2 weeks of pilot with no open blocker; at least one restore test on the server; alerts proven (trigger a test alert).
- [ ] Channels (if used): WhatsApp number verified, templates approved, end-to-end test from the clinic's phone passed (doc 12).

## 8. Rollback plan
| Situation | Action |
| --- | --- |
| Bad release | `./deploy/scripts/rollback.sh` returns to the previous tag (the database is untouched when the release had no migrations) |
| Release with a broken migration | restore the backup taken automatically by `deploy.sh` (doc 18 §5.2), then roll back the code |
| Pilot stopped | export the data the clinic needs (CSV exports), give the clinic a final backup if the DPA requires it, then delete the server and volumes **after written confirmation**; keep backups per the retention policy |
| Channel misbehaving | remove it from `MEDMIND_INTEGRATIONS` and restart; the inbox keeps working for other channels |
