# Data Handling Policy (internal) and DPA outline

> **DRAFT. Not legal advice.** Internal rules for everyone operating MedMind AI (developers, operators, support). §8 outlines the Data Processing Agreement with each clinic. It must be reviewed against **Law 151/2020** and its **Executive Regulations (Decree 816/2025, issued November 2025)** by Egyptian counsel.

## 1. Classification
| Class | Examples | Rule |
| --- | --- | --- |
| **Sensitive** | health data (visit reasons, services, documents), data about children | minimum access; never in logs, tickets, chat, screenshots or test data |
| **Personal** | names, phones, e-mails, messages | role- and branch-scoped access; not in logs |
| **Credentials** | passwords, tokens, keys, `DATABASE_URL` | secret store / `deploy/secrets` only; never in git, logs, chat or e-mail |
| **Operational** | counts, error codes, ids, health status | may be logged |

## 1a. Deployment model
MedMind AI is installed as a **dedicated deployment for each customer** (clinic or clinic group). QNT TECH develops and maintains the software (docs 24–25).
- Each customer's data lives only in that customer's database, file storage and backups, under its own credentials and encryption password.
- No system holds data of more than one customer, and no report or dashboard combines customers.
- QNT keeps a deployment register with names, versions and dates only: no patient data, no credentials.
- Hosting is either QNT-managed (QNT is then a processor that also hosts), the customer's own cloud, or the customer's premises (QNT is then a processor through maintenance access only). The DPA (§8) names which applies.

## 2. Access
- Production access is limited to named QNT operators ([names]) through personal SSH keys, **per customer host**. No shared accounts and no key used for several customers' hosts unless the DPA allows it. Access is reviewed quarterly.
- Clinic data is reached through the application, never by browsing the database. The two exceptions are a recovery or a support case the clinic approved in writing; both are recorded in the incident or support log.
- Inside the app, the rules are enforced in code: roles and branch scoping (doc 07), with every sensitive action in the audit log (doc 10).

## 3. Logging
- Application logs contain ids, error codes and timings only.
- Message text, phone numbers (beyond the last 3 digits), tokens and request bodies are never logged. The code enforces this (docs 11 and 17).
- Browser error reports keep only the path, without query strings.

## 4. Environments
- **Development and CI:** demo or synthetic data only (`seed_demo`). Never copy production data to a laptop.
- **Pilot:** a separate deployment (customer slug `<slug>-pilot`), database and secrets. It uses test data until the go/no-go in doc 20 approves real data.
- **Production:** `MEDMIND_ALLOW_DEMO_DATA=0`. Demo reset is disabled there.

## 5. Backups
Backups run daily, per customer, labelled with the customer they belong to, and are encrypted when copied offsite (one repository and password per customer). A backup is never restored into another customer's deployment; the restore script refuses it. Retention is 14 daily, 8 weekly and 12 monthly copies. A restore is tested monthly (doc 18). Backups are deleted when a clinic leaves, once the retention window ends.

## 6. Third parties (processors)
| Processor | Data | Location | Required |
| --- | --- | --- | --- |
| Hosting provider | everything | [country] | contract and DPA; PDPC transfer permit if outside Egypt |
| Meta (WhatsApp, Messenger, Instagram) | messages, phone or user id | outside Egypt | patient chooses the channel; clinic consent wording |
| Twilio (SMS) | phone, text | outside Egypt | DPA |
| E-mail provider | staff e-mails, invites, alerts | [country] | DPA |
| Anthropic (only if the AI provider is enabled) | conversation excerpts, clinic facts | outside Egypt | DPA, transfer permit, consent wording; **off by default** |

## 7. Breach handling
Follow `INCIDENT_RESPONSE.md`. Notify the PDPC and affected people within the deadlines in the Executive Regulations. The clinic is the controller, so the operator informs the clinic **immediately** (target: within 24 hours of discovery).

## 8. DPA outline (QNT TECH ↔ clinic)
The DPA covers:
- subject matter, duration, nature and purpose;
- data categories, including health data;
- the clinic's documented instructions;
- confidentiality of personnel;
- security measures (doc 19);
- sub-processors (§6), with notice of changes;
- assistance with data-subject requests;
- breach notification;
- deletion or return at the end;
- audit rights;
- the transfer mechanism;
- the hosting option (QNT-managed, customer cloud, or on-premise) and, for the last two, the scope of QNT's remote maintenance access;
- dedicated deployment: no co-mingling with other customers' data.

## 9. Regulatory checklist before real patient data
- [ ] Lawyer review of these documents, the privacy notice and the consent wording (Arabic and English).
- [ ] Licence or registration status with the **Personal Data Protection Centre (PDPC)** settled. This applies to the clinic as controller and, if applicable, to the operator as processor. The licence for **sensitive (health) data** is checked separately.
- [ ] DPO appointed, or the obligation assessed.
- [ ] Hosting location decided. Cross-border transfer permit if hosted outside Egypt.
- [ ] Consent capture in place: intake form and WhatsApp first-message notice.
- [ ] Retention periods filled in and agreed with the clinic.
- [ ] Records of processing maintained.
