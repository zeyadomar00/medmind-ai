# 07 — Authentication & Authorization

## Current status

Server-side session authentication with CSRF, hashed passwords, brute-force protection, password reset/invite by e-mail, deactivation, and role + branch + object-level authorization enforced in Django. Every rule below has an automated test (`backend/crm/tests.py`, `test_production_audit.py`, `test_prompt02.py`).

## Authentication

| Concern | Implementation | Evidence |
| --- | --- | --- |
| Credentials | E-mail (= Django username) + password | `crm/api/views_auth.py::login_view` |
| Password storage | Django hashers (PBKDF2-SHA256, salted, 1M+ iterations in Django 5.2) | Django default |
| Password policy | similarity, **min 10 chars**, common-password list, not all numeric | `settings.AUTH_PASSWORD_VALIDATORS` |
| Session | Server-side DB session, `HttpOnly` cookie, `SameSite=Lax`, `Secure` when `DEBUG=0`; **idle timeout** 8 h (`DJANGO_SESSION_IDLE_SECONDS`), renewed on activity | `settings.py` |
| Session fixation | `login()` rotates the session key | Django |
| Logout | `logout()` flushes the server session (cookie becomes useless) | `logout_view`; test `test_logout_ends_session` |
| CSRF | Django CSRF middleware; SPA sends `X-CSRFToken`; DRF `SessionAuthentication` enforces it | `tests.AuthTests.test_csrf_enforced_for_session_writes` |
| Brute force — per IP | DRF throttle `login` 20/min, `password_reset` 5/hour (env `MEDMIND_RATE_*`) → `429 throttled` | `LoginThrottle`, `ResetThrottle`; test `test_login_rate_limited_per_ip` |
| Brute force — per account | 5 failures in 15 min (env `MEDMIND_LOGIN_LOCKOUT_*`) → `429 too_many_attempts`, even with the right password; counted from the audit log (works across workers/restarts) | `_locked_out()`; tests `test_lockout_*` |
| No account enumeration | Same `invalid_credentials` for unknown e-mail / wrong password / inactive; reset always answers `{ok:true}` | tests |
| Password change | `POST /auth/password/change/` (current + new); keeps this session, **invalidates all other sessions** | test `test_password_change_keeps_this_session_and_ends_others` |
| Password reset | `POST /auth/password/reset/` e-mails a one-time link (Django token, expires `PASSWORD_RESET_TIMEOUT` = 24 h, dies when the password changes); `POST /auth/password/reset/confirm/` | test `test_password_reset_flow` |
| Invites | `POST /staff/:id/invite/` (owner/manager) e-mails a "set your password" link; new staff start with an unusable password | `views_admin.staff_invite` |
| Deactivation | `active=False` → Django user `is_active=False`: cannot log in, existing sessions rejected, no reset e-mails, not assignable | tests `test_deactivated_staff_*`, `test_no_reset_mail_for_deactivated_staff` |
| Token auth | **Not used** — the only client is the same-origin web app; sessions avoid storing bearer tokens in the browser. Add short-lived tokens only for a future mobile app | design decision |
| UI | Login shows a lockout message; `/reset-password` page (request link / set password) in EN/AR | `src/features/auth/*` |

E-mail transport: console in development; set `DJANGO_EMAIL_BACKEND=django.core.mail.backends.smtp.EmailBackend` + `DJANGO_EMAIL_*` and `MEDMIND_FRONTEND_URL` in production.

## Roles

| Capability | Owner | Manager | Receptionist | Patient coordinator | Doctor |
| --- | :-: | :-: | :-: | :-: | :-: |
| Branches visible | all | all | own | own | own |
| Leads/patients: create, edit, bulk update | ✓ | ✓ | ✓ | ✓ | tags & status only (patients) |
| Delete leads/patients | ✓ | ✓ | — | — | — |
| Book / reschedule appointments | ✓ | ✓ | ✓ | ✓ | — |
| Change appointment status / rating | ✓ | ✓ | ✓ | ✓ | **own appointments only** |
| Campaigns: view, create, edit | ✓ all branches | ✓ all branches | ✓ **own branch only** | ✓ **own branch only** | — |
| Campaigns: send, delete | ✓ | ✓ | — | — | — |
| Automations: view | ✓ | ✓ | ✓ | ✓ | ✓ |
| Automations: create/edit/run | ✓ | ✓ | — | — | — |
| Automation run history | all | all | own-branch subjects | own-branch subjects | own-branch subjects |
| Doctor schedules: view | ✓ | ✓ | own branch | own branch | own branch |
| Doctor schedules: edit | ✓ | ✓ | — | — | — |
| Time off: add/remove | ✓ | ✓ | — | — | **own only** |
| Analytics dataset, AI analyst | ✓ | ✓ | — | — | — |
| Settings, team, branches, services | ✓ | ✓ | — | — | — |
| Grant / edit the owner role | ✓ | — | — | — | — |
| Audit log | ✓ | ✓ | — | — | — |
| Demo reset | ✓ (dev only) | ✓ (dev only) | — | — | — |

Implementation: `crm/api/auth.py` — `require_roles()`, `MANAGERS`, `FRONT_DESK`, `branch_scope()` (lists), `check_branch()` (objects), **`validate_assignee()`** (new).

## Object-level rules & IDOR protection

| Rule | Where |
| --- | --- |
| Every by-id lookup checks the record's branch **before** reading input or returning data (`get_lead`, `get_patient`, `get_conv`, `appointment_detail`, documents, tasks, schedules) | views; test `test_idor_matrix_foreign_ids_never_return_data` (18 endpoints) |
| Lists and search are filtered by `branch_scope()`; `?branchId=` from a non-manager is ignored | test `test_lists_and_search_never_leak_other_branches` |
| Bulk actions only touch ids inside the user's scope (foreign ids are silently ignored) | test `test_bulk_actions_ignore_other_branch_ids` |
| Assignees must be active, non-doctor, and of the record's branch (owners/managers valid anywhere) → `invalid_assignee` | `validate_assignee()`; test `test_assignees_must_be_active_and_in_branch` |
| A booking's doctor must work at that branch (schedule or home branch) → `wrong_branch` | `check_slot()`; test `test_cannot_book_doctor_of_another_branch` |
| Campaign data (recipients = names + phones) limited to front desk and their branch — **SEC-03 fixed** | `views_campaigns`; tests `test_campaign_recipients_are_branch_scoped`, `test_front_desk_campaigns_are_confined_to_own_branch`, `test_doctor_has_no_campaign_access` |
| Automation runs filtered by subject branch — **SEC-04 fixed** | `views_automations.runs`; test |
| Unauthenticated → `401 not_authenticated` on every endpoint | test `test_unauthenticated_requests_are_rejected_everywhere` |

## Business-logic changes (documented as required)

| Change | Reason |
| --- | --- |
| Doctors may change status/rating only on **their own** appointments (was: any in their branch) | Object-level permission; a doctor must not mark another doctor's visit completed |
| Front desk campaigns are forced to their own branch | Prevents targeting/reading other branches' patients (SEC-03) |
| Assignment targets validated | Prevented assigning to deactivated or other-branch staff (SEC-08) |
| Booking a doctor outside his branch is refused | SEC-08; matches the UI, which already filtered doctors by branch |
| Password minimum 10 characters | Healthcare data; applies to new passwords only |
| Session lifetime is now an 8 h idle timeout (was 12 h absolute) | Shared reception PCs |
