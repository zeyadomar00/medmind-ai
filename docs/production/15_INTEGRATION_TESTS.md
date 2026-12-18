# 15 — Integration Tests

## Automated (run and passing)

`backend/crm/test_prompt03.py`: **41 tests**. Full backend suite: **117 tests, OK, 1 skipped** (the PostgreSQL-only concurrency test from Prompt 02), run on SQLite on 2026-12-18.

```powershell
cd backend
$env:DATABASE_URL=""; .\.venv\Scripts\python manage.py test crm
```

Provider APIs are faked at one seam (`crm.integrations.http.request`) and the model at `crm.ai.provider.structured`. **No test contacts Meta, Twilio or Anthropic**, so passing tests prove MedMind's side of each contract, not the provider's.

| Area | Tests |
| --- | --- |
| **Webhooks** | verification handshake (right and wrong token) · bad and missing signature → 403, nothing stored · unconfigured channel refuses webhooks · unknown contact → branch-scoped conversation, round-robin assignment, AI job, other branch 403 · patient identified by phone format · **duplicate delivery stored once** · statuses only move forward, failure code recorded · Messenger payload · Twilio signature (bad 403, good 200) |
| **API failures and retries** | live send records the provider id · **retryable 503 → back-off → worker retry → sent** · permanent error → failed with code · attempt budget exhausted → failed · staff retry · **duplicate submission (same idempotency key) → one provider call** · 24-h window → `template_required`, template accepted · unconnected channel in production → 409 · simulation labelled `simulated`, no HTTP call · status endpoint never contains secret values |
| **Booking conflicts** | offered slots all pass `validate_slot` (real availability) · approval books the exact slot and then sends · **slot taken before approval → 409 conflict, nothing sent, suggestion stays pending** · double approval refused |
| **Human approval** | nothing is booked or sent before approval · state `ai_pending` with the suggestion id · reject/dismiss · audit entry on approval |
| **AI safety** | medical question, complaint and emergency → handoff (emergency raises priority to urgent, gives 123) · prices never quoted · model offering a slot we didn't compute → rejected, rules reply · unsafe model wording (dose / drug) blocked · model outage → rules fallback |
| **AI permissions** | doctor cannot approve (403) · other-branch receptionist cannot approve (403) · analyst is managers-only · money questions out of scope · answers equal DB counts for all branches and for one branch · model may only pick catalog queries · invented numbers rejected |
| **Automations** | duplicate execution prevented (unique key) · failing action isolated, unknown/`exec` action skipped · `send_message` goes through the outbound queue · unconnected channel fails the step, not the run · transient failure retried by the worker |
| **Worker** | inbound webhook → `run_worker --once` → pending AI suggestion, job done |
| **Web chat** | start, post, read · visitors never see notes or unsent replies · tampered token → 403 |

Also checked on the dev database: migration `0009` applied after a backup (`db.pre-0009.*.sqlite3`); every table count unchanged. `manage.py check` and `makemigrations --check`: clean. Frontend `tsc --noEmit`, strict typecheck and production build: clean.

## Not tested yet (needs credentials or infrastructure)

| Item | Why not | How |
| --- | --- | --- |
| WhatsApp end-to-end | No Meta app or credentials | Sandbox procedure below |
| Messenger / Instagram end-to-end | No page, IG account or App Review | Same as WhatsApp with page tokens; Meta test users |
| Twilio end-to-end | No account | Twilio **test credentials** (magic `From +15005550006`) send nothing and cost nothing; then one real SMS to a staff phone |
| Claude live | SDK not installed (dependency approval), no API key | Install `requirements-ai.txt`, set the key, run the receptionist and analyst smoke questions below, and check `AiRequestLog` |
| Concurrency on PostgreSQL | `DATABASE_URL` not yet saved | Prompt 02 pending item |
| Load / soak (webhook bursts) | Not in scope | Locust/k6 against a staging server |

## Sandbox end-to-end procedure (WhatsApp)

Record the date, who ran it and the results. Do not call the integration "live" before every step passes.

1. Meta app with test number; add your own phone as a test recipient. Configure the env vars from 12 on a staging server with HTTPS (or a tunnel).
2. `GET /api/v1/integrations/` → whatsapp `mode: live`. `POST /api/v1/integrations/whatsapp/check/` → `ok: true`.
3. Configure the webhook. Meta's "Verify and save" must succeed (GET handshake).
4. From your phone, send "عايز أحجز كشف أسنان بكرة" to the test number. Expected:
   - the conversation appears in the inbox within seconds and is assigned;
   - `WebhookEvent` row `processed`;
   - after the worker runs, an AI draft with real free times.
5. In Meta's webhook test tool, resend the same event → no duplicate message.
6. Approve the draft (slot 1) → appointment created; the reply arrives on your phone; the message status goes `sent → delivered → read` (blue ticks) as receipts arrive.
7. Send a medical question ("آخد مضاد حيوي إيه؟") → the draft is the hand-off text and the conversation priority is high.
8. Wait more than 24 h (or use a number without recent messages) and reply with free text → `template_required`. Send the approved `appointment_reminder` template → delivered.
9. Temporarily set a wrong token → sending fails `meta_190` (not retried) and staff see "Not delivered". Restore it and retry → sent.
10. Stop the worker, send a reply while the network to Meta is blocked → `queued`. Start the worker → delivered (retry path).

## Smoke questions (analyst, with real data)

"مين أكتر دكتور عنده غياب؟" · "Which lead sources convert best?" · "How fast do we reply on WhatsApp?" · "كام مريض مرجعش؟" · "What was our revenue?" (must be out of scope). Check that every number in the answer appears in the chart or table and that the source line names the query.
