# 17 — Operations Guide

How to run MedMind AI day to day: monitoring, alerts, logs, routine tasks and incidents.
Everything here is **per customer deployment** (doc 24): run it on that customer's host, and its alerts go to that deployment's list.
Commands assume the deploy folder on the host and `C="docker compose -f docker-compose.prod.yml --env-file deploy/env/production.env"`.

## 1. Health checks

| Endpoint / check | Who | What it tells you |
| --- | --- | --- |
| `GET /api/v1/health/` | anyone (uptime monitor, Docker) | the process answers. No database access, no details |
| `GET /api/v1/health/ready/` | anyone | database, migrations and cache, each `true`/`false`. **503** when not ready |
| `GET /api/v1/app/config/` | anyone | `{"demo": false}` in every customer deployment (the UI hides all demo shortcuts). Nothing else |
| `GET /api/v1/system/status/` | owners and managers (signed in) | everything below, with numbers, the **customer slug** and the release |
| Docker health checks | Docker | backend (`/health/`), frontend (`/login`), worker (heartbeat less than 3 min old), db (`pg_isready`) |
| `$C run --rm backend preflight` | operator | production configuration (blocks unsafe settings) plus service readiness |

`/system/status/` covers:

- **database:** reachable, with latency;
- **migrations:** none pending;
- **cache:** shared cache works;
- **worker:** heartbeat age;
- **backups:**
  - newest dump younger than `MEDMIND_BACKUP_MAX_AGE_HOURS` (26 h);
  - `state: foreign` if it is labelled for another customer;
  - `lastVerify`: the last restore test (date and result);
- **queues:**
  - outbound backlog more than 15 min overdue;
  - failed sends, failed jobs, failed automation runs, failed webhooks and AI errors in the last 24 h;
- **integrations:** live channels whose last health check failed.

## 2. Alerts

| Alert | Source | Delivered to |
| --- | --- | --- |
| _All alert e-mails_ | subject starts with `[MedMind <customer-slug>]`, so QNT can tell customers apart in one inbox | |
| Server error (any 500 in the API) | Django `AdminEmailHandler` on `django.request` and `crm.api` | `MEDMIND_ADMINS` by e-mail (traceback only; no request body) |
| A health check turns bad, and again when it recovers | the worker runs `ops.alert_if_needed()` every 5 min; one e-mail per change, not one per check | `MEDMIND_ADMINS` |
| Site down from outside | **external uptime monitor** (recommended: a free plan of UptimeRobot / Better Stack) on `https://<domain>/api/v1/health/ready/` every 1–5 min | SMS / app of the on-call person |
| Disk usage | host monitoring (provider dashboard alert at 80 %) | e-mail |

E-mail alerts need working SMTP (`DJANGO_EMAIL_*`), because `preflight` only warns when it's missing. **An external uptime monitor is required**, since the server can't e-mail you if it is down. Configuring one is a pilot launch task (doc 20).

## 3. Logs

| What | Where | Format |
| --- | --- | --- |
| API, worker, alerts | `$C logs backend worker` | JSON lines (`DJANGO_LOG_FORMAT=json`): `ts`, `level`, `logger`, `msg`, `request_id`, `path`, `status`, `ms` |
| Slow or failing requests | logger `crm.perf` | `slow request GET /api/... 1830ms` (threshold `MEDMIND_SLOW_REQUEST_MS`) |
| Browser errors | logger `crm.client` | page path (no query), truncated message with phone numbers and e-mails masked |
| Integrations, AI, automations | `crm.integrations`, `crm.ai`, `crm.automations`, `crm.worker` | ids, codes, last 3 digits of contacts |
| HTTP access | gunicorn access log; Caddy JSON log (`$C logs proxy`) | method, path, status, time |
| Database | `$C logs db` | PostgreSQL |
| Who did what | **audit log**: `/api/v1/audit-log/` (owners and managers) | actions, actor, object, IP |

Every response carries `X-Request-ID`, so a user's complaint can be matched to the log line.
Logs rotate at 5 × 20 MB per container. For longer retention, ship them to a log service; that is optional and needs approval.

**Never in logs:** passwords, tokens, message text, full phone numbers, request bodies. Code review rule: new log lines use ids and codes only.

## 4. Performance and database monitoring

- **Request timing:** `crm.perf` warnings, plus the `ms` field on every access-log line.
- **Database:**
  - `/system/status/` latency;
  - `$C exec db psql -U medmind -c "select count(*), state from pg_stat_activity group by state"` (connections);
  - `select pg_size_pretty(pg_database_size('medmind'))` (size).
  - Enable `pg_stat_statements` if slow queries appear.
- **Worker:** heartbeat and backlog in `/system/status/`.
- **Capacity guide:** one 2 vCPU / 4 GB server handles a multi-branch clinic (tens of concurrent staff). Raise `GUNICORN_WORKERS` (2 × CPU + 1) before resizing.

## 5. Routine tasks

| When | Task |
| --- | --- |
| Daily (automatic) | Backup at 02:00 Cairo (`backup` service). Check the morning alert e-mails |
| Weekly | Look at `/system/status/` (failed sends, failed automations, AI errors); review the WhatsApp quality rating |
| Monthly | **Restore test** (`verify-restore.sh`; record the result in doc 18 §6); OS updates (`apt upgrade`, reboot in the maintenance window); review staff accounts (deactivate leavers) |
| Quarterly | Rotate the Django secret key and the DB password (doc 19 §Rotation); review operator access; renew the WhatsApp system-user token if it is set to expire |
| Each release | CI green → tag → `release.yml` builds the images once → per customer, in waves: approved Deploy workflow (customer slug + tag) → smoke checklist (§6) → `./deploy/scripts/register-entry.sh` line into QNT's deployment register |
| After each monthly restore test | `register-entry.sh` again: the register shows the last restore test per customer |

## 6. Smoke checklist after a deploy or restore

1. `https://<domain>/api/v1/health/ready/` returns `ok: true`.
2. Sign in as a manager; `/system/status/` is all green.
3. Open Dashboard, Inbox, Appointments and Patients in Arabic and English.
4. Create a test appointment in a test patient record, then cancel it.
5. If WhatsApp is live: send a message from the test phone, see it in the Inbox, approve a reply, and see it delivered.
6. `$C logs --since 10m backend worker | grep -i error` shows nothing unexpected.

## 7. Incidents

Follow `docs/legal/INCIDENT_RESPONSE.md` (severity levels, roles, breach steps).

| Symptom | First steps |
| --- | --- |
| Site down | `$C ps`; `$C logs --tail 100 proxy backend`; `ready` 503 → check `db`; disk full → `df -h`, prune old images (`docker image prune`) |
| Worker unhealthy / messages stuck in "queued" | `$C logs worker`; `$C restart worker`. Messages retry automatically (doc 11) |
| WhatsApp messages not arriving | Meta app → Webhooks status; `$C logs backend | grep webhook`; signature rejections mean a wrong `META_APP_SECRET` |
| Many failed sends with `meta_190` | token expired: create a new system-user token, update the env, `$C up -d backend worker` |
| Login lockouts | wait `MEDMIND_LOGIN_LOCKOUT_MINUTES`, or have the owner reset the password |
| Bad release | `./deploy/scripts/rollback.sh` |
| Data damaged | stop writes, take a backup, then follow doc 18 "Full restore" |
