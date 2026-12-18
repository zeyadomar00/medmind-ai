# 04 — Testing Report

All results below were **actually executed** on 2026-12-17 on Windows 11, Python 3.13.15, Node 26.8.1.

## Current status

| Check | Command | Result |
| --- | --- | --- |
| Django tests (original 24, first run — after the settings/error-handler edits, before any test changes) | `manage.py test crm` | **23 passed, 1 failed** — `test_settings_drive_booking_and_lead_rules` (date-dependent; unrelated to those edits, see below) |
| Django tests (after this milestone) | `manage.py test crm` | **Ran 41 — OK (expected failures=1)**: 40 passed + 1 documented known gap |
| New tests alone | `manage.py test crm.test_production_audit` | Ran 17 — OK (expected failures=1) |
| Missing migrations | `manage.py makemigrations --check --dry-run` | No changes detected |
| Django system check | `manage.py check` | No issues |
| Deploy check (dev config) | `manage.py check --deploy` | 6 warnings (W004, W008, W009, W012, W016, W018) — expected in dev |
| Deploy check (`DEBUG=0`, dev key) | `DJANGO_DEBUG=0 manage.py check` | Refuses to start (`ImproperlyConfigured`) — intended |
| Deploy check (`DEBUG=0`, strong key) | `check --deploy` | 2 warnings (W004 HSTS, W008 SSL redirect) — opt-in per hosting |
| TypeScript | `npm run typecheck` | 0 errors |
| TypeScript strict (unused) | `npm run typecheck:strict` (new) | 0 errors (3 unused imports removed) |
| Production build | `NEXT_DIST_DIR=.next-build npm run build` | Compiled; 17 static pages generated |
| Dependency audit | `npm audit --omit=dev` | 0 vulnerabilities |
| Frontend unit/E2E tests | — | **None exist** |

### The pre-existing failure

`crm/tests.py::TeamAndSettingsTests.test_settings_drive_booking_and_lead_rules` booked "tomorrow at 12:00". On a Thursday, tomorrow is Friday, when the clinic opens at 14:00, so the API correctly answered `outside_hours` instead of the expected `too_soon`. This was a **date-dependent test bug, not an application bug**. Fix: book at 15:00, inside opening hours every day (`crm/tests.py` ≈ line 401). Business logic unchanged.

## Coverage map

| Area | Before | Added in this milestone | Still missing |
| --- | --- | --- | --- |
| Authentication | login required, bad password, me/logout, CSRF | deactivated user (session + login), case-insensitive login, generic error, logout ends session | throttling (not implemented — SEC-05), session expiry |
| Authorization (roles) | managers-only delete, doctor can't edit leads, staff permissions | doctor cannot create patients/appointments/automations/settings/analytics; front desk cannot manage team/services/reset | per-endpoint role matrix test generated from one table |
| Branch isolation | receptionist list scoping | 403 on direct access (lead, patient, appointment, conversation, AI summary); no create in other branch; list/search/bulk leaks; **campaign recipients (expected failure → SEC-03)** | automations runs (SEC-04), notifications, nav counts, tasks by id |
| Patient management | stats, delete keeps lead | create, update, required-field validation | documents upload/delete flow, bulk update |
| Lead management | lifecycle, filters/sort/search | bulk actions ignore foreign ids | duplicates, conversion edge cases |
| Appointments | conflict, completion, range, reschedule, hours/notice rules | past time, out-of-hours | rating validation, cancellation flows, concurrency (needs Postgres) |
| AI workflows | inbox send + AI, dismiss counted | draft never auto-sends; summary shape | receptionist/analyst engines (TS, frontend — no test runner yet) |
| Demo/Django consistency | — | seeded counts == fixture counts (13 entities); reference ids match fixture; lead JSON keys | parity of mirrored engines (automations, campaigns, dashboard) TS vs Python |
| Error handling | — | unexpected exception → JSON 500, logged, no traceback | — |
| Frontend | — | — | **No test runner.** Recommend Vitest for engines (`ai-analyst/engine.ts`, `ai-receptionist/engine.ts`, `analytics/compute.ts`, `lib/clinic-settings.ts`) and Playwright for smoke E2E — both **require dependency approval** |

## Files

- `backend/crm/tests.py` — original 24 tests (one date fix).
- `backend/crm/test_production_audit.py` — **new**, 17 tests in 7 classes: `AuthenticationTests`, `BranchIsolationTests`, `RoleTests`, `PatientAndAppointmentTests`, `AiWorkflowTests`, `DemoDjangoConsistencyTests`, `ErrorHandlingTests`.

## Findings

| ID | Finding | Severity | Evidence | Recommended solution | Dependencies | Complexity |
| --- | --- | --- | --- | --- | --- | --- |
| T-01 | No frontend tests at all | **High** | no test runner in `package.json` | Vitest for pure TS engines first (highest logic density), then Playwright smoke per screen in both languages | Approval for `vitest`, `@playwright/test` | M |
| T-02 | Tests seed the full demo dataset per test class (slow: ~90 s) | Low | `ApiTestCase.setUpTestData` → `seed_demo(FIXTURE)` | Keep for integration; add fast factory-based unit tests for services | — | M |
| T-03 | Date-dependent tests | Medium | fixed case above; others use `timezone.now()` | Freeze time (`unittest.mock` on `timezone.now`, or `time-machine` with approval) | Optional dep | S |
| T-04 | No CI to run any of this automatically | **High** | — | CI job: typecheck, typecheck:strict, build, Django tests, migrations check, npm audit | Git host | S |
| T-05 | Known security gap encoded as `expectedFailure` | Info | `test_campaign_recipients_are_branch_scoped` | When SEC-03 is fixed, the test becomes "unexpected success" → remove the decorator | SEC-03 | S |
