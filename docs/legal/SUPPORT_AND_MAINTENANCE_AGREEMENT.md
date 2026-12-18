# Support and maintenance agreement — draft template

> **DRAFT. Not legal advice. Not signed.** Between QNT TECH (Provider) and [Customer]. Release and update rules: docs/production/39_RELEASE_AND_MAINTENANCE_POLICY.md.

1. **Included:** security and bug-fix updates; new MINOR versions; monitoring of health and backup alerts for the Customer's deployment; monthly restore test; support by [WhatsApp business number / e-mail / ticket], [Sun–Thu 9:00–17:00 Cairo time].
2. **Response targets:**
   | Severity | Example | First response | Target fix / workaround |
   | --- | --- | --- | --- |
   | Critical | System down, data at risk, security incident | [1 h] (24/7 by phone) | [4 h] |
   | High | A core workflow blocked (booking, inbox) | [4 business h] | [1 business day] |
   | Normal | Defect with a workaround | [1 business day] | next release |
   | Request | Change or new feature | [2 business days] | quoted separately |
3. **Maintenance windows:** [Fri 07:00–09:00 Cairo] with [48 h] notice; emergency security patches may be applied sooner with notice to the owner.
4. **Access:** the Provider accesses the Customer's server only for maintenance and support, with named engineers and personal SSH keys; patient data is accessed only when needed for a support case the Customer approved, and this is logged (DATA_HANDLING_POLICY.md §2).
5. **Customer duties:** keep its domain, SMTP and channel accounts active; report issues without sending patient data by insecure means; keep its staff accounts up to date.
6. **Fees:** [monthly/annual EGP …]; hosting [included / separate]. Third-party usage costs are the Customer's.
7. **Term:** [12] months, renewing unless cancelled with [60] days' notice. On end: export and final backup (ToS §13).
