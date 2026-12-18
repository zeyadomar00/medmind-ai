# 13 — AI Architecture

> **Deployment model (2026-12-18):** MedMind AI is sold as a **dedicated deployment per customer** (clinic or clinic group), not SaaS. See docs 24–27. The AI provider is chosen **per deployment** (`MEDMIND_AI_PROVIDER`; default `rules`, so no data leaves the server). An external provider is enabled only after that clinic approves it, with a key used for that customer only (ADR-006). Replies and templates speak with the deployment's own clinic name, branches and hours, read from its database (F2).

## Principles

1. **The model never acts by itself.**
   - It produces JSON against a schema we give it.
   - Server code validates that JSON.
   - A staff member approves anything that leaves the clinic or changes a booking.
2. **The model never sees credentials, never runs SQL or code, and never picks a branch.** Data access goes through fixed Python functions that apply the user's permissions.
3. **No invented facts.**
   - Appointment times come from the scheduling engine.
   - Analyst numbers come from ORM queries and are cross-checked.
   - Prices are never quoted, because financial data was removed on purpose.
4. **Safety before the model.** Emergencies, medical questions and complaints are caught by bilingual rules and handed to people; they never reach the model.
5. **Works without a model.** `MEDMIND_AI_PROVIDER=rules` (the default) gives deterministic results at no cost. A model outage falls back to rules automatically.

## Provider layer: `crm/ai/provider.py`

| Setting | Default | Meaning |
| --- | --- | --- |
| `MEDMIND_AI_PROVIDER` | `rules` | `claude` enables the model (needs `pip install -r requirements-ai.txt` → official `anthropic` SDK, **not installed — dependency needs approval**) |
| `MEDMIND_AI_MODEL` | `claude-opus-5-5` | Model id |
| `MEDMIND_AI_TIMEOUT` / `MEDMIND_AI_MAX_RETRIES` | 60 s / 2 | SDK timeout and automatic retries (429/5xx/network) |
| `ANTHROPIC_API_KEY` | — | Read by the SDK from the server environment |

How `structured()` calls the model:

- **Request settings:**
  - `output_config.format` = JSON schema, so the response must parse into the schema.
  - `effort` is set per feature: low for classification and analyst wording, medium for receptionist replies.
  - The stable system prompt has `cache_control` (prompt caching). The per-request data goes in the user turn.
- **Refusal fallback (enabled by default):** server-side refusal fallback (`server-side-fallback-2026-07-01`, `fallbacks: "default"`). If a safety classifier declines, the API retries on a fallback model in the same call. You can turn it off; it changes nothing for normal requests.
- **Errors:** handled by type (`RateLimitError`, `AuthenticationError`, `APIStatusError`, `APIConnectionError`), plus `stop_reason` `refusal` / `max_tokens` and invalid JSON. Every one of these raises `AiUnavailable`, and the caller falls back to rules.
- **Logging:** each call writes `AiRequestLog` (feature, provider, model, status ok/error/refused/rejected, latency, input/output tokens, staff, object id). **Prompts and answers are not stored.**

Data sent to Anthropic: recent conversation text and clinic facts (services, hours, slot times) for the receptionist and assistant; aggregated report rows for the analyst. The clinic must accept Anthropic's commercial terms and data-processing terms, and tell patients that an assistant drafts replies (privacy notice). Turn the model off (`rules`) if that isn't acceptable.

## AI receptionist: `crm/ai/receptionist.py`

Reply language follows **the latest patient message** (`message_language`: Arabic letters → Arabic, Latin letters → English, otherwise the conversation's language), so an Arabic message on an English-started conversation, including an emergency, gets an Arabic reply.

```
inbound message ─► Job "ai_suggest" (worker) ─► suggest()
   guardrails.screen ── emergency / medical / complaint ──► fixed safe text + handoff (priority raised)
   understand (rules): intent, service, day, time of day, in EN + Egyptian Arabic
   availability(): scheduling.free_slots() for doctors of that specialty at that branch
                   (doctor schedules, breaks, time off, clinic hours, notice, buffer, bookings) → max 3
   compose: rules template, or Claude with slot ids s1..sN as an enum
   validate: unknown slot / appointment ids → model output rejected (logged) → rules reply
             guardrails.reply_is_safe() → doses, drug names, diagnoses blocked
   AiSuggestion(pending) + conversation.aiDraft + state ai_pending
staff ─► POST /ai-suggestions/:id/approve/ {slotIndex, text?}
   in one transaction: lock + re-validate the slot (check_slot) → book / reschedule / cancel
   (patients) or booking request + task (leads / unknown contacts) → audit
   then queue_reply(): send the (edited) reply, ai_assisted + approved_by
```

| Requirement | How |
| --- | --- |
| Egyptian Arabic and English | Bilingual rules and templates; the model is told to reply in the contact's dialect |
| Clinic-specific knowledge | Receptionist settings (services, doctors, FAQs), clinic hours, branches |
| Working hours / doctor availability | `clinic_settings.resolved()` and `scheduling.free_slots()` |
| Real booking / reschedule / cancel | Executed only on approval, through the same `check_slot()` row lock as manual booking. A slot taken in the meantime returns `409 conflict` and nothing is sent |
| Lead creation | Unknown contacts get a booking-request task. The lead is created by staff, so gender and other required fields are not guessed |
| Conversation history | The last 12 messages are given to the model; the full history stays in the inbox |
| Human handoff / complaint escalation | `handoff` action, conversation priority raised, fixed apology text |
| No diagnosis, prescription or medical claims | Input screen plus output filter plus the system prompt. Tests cover dose wording, drug names and emergencies |
| Prices | Never quoted (`price_question` → handoff) |

Endpoints:

- `POST /conversations/:id/ai/suggest/` (generate now)
- `GET /conversations/:id/ai/suggestions/`
- `POST /ai-suggestions/:id/approve/`
- `POST /ai-suggestions/:id/reject/`

Front-desk roles only; doctors get 403, and other branches get 403. The existing inbox composer shows the draft. Sending it marks the suggestion approved, but it does **not** run the booking action, so the slot-picker approval UI is a Prompt 04 item.

## Conversation assistant: `crm/ai/assistant.py`

`POST /conversations/:id/ai/analyze/` returns `category` (emergency, medical_question, complaint, booking, reschedule, cancel, inquiry, results, thanks, general), `leadIntent` (high/medium/low), `priority`, `sentiment`, `summary`, `followUps` (fixed keys) and `waitingOnUs`.

- Rules always win for the safety categories.
- The model can only raise priority, never lower it.
- On arrival, inbound messages get a rules-based priority. Staff-set priority is never lowered.
- Suggested replies are the existing draft modes (`generate/improve/shorten/translate`). Their texts no longer contain invented appointment times; the earlier "Thursday 6 PM" and "today 7 PM" texts were replaced.
- External messages still need a staff click.

## AI business analyst: `crm/ai/analyst.py`

| Step | Detail |
| --- | --- |
| Access | `POST /ai/analyst/ask/` — owners/managers only. The branch comes from the user's scope (`?branchId=`), never from the model |
| Out of scope | Money words in either language → `out_of_scope` without a model call |
| Routing | Rules keyword router, or Claude choosing **one id from the catalog enum** plus a period from a fixed list |
| Queries | 11 fixed ORM functions: leads by source and conversion, lead funnel, appointments by status, no-show by doctor, visits by doctor, top services, ratings by doctor, new patients per week, median first-reply time by channel, patients who haven't returned, branch comparison |
| Facts / insights / recommendations | Facts = query rows. Optional model wording in three separate lists. `numbers_backed()` rejects wording that contains any number not present in the result (logged `rejected`) and uses the template text instead |
| Charts | Built from the returned rows only (`chart.rows`) |
| Sources | Each answer lists the query id, tables, period, branch scope, row count and time |
| Frontend | The existing analyst keeps its 13 built-in reports (already computed from the Django dataset). Free-text questions it can't match now go to this endpoint in Django mode |

## Known limits

- The `anthropic` SDK is **not installed** (new dependency, needs your approval). With `MEDMIND_AI_PROVIDER=claude` and no SDK, the status endpoint reports `sdk_not_installed` and rules are used.
- **No live model test has run.** Tests mock the provider boundary.
- Receptionist understanding (service and day) is rule-based even when the model is on; the model only words the reply and picks from computed options. This is deliberate for safety; extraction by the model is a possible later step, still restricted to enums.
- The mock/demo frontend engines (TypeScript) still contain their own demo texts. They run in the browser only, in demo mode.
