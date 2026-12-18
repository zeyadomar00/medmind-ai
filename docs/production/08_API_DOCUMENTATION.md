# 08 — API Documentation

Base URL: **`/api/v1/`** (versioned). `/api/` is an alias of v1 kept for the current web app. A breaking change ships as `/api/v2/` while v1 keeps working.
Transport: JSON over HTTPS, same origin as the web app (Next.js proxies `/api/*` to Django). No CORS.

## Conventions

| Topic | Rule |
| --- | --- |
| Auth | Session cookie from `POST /auth/login/`. Unsafe methods need header `X-CSRFToken` = `csrftoken` cookie (get it from `GET /auth/csrf/`). |
| Casing | camelCase keys; bilingual text as `{ "en": "…", "ar": "…" }` |
| IDs | prefixed strings (`ld_…`, `pt_…`, `ap_…`) |
| Dates | ISO-8601 UTC (`2026-12-17T13:00:00.000Z`); clinic logic uses Africa/Cairo |
| Pagination | `?page=1&pageSize=25` → `{ "count", "page", "pageSize", "results": [...] }` |
| Sorting | `?sort={"field":"createdAt","dir":"desc"}` (allow-listed fields) |
| Branch filter | owners/managers: `?branchId=br_…` or `all`; others are always pinned to their own branch |
| Rate limits | per user 1200/min, per IP (anonymous) 120/min, login 20/min/IP, password reset 5/hour/IP → `429` with `retryAfter` (seconds) |

### Errors — one shape everywhere

```json
{ "code": "conflict", "detail": "The doctor already has an appointment at that time." }
```

| HTTP | `code` | Meaning |
| --- | --- | --- |
| 400 | `invalid` (detail = `{field: message}`), `invalid_json`, `weak_password`, `invalid_assignee`, `invalid_file_type`, `file_too_large`, `outside_hours`, `too_soon`, `doctor_unavailable`, `wrong_branch`, `past`, `invalid_token`, `invalid_credentials` | Validation / business rule |
| 401 | `not_authenticated` | Not signed in (SPA redirects to `/login`) |
| 403 | `forbidden` | Role or branch not allowed |
| 404 | `not_found` | Unknown id |
| 405 | `method_not_allowed` | |
| 409 | `conflict`, `already_sent` | State conflict |
| 429 | `throttled` (+ `retryAfter`), `too_many_attempts` | Rate limit / account lockout |
| 500 | `server_error` | Unexpected; logged server-side, no stack trace returned (`DEBUG=0`) |

## Endpoints

Every deployment serves exactly one customer, so no path or header carries a tenant or customer id (doc 25, ADR-002).

### Operations (public, no data)
| Method | Path | Access | Response |
| --- | --- | --- | --- |
| GET | `/health/` | public | `{ok, release}` (liveness) |
| GET | `/health/ready/` | public | `{ok, checks: {name: bool}}`; 503 when not ready |
| GET | `/app/config/` | public | `{demo: bool}`. `false` in every customer deployment; the UI shows demo shortcuts only when `true` (F1) |
| GET | `/system/status/` | owner, manager | full status incl. `customer` slug, `release`, backups (`state`, `lastVerify`) |
| POST | `/client-errors/` | public, rate-limited | browser error report → 202 |

### Website live chat (public, rate-limited)
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/webchat/widget.js` | Embeddable script (no cookies, `textContent` only). Embed: `<script src="https://APP_DOMAIN/api/v1/webchat/widget.js" data-lang="ar" async></script>` |
| POST | `/webchat/start/` | `{name?, text}` → visitor token. Body may be sent as `text/plain` JSON (no CORS preflight) |
| GET/POST | `/webchat/messages/` | Visitor polls / sends with its token |

CORS: only origins listed in `MEDMIND_WEBCHAT_ORIGINS` get `Access-Control-Allow-Origin` (never credentials); OPTIONS → 204. Non-object JSON → 400.

### Auth
| Method | Path | Access | Body / query → response |
| --- | --- | --- | --- |
| GET | `/auth/csrf/` | public | sets `csrftoken` |
| POST | `/auth/login/` | public, throttled, **CSRF token required** | `{email, password}` → `{staff, seesAllBranches}` |
| POST | `/auth/logout/` | any | → `{ok}` |
| GET | `/auth/me/` | signed in | → `{staff, seesAllBranches}` |
| POST | `/auth/password/change/` | signed in | `{currentPassword, newPassword}` |
| POST | `/auth/password/reset/` | public, throttled, CSRF token required | `{email}` → always `{ok:true}` |
| POST | `/auth/password/reset/confirm/` | public, throttled, CSRF token required | `{uid, token, newPassword}` |

### Reference, dashboard, search
`GET /reference/` (branches, staff, services, current user) · `GET /dashboard/?period=7d|30d|90d|6m&branchId=` · `GET /search/?q=` · `GET /notifications/` · `GET /nav-counts/?branch=`

### Leads
`GET /leads/` (filters: `search, stage, status, source, assignedTo, serviceId, branchId`, sort, paging) · `POST /leads/` · `GET|PATCH /leads/:id/` · `GET /leads/:id/detail/` · `POST /leads/:id/stage/` `{stage, lostReason?}` · `POST /leads/bulk-stage/` `{ids, stage}` · `POST /leads/bulk-assign/` `{ids, staffId}` · `POST /leads/bulk-delete/` (managers)

### Patients & documents
`GET /patients/` (filters, sort, paging) · `POST /patients/` `{name, phone, gender, birthDate, source, branchId, …}` · `GET|PATCH /patients/:id/` (`marketingOptOut: bool`, front desk and managers) · `GET /patients/:id/detail/` (**audited read**) · `GET /patients/tags/` · `POST /patients/bulk-update/` · `POST /patients/bulk-delete/` (managers) · `POST /patients/:id/documents/` `{name, kind, sizeKb}` (types: pdf, jpg, jpeg, png, webp, heic, dcm; max `MEDMIND_DOCUMENT_MAX_KB`, default 20 MB) · `DELETE /documents/:id/`

### Appointments
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/appointments/?from=&to=` (≤ 62 days) `&doctorIds=&serviceIds=&statuses=&search=` | |
| POST | `/appointments/` | `{patientId, doctorId, serviceId, branchId, startAt, durationMin?, status?, notes?}` — validated by the scheduling engine, row-locked per doctor |
| PATCH | `/appointments/:id/` | reschedule (`startAt, doctorId, serviceId, durationMin, branchId, notes`), `status` (incl. `cancelled`), `rating` 1–5 on completed visits |

Booking rule codes: `past`, `outside_hours`, `too_soon`, `doctor_unavailable`, `wrong_branch`, `conflict` (409).

### Doctor scheduling (new)
| Method | Path | Access | Body / response |
| --- | --- | --- | --- |
| GET | `/doctors/:id/schedule/` | doctor's branch | `{doctorId, usesClinicHours, days:[{id, weekday 0–6 (Sun=0), branchId, start "HH:MM", end, breakStart?, breakEnd?}]}` |
| PUT | `/doctors/:id/schedule/` | owners/managers | `{days:[…]}` replaces the week; `[]` = back to clinic hours |
| GET | `/doctors/:id/time-off/?from=` | doctor's branch | list `{id, startAt, endAt, kind, reason}` |
| POST | `/doctors/:id/time-off/` | managers or the doctor | `{startAt, endAt, kind: vacation|sick|training|other, reason?}` → also `affectedAppointments` (existing bookings are **not** moved automatically) |
| DELETE | `/time-off/:id/` | managers or the doctor | |
| GET | `/doctors/:id/availability/?date=YYYY-MM-DD&durationMin=30&branchId=` | doctor's branch | `{slots:[ISO…]}` — every start that would pass booking validation |

### Inbox
`GET /conversations/?view=&channel=&search=` · `GET /conversations/counts/` · `GET|PATCH /conversations/:id/` · `POST /conversations/:id/messages/` `{body, kind: message|note, aiAssisted?}` · `POST …/read/` · `POST …/assign/` `{staffId}` · `POST …/resolve/` · `POST …/ai/draft/` `{mode: generate|improve|shorten|translate, text?, lang?}` (draft only — never sent) · `POST …/ai/summary/` · `POST …/ai/dismiss/` · `GET /reply-templates/` (quick replies with **this deployment's** clinic name, branches and opening hours filled in; `{first}` is left for the composer, F2)

### Tasks & notes
`GET|POST /tasks/` · `GET /tasks/query/` · `GET /tasks/counts/` · `POST /tasks/bulk/` · `PATCH /tasks/:id/` · `GET|POST /notes/`

### Automations & campaigns
`GET|POST /automations/` · `POST /automations/preview/` · `GET /automations/runs/` (branch-filtered) · `POST /automations/:id/run/` (managers) · `GET|PATCH|DELETE /automations/:id/`
`GET|POST /campaigns/` (front desk; own branch for non-managers) · `POST /campaigns/audience-preview/` · `POST /campaigns/:id/send/` (managers; simulated) · `GET /campaigns/:id/recipients/` (branch-filtered) · `GET|PATCH|DELETE /campaigns/:id/`

### Analytics, settings, team, audit
`GET /analytics/dataset/?branchId=` (managers) · `GET|PATCH /settings/` (read: all; write: managers; sections `profile, hours, booking{slotMinutes, minNoticeHours, bufferMinutes}, crm, pipeline, notifications, ai, receptionist, marketingSpend`) · `GET|POST /staff/` · `GET|PATCH /staff/:id/` · `POST /staff/:id/invite/` · `GET|POST /branches/` · `PATCH /branches/:id/` · `GET|POST /services/` · `PATCH /services/:id/` · `GET /audit-log/?action=&actorEmail=&objectType=&objectId=` (managers, paged) · `POST /demo/reset/` (managers, **only when `MEDMIND_ALLOW_DEMO_DATA=1`**)

## Known API limits (next milestone)

- The UI requests `pageSize=100000` for the pipeline and CSV export, so page size is not capped yet. Add a capped size plus a server-side export endpoint, then cap at 500.
- No machine-readable OpenAPI file (would need `drf-spectacular` — dependency approval). This document is the reference meanwhile.
