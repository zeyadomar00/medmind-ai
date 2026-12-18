## What and why
<!-- One or two sentences. Link the issue. -->

## Type
- [ ] Feature  - [ ] Fix  - [ ] Security  - [ ] Docs / ops only

## Checks (CI runs these; tick what you ran locally)
- [ ] `npm run lint` · `npm run typecheck:strict` · `npx vitest run`
- [ ] `python manage.py test crm` (and `makemigrations --check`)
- [ ] `sh deploy/tests/test-scripts.sh` if `deploy/` changed

## Release notes (copied into the release)
- **Migration:** none / adds tables or columns only (code-only rollback OK) / **needs restore to roll back**
- **Security relevant:** no / yes (why)
- **Customer-visible change:**

## Safety
- [ ] No secrets, `.env` files, real patient data or customer names in code, tests, fixtures or screenshots
- [ ] No SaaS / multi-tenant assumption (one deployment = one customer, docs 24–25)
- [ ] Branch permissions enforced on the server for any new endpoint
