# Data retention policy — draft template

> **DRAFT. Not legal advice.** Periods in `[brackets]` must be set by the clinic with its lawyer (medical-record rules and Egypt PDPL). Each customer deployment applies its own policy to its own data only.

| Data | Where in MedMind | Kept for | How it ends |
| --- | --- | --- | --- |
| Patient record, appointments, ratings, notes | Patients, Appointments | [N] years after the last visit | Staff delete the patient (owner/manager); backups expire per the backup row |
| Conversations and messages | Inbox | [N] months after the conversation is resolved | [Manual deletion by the clinic. Automatic purge: not built; request it from QNT if required] |
| Leads who never became patients | Leads | [N] months after last contact | Bulk delete (owner/manager) |
| Marketing opt-out flag and date | Patient record | As long as the patient record exists | Kept so the patient is never re-contacted |
| Staff accounts | Team | Deactivated on leaving; removed after [N] months | Owner |
| Audit log (security events) | Server database | [N] years | [Manual purge by QNT on the clinic's instruction] |
| Application logs | Container logs | ~100 MB rotation per container (days to weeks) | Automatic rotation |
| Local backups (encrypted offsite copy optional) | Server `backups` volume | 14 daily, 8 weekly, 12 monthly | Automatic pruning by `backup.sh` / `offsite.sh` |
| End of contract | Whole deployment | Export within [30] days, final encrypted backup to the clinic | QNT deletes the server data and its backups after confirmation (ToS §13) |

Facts about the system (verified 2026-12-18):
- No data is shared between customers (dedicated deployments).
- Deleting a patient removes the patient record, their appointments and their uploaded documents from the live database. Their notes, tasks, activity entries and conversations (with messages) are **kept but detached** (no longer linked to a patient). To erase those too, staff delete them separately. Copies remain in backups until those backups expire.
- Automatic time-based purging is **not implemented**. Until it is, the clinic reviews and deletes data on a schedule (suggested: quarterly).
