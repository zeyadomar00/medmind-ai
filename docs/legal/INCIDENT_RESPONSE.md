# Incident Response Procedure

## Severity levels
| Level | Examples | Respond | Notify |
| --- | --- | --- | --- |
| **SEV1** | app down for everyone; data breach suspected; data loss; wrong-patient data shown | immediately, any hour | clinic owner within 1 h; PDPC / patients per §5 if personal data |
| **SEV2** | one feature down (inbox, booking, WhatsApp sending); worker stopped; backups failing | within 1 h during clinic hours | clinic manager the same day |
| **SEV3** | slow pages; a single user's problem; cosmetic bugs | next working day | in the weekly update |

## Roles
- **Incident lead** ([name]): coordinates and decides.
- **Operator** ([name]): investigates and fixes.
- **Clinic contact** ([owner/manager]): informs staff and patients.
- **Legal/DPO** ([name]): breach assessment and notifications.

## Steps
1. **Detect.** An alert e-mail (health checks, server errors), a staff report, or a monitoring check (doc 17).
2. **Triage.** Classify the severity and open an incident note: time, reporter, symptoms. Never paste patient data or secrets into the note.
3. **Contain.**
   - Outage: roll back (`deploy/scripts/rollback.sh`) if a release caused it.
   - Suspected breach:
     - rotate the exposed secrets (doc 19 §Rotation);
     - deactivate the affected accounts (Team → Deactivate);
     - preserve the logs and the audit log (`/api/v1/audit-log/`);
     - do not delete evidence.
   - Bad outbound messages: clear the channel's credentials so the channel turns `off`. Messages stay queued and are not sent.
4. **Recover.**
   - Fix the cause, or restore (doc 18).
   - Confirm `/api/v1/health/ready/` and `/api/v1/system/status/`.
   - Run the smoke checklist (doc 17).
5. **Notify.**
   - Inform the clinic.
   - For a personal-data breach, the controller (the clinic) notifies the **PDPC** and, where required, the affected people within the deadlines of Law 151/2020 and its Executive Regulations. The operator supplies the facts.
6. **Review.** Within 5 working days, a blameless review: timeline, cause, impact (records and people affected), what worked, actions with owners and dates.

## Breach assessment questions
- What data was involved (health data? children)?
- How many people?
- Was it encrypted?
- Who could have accessed it?
- Is it still exposed?
- Can it be recovered?
- What harm could follow?

## Contacts
| Who | How |
| --- | --- |
| Incident lead | [phone] |
| Hosting provider support | [link] |
| Meta business support | [link] |
| PDPC | [official contact] |
