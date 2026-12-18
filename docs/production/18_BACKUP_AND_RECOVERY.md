# 18 — Backup and Recovery

## 1. Targets

| | Target | How it is met |
| --- | --- | --- |
| **RPO** (max. data loss) | **24 h** for the pilot; **≤ 1 h** for production | Pilot: daily `pg_dump` at 02:00 Cairo. Production: managed PostgreSQL with point-in-time recovery (doc 16, option B), or add WAL archiving |
| **RTO** (max. downtime to restore) | **4 h** | Scripted restore. Measured locally: **10 s** for the pilot-size database (§6); a 1 GB database is expected to take minutes. Rebuilding a lost server from scratch is the long part: about 1–2 h |
| Retention | 14 daily, 8 weekly (Friday), 12 monthly | `backup.sh` prunes locally; `offsite.sh` uses the same policy in the bucket |
| Restore tested | **monthly**, and after every change to backup scripts or the database version | `verify-restore.sh` |

## 2. What is backed up

| Data | How | File |
| --- | --- | --- |
| PostgreSQL (all clinic data, users, audit log) | `pg_dump --format=custom` (compressed, consistent snapshot) | `db-YYYYmmdd-HHMM.dump` + `.sha256` + `.counts` (row counts of key tables) |
| Uploaded files (`media` volume) | `tar.gz` | `media-YYYYmmdd-HHMM.tar.gz` + `.sha256` |
| Configuration | `deploy/env/production.env` and `deploy/secrets/*`: **not** in the backup volume. Keep an encrypted copy in the operator's password manager | — |
| Code and images | git tags; images are rebuilt from the tag | — |

Patient documents are metadata-only in this version (no files uploaded yet). The media backup is ready for when uploads arrive.

## 3. On the server

- The **`backup` service** (`docker-compose.prod.yml`) runs `deploy/backup/backup.sh loop`: once a day after `BACKUP_HOUR`, retrying every 15 min on failure.
- Safety checks:
  - the dump is checked with `pg_restore --list`;
  - only complete dumps get the final name;
  - an empty or unmigrated database fails the backup instead of writing an empty file;
  - files are created mode `600`.
- The backend mounts the volume **read-only**. `/system/status/` and the alert e-mails report when the newest dump is older than 26 h.
- Manual backup: `$C exec backup /bin/sh /scripts/backup.sh once`. `deploy.sh` runs it before every release.

## 4. Offsite and encrypted (secure storage)

A copy on the same server isn't a backup against losing the server. `deploy/backup/offsite.sh` runs on the host by cron at 03:30:

- uses **restic**, which encrypts client-side with AES-256;
- sends the copy to an **S3-compatible bucket** at a different provider or region;
- the bucket key can write and list but not delete;
- versioning or object lock is enabled on the bucket.

The restic password is stored **off the server** (operator password manager). Without it the backups can't be read.

**Status: not set up.** It needs a bucket (about $1–5/month for this size; your approval) and restic on the host. Until then, the RPO for "server lost" equals the age of the last manual copy.

## 5. Procedures

### 5.1 Verify a backup (safe; never touches live data)
```sh
$C exec backup /bin/sh /scripts/verify-restore.sh              # newest
$C exec backup /bin/sh /scripts/verify-restore.sh db-20270105-0200.dump
```
It checks the checksum, that the archive is readable, and the restore into the scratch database `medmind_restore_check`. It then compares row counts with the backup's manifest, drops the scratch database, and prints the restore time.

### 5.2 Full restore (replaces live data)
1. Announce downtime and stop writes: `$C stop backend worker`.
2. Take a backup of the current state first: `$C exec backup /bin/sh /scripts/backup.sh once`.
3. Restore:
   ```sh
   $C exec backup /bin/sh /scripts/restore.sh db-20270105-0200.dump --confirm medmind
   ```
   This is a single transaction: either the whole backup is applied or nothing changes. The database name must be typed.
4. Restore files if needed: `tar -xzf media-....tar.gz` into the `media` volume.
5. `$C start backend worker`. Wait for `/api/v1/health/ready/`, then run the smoke checklist (doc 17 §6).
6. Write down what was lost (between the backup time and the incident) and tell the clinic.

### 5.3 Server lost
1. Provision a new server (doc 16 §3).
2. Restore `production.env` and the secrets from the password manager.
3. `restic restore latest --target /tmp/r` and copy the dumps into the new `backups` volume.
4. `deploy.sh <last tag>`, then §5.2 step 3.
5. Point DNS to the new IP.

Expected time: 1–2 h.

## 6. Recovery test log

| Date | Where | Test | Result |
| --- | --- | --- | --- |
| 2026-12-18 | Local production-like stack (PostgreSQL 17, Docker) | `backup.sh once` on the bootstrapped clinic database | ✅ 136 KB dump, checksum and manifest written |
| 2026-12-18 | same | `verify-restore.sh` into a scratch database | ✅ restore OK, row counts equal the manifest |
| 2026-12-18 | same | **Full restore drill**: added a branch after the backup, stopped backend and worker, `restore.sh --confirm`, started again | ✅ data back to the backup state (2 → 1 branches, owner intact), `ready` 200 after **10 s** |
| 2026-12-18 | same | Backup of an empty (unmigrated) database | ✅ refused with exit 1; no empty dump written. This was a bug found in testing and fixed |
| — | Real server + offsite bucket | `offsite.sh` + restore from the bucket | ⏳ not yet (no server or bucket) |
