# 40 — Final Gap Analysis (first clinic pilot)

_2026-12-18 · audit only: no production code, schema, dependency or config was changed for this report; nothing committed. Out of scope by instruction (not assessed as gaps): billing, payments, receipts, patient history, patient documents, medical uploads._

## 1. Executive summary
The **backend** is strong and well tested: role and branch isolation, booking conflict locks, AI guardrails, signed webhooks, an outbound retry queue, dedupe, and audit logging. All 162 backend tests pass.

The pilot risk is in the **wiring between the UI and the backend**. Several backend capabilities have no screen, or the screen is a static/demo stand-in:
1. **The inbox does not refresh on its own.** New patient messages and AI drafts (made by the background worker) appear only after the user navigates or acts. For a reception desk this is a **P0**.
2. **AI booking approval is not reachable from the UI.** The inbox's "Approve & send" sends the text only and records `actionExecuted: false`. The backend endpoint that books the slot on approval (`/ai-suggestions/:id/approve`) has **no frontend caller**.
3. **Human handoff is partial:**
   - there is no "human owns the conversation / AI paused" state and no hand-back;
   - every inbound message regenerates an AI draft and flips the state to `ai_pending`, even while a staff member owns the conversation;
   - a manual staff reply does not close the pending AI suggestion, so it stays approvable;
   - there is no audit trail for assignment, resolve or priority changes.
4. **Admin screens missing for backend features (P1):**
   - doctor weekly schedules and time-off;
   - the real integration status / test-connection (the Settings screen is hard-coded "Not connected");
   - the staff invite button.
5. **Consent gap:** automation messages (e.g. "reactivation") ignore the marketing opt-out that campaigns respect.

**Verdict:** a pilot is feasible after the **P0 items (§9)**. Each is a contained frontend or backend change; no architecture change is needed.

## 2. Feature status matrix
| # | Module / feature | Status | Evidence |
| --- | --- | --- | --- |
| 1.1 | Patients CRUD, search, tags, bulk, branch scoping | IMPLEMENTED | `api/views_patients.py`; `features/patients/*`; tests in `tests.py` |
| 1.2 | Appointments: book, status flow, reschedule, rating, conflict lock | IMPLEMENTED | `check_slot` → `scheduling.lock_doctor` (`views_patients.py:262`); PostgreSQL row-lock test `test_prompt02.py:323` |
| 1.3 | Booking dialog uses doctor schedule/time-off | PARTIALLY_IMPLEMENTED | UI builds fixed slots from clinic hours minus booked appointments (`booking-dialog.tsx:188-200`). It never calls `/doctors/:id/availability`. Where a doctor has a weekly schedule or time-off, the backend rejects off-schedule times, so the UI can offer slots that then fail. Without a schedule, bookings follow clinic hours only (`scheduling.py:82-90`) |
| 1.4 | Clinic profile, hours, services, branches | IMPLEMENTED | `/branches`, `/services`, settings view |
| 2.1 | Unified inbox list, views (mine/unassigned/AI/waiting/resolved), counts, search | IMPLEMENTED | `views_inbox.py:32-71` |
| 2.2 | Inbox live updates | **MISSING** | `providers.tsx:47` `refetchOnWindowFocus: false`; no `refetchInterval` in `features/inbox/api.ts` |
| 2.3 | Assignment (manual + round-robin on inbound) | IMPLEMENTED | `assign` (`views_inbox.py:124`), `inbound.py:117-120`; tests `test_prompt02`, `tests.py` |
| 2.4 | Agent takeover | PARTIALLY_IMPLEMENTED | Assign/reply exists; no explicit "take over" action, no "AI paused" flag on `Conversation` (`models.py`) |
| 2.5 | AI stops while a human owns the conversation | **MISSING** | `inbound.py:121-122` queues `ai_suggest` on every inbound regardless of `assigned_to`; `receptionist.suggest` sets `state="ai_pending"` (`receptionist.py:286-288`) |
| 2.6 | Human → AI hand-back | **MISSING** | No endpoint or state; `CONV_STATES` = ai_pending / waiting_patient / waiting_staff / resolved |
| 2.7 | Queue management (unassigned queue, priority sort) | PARTIALLY_IMPLEMENTED | Unassigned view exists, but inbound auto-assigns round-robin so the queue only holds contacts without a branch. The list is sorted by time only (`views_inbox.py:62`), not by priority |
| 2.8 | Internal notes | IMPLEMENTED | `kind="note"` (`views_inbox.py:111`); tests `tests.py` |
| 2.9 | Conversation priority (manual + auto-escalation, never lowered) | IMPLEMENTED | `inbound.py:113-116`, `receptionist.py:262-265`, PATCH priority |
| 2.10 | Audit logging of handoff actions | **MISSING** | No `audit()`/`activity()` in `views_inbox.py` for assign, resolve, priority, dismiss |
| 2.11 | Race prevention AI vs human | PARTIALLY_IMPLEMENTED | Good: suggestion approval locks the row (`receptionist.py:380`); idempotent outbound (`messaging.py:75`); inbound dedupe. Gaps: (a) manual reply clears `ai_draft` but leaves the `AiSuggestion` **pending** (`messaging.py:97` vs `receptionist.py:283`), so a stale suggestion can still be approved; (b) `queue_reply` does a full `c.save()` on an unlocked row (`messaging.py:102`), so a concurrent inbound's `unread`/`state`/`priority` can be overwritten (lost update) |
| 3.1 | AI receptionist rules (EN + Egyptian Arabic), real availability, guardrails, emergency/complaint escalation, per-message language | IMPLEMENTED | `ai/receptionist.py`, `ai/guardrails.py`; `test_prompt03`, `test_release` |
| 3.2 | AI booking on staff approval | PARTIALLY_IMPLEMENTED | Backend `approve()` books with re-validation (`receptionist.py:366-430`, tests). **No UI caller**: `src/` has no reference to `ai-suggestions`; composer marks `actionExecuted: False` (`views_inbox.py:104-106`) |
| 3.3 | AI Receptionist settings page | IMPLEMENTED (config) / demo simulator | Saves `receptionist` config to clinic settings; the chat preview runs a client-side engine (`features/ai-receptionist/engine.ts`), not the backend |
| 4.1 | Leads: create, pipeline stages, lost reasons, bulk, convert, follow-ups | IMPLEMENTED | `views_leads.py`; `features/leads`, `features/pipeline`; "Follow-ups due" fixed today |
| 5.1 | Branches + branch isolation | IMPLEMENTED | `branch_scope`, `check_branch`, `conv_branch_q`; isolation tests |
| 5.2 | Staff management | PARTIALLY_IMPLEMENTED | Create/edit in Team UI; new logins get an unusable password (`views_admin.py:97-99`) and **no invite button** (backend `/staff/:id/invite` has no UI caller). Workaround: "Forgot password" works for them (`views_auth.py:152`) once SMTP exists |
| 5.3 | Doctor weekly schedule, time-off | PARTIALLY_IMPLEMENTED | Backend + tests (`views_schedules.py`); **no UI** (no caller of `/doctors/:id/schedule`, `/time-off`) |
| 6.1 | Tasks (CRUD, bulk, categories, due, assignment) | IMPLEMENTED | `features/tasks`, tests |
| 6.2 | Automations: 5 triggers, conditions, 3 actions, run history, retry, dedupe | IMPLEMENTED | `services/automations.py`; UI/backend trigger lists match (`types/index.ts:431`, `views_automations.py:16`) |
| 6.3 | Automation messages respect marketing opt-out | **BROKEN** (consent) | `_send_message` (`automations.py:244-284`) does not check `marketing_opt_out`; "reactivation"/"follow_up" templates are marketing-type |
| 6.4 | Campaigns with consent filter | IMPLEMENTED | `resolve_audience` excludes opted-out; `MarketingOptOutTests` |
| 7.1 | Website live chat | IMPLEMENTED | widget + CORS; e2e browser test 2026-12-18 |
| 7.2 | WhatsApp / Messenger / Instagram / Twilio SMS / E-mail adapters | NEEDS_VERIFICATION | Implemented with signed-webhook and mocked tests; never sandbox/live tested (doc 37) |
| 7.3 | Integration status in the UI | **BROKEN** (misleading) | `settings-view.tsx:703-733` hard-codes "Not connected / Simulated" and never calls `/integrations` or `/integrations/:channel/check`. Docs 35 §3 step 7 and ADMIN_GUIDE describe a status + test button that the UI doesn't have |
| 7.4 | WhatsApp 24-hour window / templates | IMPLEMENTED (backend) / NEEDS_VERIFICATION | `requires_template`, `send_template`; no template picker seen in the composer UI |
| 8.1 | Analytics dashboards | IMPLEMENTED | `views_analytics.py`, `features/analytics` |
| 8.2 | AI Business Analyst (DB-backed, catalogue queries, references, AR/EN, manager-only) | IMPLEMENTED | `ai/analyst.py`; tests `test_prompt03`, `test_release` |
| 9.1 | Auth, CSRF, lockout, session timeout, audit of sensitive reads | IMPLEMENTED | doc 36 |
| 9.2 | Two-factor sign-in | MISSING | doc 29 L6 |
| 9.3 | Production stack, backups, restore guard | IMPLEMENTED (local) / NEEDS_VERIFICATION (real host, CI on GitHub) | docs 18, 38 |

## 3. Missing features
| Feature | Evidence | Missing functionality | Required tests | Priority |
| --- | --- | --- | --- | --- |
| Inbox live updates | `providers.tsx:47`, `features/inbox/api.ts` | Poll list + counts + open thread (e.g. every 10–15 s while the tab is visible), or SSE later | UI test: new inbound appears without navigation; backend unaffected | **P0** |
| AI paused while human owns | `inbound.py:121`, `receptionist.py:286` | `Conversation.ai_paused` (or a state), set on takeover/manual reply; skip `ai_suggest` while set; never flip state under an owner | Inbound to an owned conversation creates no suggestion and keeps the state | **P0** |
| Hand-back to AI | `CONV_STATES` | Endpoint + button "Return to AI"; clears the pause | Hand-back re-enables suggestions | P1 |
| Handoff audit trail | `views_inbox.py` | `audit()` on assign, resolve/reopen, priority, takeover/hand-back, draft dismiss | Each action writes one AuditLog row with actor | P1 |
| Doctor schedule + time-off UI | no caller of `/doctors/:id/schedule` | Team → doctor → weekly hours per branch + time-off list | Manager edits schedule; receptionist 403; booking dialog reflects it | P1 (without it, every doctor is bookable during all clinic hours and leave can't be recorded; multi-branch doctors need it) |
| Staff invite button | no caller of `/staff/:id/invite` | "Send invite / resend" in Team | Invite e-mail sent; non-manager 403 (exists in backend tests) | P1 |
| Two-factor sign-in | — | TOTP for owners/managers | Login requires code when enabled | P2 |

## 4. Partially implemented
| Feature | Gap | Priority |
| --- | --- | --- |
| AI booking approval (3.2) | Show the suggestion's offered slots in the thread; "Approve" calls `/ai-suggestions/:id/approve` with `slotIndex`; "Reject" calls reject | **P0** |
| Booking dialog availability (1.3) | Use `/doctors/:id/availability` for slots | P1 |
| Queue management (2.7) | Optional "no auto-assign" setting; sort by priority then time | P2 |
| Agent takeover (2.4) | Explicit "Take over" action (assign to me + pause AI) | P0 (with 2.5) |
| Staff onboarding (5.2) | Invite button (above) | P1 |
| WhatsApp templates in composer (7.4) | Template picker when outside the 24 h window (backend returns `template_required`) | P1 (before live WhatsApp) |

## 5. Broken
| Feature | Evidence | Fix | Required tests | Priority |
| --- | --- | --- | --- | --- |
| Stale AI suggestion after a manual reply (2.11a) | `messaging.queue_reply` clears `ai_draft` only | Mark pending suggestions `superseded` in the same transaction | Manual reply → approve old suggestion returns 409 | **P0** |
| Lost update on conversation (2.11b) | `messaging.py:102` full `save()` on an unlocked instance | `select_for_update` + `save(update_fields=…)` | Concurrent inbound + reply keeps `unread`/priority (PostgreSQL test) | P1 |
| Automations ignore marketing opt-out (6.3) | `automations.py:244` | Skip `send_message` for opted-out patients on marketing templates (step `skipped: opted_out`) | Opted-out patient: reactivation skipped, reminder still sent | **P0** (consent) |
| Integration status screen is static (7.3) | `settings-view.tsx:703` | Read `/integrations`, show the real mode, add "Test connection" | UI shows `live` when configured; check endpoint called | P1; also correct docs 35 §3.7 and ADMIN_GUIDE meanwhile |

## 6. Security risks
| Risk | Evidence | Priority |
| --- | --- | --- |
| No audit of conversation reassignment/resolve | `views_inbox.py` | P1 |
| Any role in the branch (including doctors) can reassign or resolve any conversation | `assign`/`resolve` have no `require_roles` | P2 (product decision) |
| No 2FA | — | P2 |
| CSP without `script-src` | Caddyfile | P2 |
| Channel credentials only in the env file (no rotation UI) | by design | P2 |

## 7. Integration gaps
- No channel is sandbox- or live-tested (doc 37). WhatsApp needs a template picker in the UI before going live (outside the 24 h window replies are refused with `template_required`).
- The UI cannot show the real integration status (§5).
- The inbox does not poll, so inbound webhook traffic is invisible until a refresh (§3).

## 8. Test results (run for this audit)
| Suite | Result |
| --- | --- |
| Backend `manage.py test crm` (SQLite) | **162 tests, OK** (1 skipped: PostgreSQL-only row-lock test; it passed on PostgreSQL earlier today, doc 38) |
| Frontend Vitest | **3 files, 11 tests passed** |
| Coverage of handoff behaviours | Tested: assign permissions, resolve, priority, notes, dismiss, approval and its race (row lock), round-robin. **Not tested**: AI pause/hand-back (missing), stale suggestion after a manual reply, lost update, inbox polling, any UI flow for AI approval |

## 9. Priorities
**P0 (before the first pilot):**
1. Inbox polling.
2. AI pause on takeover / manual reply (+ explicit Take over).
3. Supersede pending suggestions on a manual reply.
4. Wire AI suggestion approve/reject with slot choice into the thread.
5. Automations respect marketing opt-out.

**P1 (during the pilot):**
- doctor schedule + time-off UI (P0 instead if the pilot clinic has doctors working across branches);
- hand-back to AI;
- handoff audit trail;
- staff invite button;
- real integration status screen (and fix docs 35/ADMIN_GUIDE);
- booking dialog uses backend availability;
- conversation row locking;
- WhatsApp template picker.

**P2:**
- priority-sorted queue and optional no-auto-assign;
- role limits on reassign/resolve;
- 2FA;
- CSP `script-src`.

## 10. Recommended roadmap
| Step | Scope | Size |
| --- | --- | --- |
| 1 | Backend handoff: `ai_paused` field (additive migration), skip AI when paused, supersede on manual reply, audit on inbox actions, locked save, opt-out in automations + tests | ~1–2 days |
| 2 | Inbox UI: polling, Take over / Return to AI, suggestion card with slots → approve/reject | ~2 days |
| 3 | Team UI: doctor schedule and time-off editor, invite button; booking dialog on `/availability` | ~2 days |
| 4 | Settings → Integrations: real status + test connection; correct docs | ~0.5 day |
| 5 | Re-run full QA (PostgreSQL + SQLite + UI), then pilot | ~0.5 day |
| 6 (P1/P2) | Template picker, queue options, 2FA, CSP | later |
