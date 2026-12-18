# 26 — Final Architecture Audit (Dedicated Deployment)

_2026-12-18 · after resolving F1–F9 (doc 27). Model: doc 24. Decisions: doc 25 (ADR-001…014). Evidence from code, tests and the local production-like stack. **No legal or regulatory compliance is claimed** (see §6)._

## 1. Verdict

MedMind AI is now **built and operated as a dedicated deployment per customer**.

- No component assumes multi-tenant SaaS: no tenant columns, no shared database, no cross-customer service that holds patient data, no billing or subscription code.
- Every place that assumed *one* deployment, or the *demo clinic*, was changed (F1–F9).
- The deployment tooling now **refuses** the mistakes that would mix customers: a wrong backup restore, a shared offsite repository, a missing customer identity, a reused secret set.

**Decision for the first customer: READY WITH RESTRICTIONS** (unchanged from doc 21). The restrictions are external and legal, not architectural (doc 29).

## 2. Architecture after the changes

```
QNT TECH (private)                               Customer A host (only A's data)
─────────────────                                ─────────────────────────────────
GitHub repo ── CI (ci.yml) ── tag vX.Y.Z         Caddy (HTTPS) → frontend · backend · worker
      │                                          PostgreSQL 17 (A's database only)
      └── release.yml: build once ──► private    media volume · backups volume (labelled "A")
          registry (GHCR): medmind-backend,      deploy bundle (compose + scripts, no source)
          medmind-frontend:vX.Y.Z  ──pull──►     production.env (MEDMIND_CUSTOMER=a) + secrets/
                                                 restic → offsite repo …/a (A's own password)
deploy.yml (manual) ── GitHub environment "a"    alerts → "[MedMind a] …"
  (reviewers, A's SSH key/host) ─────────────►   deploy/.releases/history.log
Deployment register (names, versions, dates)
                                                 Customer B host … same, fully separate
```

| Layer | Per customer | Shared (QNT) | Holds patient data? |
| --- | --- | --- | --- |
| App, API, worker, DB, files, backups | ✅ separate | — | yes, per customer only |
| Secrets (DB, Django key, channel tokens, restic password) | ✅ generated per customer (`new-customer.sh`) | stored in QNT's password manager by customer | no |
| Channel accounts (WhatsApp, Twilio, e-mail) | ✅ the clinic's own | — | in the clinic's accounts |
| Source code, CI, image build | — | ✅ one repository, one build per release | no |
| Container registry | — | ✅ private, read-only pull per host | no |
| Deploy workflow | ✅ one GitHub environment per customer | ✅ one workflow file | no |
| Deployment register | — | ✅ one list | no (names, versions, dates) |

## 3. Components reviewed

| Component | Result | Evidence |
| --- | --- | --- |
| Data model | Single-customer by construction; `ClinicSettings` singleton; branches inside one customer | `SingleCustomerSchemaTests`; migrations unchanged |
| Branch permissions | Server-side: `require_roles`, `MANAGERS`, `staff_of` scoping on every list and detail; unchanged by this work | existing suite (`crm.tests`, `test_prompt02`) green |
| Auth | Session cookie + CSRF, throttled login, password reset by e-mail, invite flow; unchanged | existing suite green |
| Clinic identity | From the database only; no hardcoded name/branches/hours in backend code | `ClinicIdentityTests` source scan |
| Demo separation | Backend: `ALLOW_DEMO_DATA=0` + preflight block. Frontend: `/app/config/` gate | `DemoUiFlagTests`; stack returns `demo:false` |
| Deployment identity | `MEDMIND_CUSTOMER` required by compose, deploy, preflight, backups | `DeploymentIdentityTests`, `test-scripts.sh` |
| Backups | Labelled per customer; checksum, row counts, verify-restore; restore guard | stack run (doc 28 §3) |
| Releases | Registry mode (no source on host) + source mode (QNT hosts) | `test-scripts.sh`; GitHub run pending |
| Webhooks | Signature checks per provider (Meta HMAC, Twilio signature) with this deployment's secrets; unchanged | existing webhook tests green |
| AI | Default `rules` (nothing leaves the server). External provider is opt-in per deployment. It receives clinic facts, offered slot times and the last 12 messages (≤500 chars each); no phone numbers, e-mails or patient records fields | `crm/ai/receptionist.py` `_compose_with_model`; doc 13 |
| Logging | ids, codes and timings only; no message bodies or tokens | existing logging tests |
| File upload | Documents are **metadata-only**; the media volume and its backup are ready | doc 18 §2 |

## 4. Security verification (requested list)

| Check | Result | Evidence |
| --- | --- | --- |
| Secrets not committed | ✅ | `.gitignore` covers `.env*`, `deploy/env/*.env`, `deploy/secrets/`, `dist/`, `deploy/RELEASE`; `git status` shows no secret files; the bundle test asserts no `.env`/secrets |
| Environment configuration | ✅ | `production.env.example` documents every key; compose refuses to start without `MEDMIND_CUSTOMER`; preflight blocks unsafe settings (on the local stack it correctly blocks `ALLOWED_HOSTS` without a real domain) |
| Authentication | ✅ (unchanged) | suite green on SQLite and PostgreSQL |
| Branch permissions server-side | ✅ (unchanged) | suite green |
| Audit logs | ✅ (unchanged) | suite green |
| File upload readiness | 🟡 | storage and backup ready; upload endpoint not built (metadata only) |
| Backups encrypted | 🟡 | offsite copies encrypted by restic, per customer; **no bucket yet**. Local volume backups are not encrypted at rest (server disk encryption is the host's job; doc 19) |
| Restore documented and guarded | ✅ | doc 18 §5; restore of another customer's backup refused (exit 4) on the stack |
| Webhooks verified | ✅ in tests | signature tests green; live verification needs real credentials |
| Minimal data to AI | ✅ by design | default `rules`; external provider opt-in; payload limited as in §3 |

## 5. What did not change
- No feature removed; no financial module reintroduced; UI design unchanged (only demo-only elements are hidden in non-demo deployments).
- No new dependency (frontend or backend).
- No migration, no data deletion.

## 6. Compliance position (no claim made)
- Egypt PDPL (Law 151/2020) and its Executive Regulations treat health data as sensitive. A PDPC licence or registration position, explicit consent wording, and cross-border transfer permits (Meta, Twilio, Anthropic, any foreign host) are **not obtained**.
- The ToS, Privacy Policy and Data Handling Policy are **drafts** that need an Egyptian lawyer.
- The dedicated model makes compliance simpler (one controller per deployment, data location chosen per customer). It does not make it done.
