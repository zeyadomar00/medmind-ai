# 09 — Database Migration (SQLite → PostgreSQL)

## Current status

- Code: PostgreSQL support via `DATABASE_URL` (`backend/config/settings.py`), driver `psycopg[binary]==3.3.10` (`backend/requirements-prod.txt`).
- Schema migration `0008_production_schema` applied to the local SQLite database after a backup (`backend/db.pre-0008.<timestamp>.sqlite3`).
- **PostgreSQL verification: see "Verification log" at the end** (filled from the real run).
- Nothing is deleted at any step; the SQLite file stays untouched as the rollback copy.

## Before you start

1. Stop the Django server (and anything writing to the database).
2. Back up the SQLite file:
   ```powershell
   cd backend
   Copy-Item db.sqlite3 "db.backup.$(Get-Date -Format yyyyMMdd-HHmmss).sqlite3"
   ```
3. Create the PostgreSQL role and database (as the `postgres` superuser — you type its password):
   ```powershell
   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -c "CREATE ROLE medmind LOGIN PASSWORD '<strong password>';" -c "CREATE DATABASE medmind OWNER medmind ENCODING 'UTF8';"
   ```
   Add `CREATEDB` to the role only on machines where you run the test suite (Django creates a temporary `test_…` database).
4. Install the driver: `.\.venv\Scripts\python -m pip install -r requirements-prod.txt`

## Migrate

Run from `backend/`. `DATABASE_URL` decides the target; an **empty** value forces SQLite for the export step.

```powershell
# 1. Export everything from SQLite (contains password hashes and patient data — keep it private, delete after)
$env:DATABASE_URL = ""
.\.venv\Scripts\python manage.py db_counts > counts-sqlite.json
.\.venv\Scripts\python manage.py dumpdata --natural-foreign --natural-primary `
    --exclude contenttypes --exclude auth.permission --exclude sessions --exclude admin.logentry `
    -o medmind-export.json

# 2. Point at PostgreSQL (or put DATABASE_URL in backend/.env) and build the schema
$env:DATABASE_URL = "postgres://medmind:<password>@localhost:5432/medmind"
.\.venv\Scripts\python manage.py migrate

# 3. Load the data and compare counts — the two files must be identical except "engine"
.\.venv\Scripts\python manage.py loaddata medmind-export.json
.\.venv\Scripts\python manage.py db_counts > counts-postgres.json
Compare-Object (Get-Content counts-sqlite.json | Select-String -NotMatch engine) (Get-Content counts-postgres.json | Select-String -NotMatch engine)

# 4. Smoke test
.\.venv\Scripts\python manage.py check --deploy
.\.venv\Scripts\python manage.py runserver 8000   # sign in, open a patient, book an appointment

# 5. Remove the export file once verified
Remove-Item medmind-export.json
```

`loaddata` runs in one transaction: if anything fails, nothing is written and you can fix and retry. Sessions are not copied: everyone signs in again once.

## Rollback

| Situation | Action |
| --- | --- |
| Problem during/after loading, before go-live | Unset `DATABASE_URL` (or remove the line from `backend/.env`) → Django uses the untouched SQLite file again. Optionally `DROP DATABASE medmind;` and start over. |
| Problem after go-live (new data written to PostgreSQL) | Restore the latest PostgreSQL backup (`pg_restore`, below). Do **not** fall back to SQLite — it lacks the new records. |
| Roll back the 0008 schema change itself | `manage.py migrate crm 0007` — drops the new constraints/tables (`DoctorSchedule`, `DoctorTimeOff`, `AuditLog`) **and their data**. Back up first; only for emergencies. |
| Roll back code | Restore the previous release; the 0008 additions are backwards compatible (older code ignores the new tables). |

## Backups & restore (PostgreSQL)

```powershell
# Nightly logical backup (custom format, compressed). Keep 30 days; copy off the server.
& "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe" -U medmind -h localhost -F c -f "medmind-$(Get-Date -Format yyyyMMdd).dump" medmind

# Restore into a fresh database (never over the live one)
& "C:\Program Files\PostgreSQL\18\bin\createdb.exe" -U postgres -O medmind medmind_restore
& "C:\Program Files\PostgreSQL\18\bin\pg_restore.exe" -U medmind -h localhost -d medmind_restore --no-owner "medmind-20261217.dump"
```

- Store the password in `%APPDATA%\postgresql\pgpass.conf` (or `PGPASSWORD` in the scheduled task's environment), never in scripts.
- **Restore drill**: restore the newest dump into `medmind_restore` monthly and run `manage.py db_counts` against it.
- Managed PostgreSQL (e.g. Azure/AWS/DigitalOcean): enable point-in-time recovery and keep logical dumps as a second layer.
- SQLite (development only): copy the file while the server is stopped.

## Verification log

| Step | Result |
| --- | --- |
| Data checks before 0008 (duplicates, ranges) | 0 violations |
| `migrate` 0008 on SQLite | OK (backup taken first) |
| Test suite on SQLite | 76 tests OK, 1 skipped (PostgreSQL-only concurrency test) |
| PostgreSQL migration & test run | _pending — see final report of Prompt 02_ |
