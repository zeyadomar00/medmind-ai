# 06 — Database Architecture

_Prompt 02 · Django 5.2 + PostgreSQL 18 (production) / SQLite (local dev & tests only)._

## Current status

| Item | State |
| --- | --- |
| Engine selection | `DATABASE_URL` → PostgreSQL (`psycopg 3.3.10`); unset/empty → `backend/db.sqlite3` (`backend/config/settings.py::_database_from_url`) |
| Connections | `CONN_MAX_AGE` (env `DJANGO_DB_CONN_MAX_AGE`, default 60 s) + `CONN_HEALTH_CHECKS` |
| Migrations | `0001`–`0008`; **`0008_production_schema`** (this milestone) adds constraints, indexes, `DoctorSchedule`, `DoctorTimeOff`, `AuditLog` |
| Data checked before 0008 | 0 duplicate staff e-mails, 0 duplicate patient codes, 0 ratings outside 1–5, 0 durations outside 5–480 min |
| Tenancy | **Single clinic per deployment** (one database = one clinic). Clinic profile lives in `ClinicSettings.config["profile"]`. MedMind AI is sold as a **dedicated deployment per customer**, not SaaS, so there is no `Clinic` FK and none is planned (doc 25, ADR-002) |

## Model map

```
Branch 1─* Staff (role: owner|manager|receptionist|coordinator|doctor, active)
   │          ├─1 User (django.contrib.auth; username = e-mail)
   │          ├─* DoctorSchedule (weekday, branch, start/end, break)        ← new
   │          └─* DoctorTimeOff (start/end, kind, reason)                     ← new
   ├─* Lead ──* Conversation ──* Message
   ├─* Patient ──* Appointment (doctor, service, branch, status, rating 1–5)
   │      ├─* Document (metadata)        ├─* Task / Note / Activity
   └─* Appointment                        Campaign (audience JSON, recipient snapshot)
Service (specialty, duration)            Automation ──* AutomationRun
ClinicSettings (singleton JSON: hours, booking, crm, pipeline, notifications, ai, profile, receptionist)
AuditLog (append-only security trail)                                          ← new
```

All primary keys are short prefixed strings (`ld_…`, `pt_…`) so the demo fixture and the API share IDs.

## Integrity rules (enforced by the database)

| Rule | Constraint / FK | Model |
| --- | --- | --- |
| One login e-mail per person (case-insensitive) | `uniq_staff_email_ci` — unique on `LOWER(email)` where email ≠ '' | Staff |
| Patient codes unique | `unique=True` on `code` | Patient |
| Ratings 1–5 or empty | `appointment_rating_1_5` | Appointment |
| Visit length 5–480 min | `appointment_duration_range`, `service_duration_range` | Appointment, Service |
| One schedule row per doctor & weekday | `uniq_doctor_weekday` | DoctorSchedule |
| Valid hours / breaks | `schedule_weekday_0_6`, `schedule_end_after_start`, `schedule_break_valid` | DoctorSchedule |
| Absence ends after it starts | `timeoff_end_after_start` | DoctorTimeOff |
| Can't delete a branch, service or doctor that has records | `on_delete=PROTECT` (Branch→Staff/Lead/Patient/Appointment, Service→Lead/Appointment, Staff→Appointment/Task/Note/Document) | — |
| Patient deletion removes his appointments, documents | `CASCADE` (Appointment, Document); leads/conversations/tasks are kept (`SET_NULL`) | — |
| Staff are never deleted — deactivated (`active=False`) | application rule (`views_admin`) | Staff |

Verified by `crm/test_prompt02.py::DatabaseIntegrityTests` (constraints raise `IntegrityError`, branch delete raises `ProtectedError`).

## Indexes

| Index | Serves |
| --- | --- |
| Lead `(branch, status, stage)`, `(created_at)` | lead lists, pipeline, dashboard |
| Appointment `(doctor, start_at)` | conflict checks, doctor calendars |
| Appointment `(branch, start_at)` | branch calendars |
| Appointment `(patient, start_at)` **new** | patient profile, retention metrics |
| Activity `(-at)` · AutomationRun `(automation, -at)` | timelines |
| DoctorTimeOff `(doctor, start_at)` **new** | availability |
| AuditLog `(at)`, `(action, -at)`, `(actor_email, -at)`, `(object_type, object_id)` **new** | audit queries, login lockout |
| Unique indexes from the constraints above | — |

## Transactions & locking

- Writes that touch several rows run in `transaction.atomic()` (lead/patient bulk ops, booking, campaign send, schedule replace, seeding).
- **Booking:** `check_slot()` → `scheduling.lock_doctor()` takes `SELECT … FOR UPDATE` on the doctor's `Staff` row, then validates and inserts in the same transaction. Two concurrent bookings for one doctor are serialized; the second sees the first and gets `409 conflict`. Test: `ConcurrentBookingTests` (PostgreSQL only — SQLite has no row locks).
- **Campaign send** locks the campaign row (`select_for_update`) so a campaign can't be sent twice.
- A failed booking leaves no partial rows (`DatabaseIntegrityTests.test_failed_booking_leaves_no_partial_rows`).

## Findings

| ID | Finding | Severity | Evidence | Recommended solution | Dependencies | Complexity |
| --- | --- | --- | --- | --- | --- | --- |
| DB-01 | Overlap prevention relies on the row lock, not a DB constraint | Medium | `services/scheduling.py` | Add a generated `end_at` column + PostgreSQL `EXCLUDE USING gist (doctor WITH =, tstzrange(start_at,end_at) WITH &&) WHERE status live` (needs `btree_gist`) | DBA approval of extension | M |
| DB-02 | Business JSON (`audience`, `config`, `trigger`) is schema-less | Low | `Campaign.audience`, `ClinicSettings.config` | Validated on write (`clinic_settings.validate`, `views_automations._validate`); add JSON Schema checks if they grow | — | S |
| DB-03 | `Activity` and `AuditLog` grow without bound | Medium | append-only tables | Partition or archive monthly once > ~10 M rows; retention policy per law | — | M |
| DB-04 | Full-text search uses `search_text LIKE` | Low | `SearchableMixin` | PostgreSQL `pg_trgm` GIN index on `search_text` when data grows | Extension approval | S |
| DB-05 | Single-tenant design | Info | no `Clinic` table | **Final:** one DB per customer deployment (strong isolation, simple backups). Product decision 2026-12-18: dedicated deployments, no SaaS (doc 24, doc 25 ADR-001/002) | Product decision | L |

## Decisions

- **No financial tables** were reintroduced (migration `0007_operations_only` removed them on purpose).
- **Doctor schedules are opt-in per doctor**: until a doctor has a weekly schedule, he is bookable during clinic hours at his own branch (preserves today's behaviour and the demo).
- **Weekday convention** `0 = Sunday … 6 = Saturday` matches the frontend.
