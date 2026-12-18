# 14 — Automation Engine

`crm/services/automations.py` · worker `manage.py run_worker` · API `/api/v1/automations/…`

## Model

```
Automation { trigger: {type, params}, conditions: [{field, op: is|is_not, value}], actions: [{type, …}] }
AutomationRun { status: success|partial|failed|skipped, steps: [{type, status, detail, retryable?}],
                dedupe_key (unique), attempts, next_retry_at, source: event|schedule|manual }
```

| Triggers | When they run |
| --- | --- |
| `lead_created`, `appointment_completed` | Right after the change (`fire_event`). Wrapped in its own savepoint, so an automation can never fail the user's action |
| `lead_no_booking {hours}`, `appointment_upcoming {hours}`, `patient_inactive {days}` | Worker sweep every 15 min (`--sweep-every`), or "Run now" (managers, max 50 subjects) |

| Conditions | Fields: `source`, `branchId`, `serviceId`, `priority`, `patientStatus`, `tag`. Values are compared, never evaluated |
| --- | --- |

| Action | Effect | Idempotency |
| --- | --- | --- |
| `assign_staff` | Lead/patient owner (`round_robin` = least-loaded front desk of the branch) | Same value on re-run |
| `create_task` | Task for the owner or a given staff member | Skipped if an open task of that category already exists |
| `send_message` | **Real** message through the outbound queue: an approved WhatsApp template (business-initiated), or SMS/e-mail text | Outbound key `auto:<automation>:<subject>:<template>`, one send ever |
| `add_tag` | Adds a tag | Skipped if already tagged |
| `move_stage` | Moves an open lead | Same stage on re-run |
| `add_to_campaign` | Adds the patient to a draft campaign | Set semantics |

**No arbitrary code:**

- Actions are a fixed whitelist (`ACTION_TYPES`). Unknown types are recorded as `skipped: unknown_action` and nothing runs (test: an `exec` action is skipped).
- Definitions are validated on save (`views_automations._validate`).
- Templates are plain text with `{name}`/`{when}`, filled by `str.format` with our own values only.

## Execution guarantees

| Guarantee | Mechanism |
| --- | --- |
| Duplicate execution prevention | `dedupe_key = "<automation>:<subject>"` has a unique DB constraint. The run row is inserted **first**, so a second worker, a second event or "Run now" racing a sweep gets an `IntegrityError` and skips (test: second `execute` returns `None`, one row) |
| Failure isolation | Each action runs in its own savepoint and `try/except`. A failing action is recorded `failed` with an error class or code; the following actions still run. The run is `partial` |
| Retry policy | An action that raises `Transient` (provider temporarily unavailable) is marked `retryable`. The worker re-runs **only those steps** after 5, then 10 min (3 attempts in total), keeping finished steps unchanged. Messages have their own delivery retries (see 11) |
| Channel not connected | `send_message` → `failed: channel_not_connected` in production; `simulated` in development. The run is not retried (permanent) |
| History | Every run keeps its steps, status, attempts and source. `GET /automations/runs/` is branch-filtered (SEC-04) |
| Observability | Logger `crm.automations` logs failures (and each run at debug level); the run table is the execution log |

## Operations

```powershell
# development: one pass
.\.venv\Scripts\python manage.py run_worker --once
# production: keep running (Windows service via NSSM, or systemd on Linux), restart on failure
.\.venv\Scripts\python manage.py run_worker --interval 5 --sweep-every 900
```

More than one worker can run safely: outbound rows and jobs are claimed with conditional updates, and runs are de-duplicated by the unique key. `run_automations` (the earlier cron command) still works; it is the sweep without the queue.

## Behaviour changes (documented as required)

| Change | Reason |
| --- | --- |
| `send_message` actually sends (was always "simulated") | Prompt 03: real integrations. In development it is still simulated and labelled as such |
| "Run now" reports `executed` = runs actually created (duplicates skipped) | Duplicate execution prevention |
| An automation error can no longer fail lead creation or a visit completion | Failure isolation |
