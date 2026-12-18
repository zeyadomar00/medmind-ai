# Licence, Deployment and Maintenance Terms — template

> **DRAFT TEMPLATE. Not legal advice.** These are the terms between **QNT** ("Provider") and a **clinic or clinic group** ("Customer") for a **dedicated MedMind AI deployment** used only by the Customer (see `docs/production/24_DEPLOYMENT_MODEL.md`). This is not a shared or subscription platform. A lawyer must review them. The Data Processing Agreement (DPA) in `DATA_HANDLING_POLICY.md` §8 forms part of these terms.

1. **Licence and deployment.** The Provider grants the Customer a [non-exclusive, non-transferable] licence to use MedMind AI, and installs it as a **dedicated deployment** for the Customer only: its own application, database, storage, secrets and backups, hosted on [QNT-managed infrastructure / the Customer's cloud account / the Customer's premises]. No Customer data is stored in any system shared with other customers. MedMind AI is a clinic CRM: leads, patients, appointments, inbox, automations, analytics and AI assistance, as described in the current documentation. **Pilot terms:** during a pilot, the service is provided "as is", for evaluation, with the restrictions listed in the pilot agreement.
2. **Accounts.** The Customer creates and manages staff accounts, keeps credentials confidential, removes leavers promptly, and is responsible for actions taken under its accounts.
3. **Customer data.** The Customer owns its data and is the **controller** of patient data. The Provider processes it only to provide the service, on the Customer's documented instructions (DPA).
4. **Customer responsibilities.**
   - Obtain patient consent: explicit consent for health data, and opt-in for marketing.
   - Hold any licence the PDPC requires.
   - Use approved WhatsApp templates and follow messaging platform policies.
   - Make sure staff, not the AI, take medical decisions.
5. **AI features.** AI output is a draft or suggestion. It never sends messages or books without staff approval and gives no medical advice. The Customer remains responsible for what its staff approve.
6. **Third-party services.** WhatsApp/Meta, SMS, e-mail and AI providers are governed by their own terms, and their fees are paid by [Customer/Provider]. The Provider does not answer for outages of third-party platforms.
7. **Availability and support.**
   - Target availability: [99.5 %] monthly, excluding announced maintenance ([window, Cairo time]).
   - Support: [channel, hours].
   - Incident handling: per `docs/production/17_OPERATIONS_GUIDE.md`.
8. **Backups.** Daily backups with the retention in the DPA. Recovery objectives: RPO 24 h (target 1 h once offsite streaming is enabled) and RTO 4 h.
9. **Fees.** [Licence fee, deployment fee, annual maintenance and support fee, hosting fee if QNT hosts, taxes.] No charges during the pilot unless agreed in writing.
9a. **Updates and maintenance.** The Provider releases versioned updates and applies them to the Customer's deployment in an agreed maintenance window, after a backup, with a rollback plan. Security fixes are applied within [X days]. The Customer's deployment stays within the two latest minor versions. The Provider's operators access the deployment only for maintenance and support, with personal credentials, and access patient records only with the Customer's agreement.
10. **Acceptable use.** No unlawful content, spam, or attempts to break the security of the deployment or reverse-engineer the software [except as allowed by law].
11. **Confidentiality.** Each party protects the other's confidential information.
12. **Liability.** [Cap, exclusions. Neither party excludes liability that cannot be excluded by Egyptian law.]
13. **Term and termination.** [Term.] On termination, the Customer may export its data within [30] days and receives a final encrypted database backup. The Provider then deletes the deployment (host, volumes, offsite backups), including from backups within the backup retention window, and confirms in writing.
14. **Governing law.** Laws of the Arab Republic of Egypt. Courts of [Cairo].
