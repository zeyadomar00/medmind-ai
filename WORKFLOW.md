# Development workflow

How to run, change, check and reset MedMind AI day to day. For what the app does
see [README.md](README.md); for backend setup, logins and access rules see
[backend/README.md](backend/README.md).

## 1. Run it

| What | Command | URL |
| --- | --- | --- |
| Demo (mock data in the browser, no login) | `npm run dev` | http://localhost:3000 |
| Django API | `cd backend; .\.venv\Scripts\python manage.py runserver 8000` | http://localhost:8000 (admin: `/admin`) |
| UI against Django (login required) | `npm run dev:django` | http://localhost:3001 |

- Mock and Django UIs can run side by side; they use separate build folders
  (`.next` and `.next-django`).
- Start the API **before** `npm run dev:django`. The UI proxies `/api/*` to Django
  (`DJANGO_URL`, default `http://127.0.0.1:8000`).
- The `medmind-api` entry in `.claude/launch.json` runs Django with `--noreload`:
  **restart it after any backend change**, or new endpoints and fields won't exist.

First-time Django setup (venv, migrate, demo data) is in
[backend/README.md](backend/README.md#first-time-setup-windows--powershell).

## 2. Make a change

Every feature exists twice — once in the in-browser mock, once in Django — and
the UI must not be able to tell them apart. Work through the layers in this order:

1. **Types** — `src/types/index.ts` (domain) and `src/types/api.ts` (requests,
   responses). These are the contract for both backends.
2. **Mock backend** — `src/lib/mock-api/handlers/<area>.ts`. Change data only
   through `mutate()` (it marks the demo as edited) and return via `delay()`.
3. **Django backend**
   - model change → `backend/crm/models.py`, then
     `.\.venv\Scripts\python manage.py makemigrations crm -n <name>` and `migrate`
   - endpoint → view in `backend/crm/api/views_<area>.py`, route in
     `backend/crm/api/urls.py`, JSON shape in `backend/crm/api/present.py`
     (camelCase, same shape as the TypeScript type)
   - permissions → `require_roles(...)` / `branch_scope` / `check_branch`
     from `backend/crm/api/auth.py`; the server is the source of truth, the UI
     only hides what the server would refuse
4. **API facade** — add one function to `src/lib/api/index.ts` with both
   branches (`mock ? mockX(...) : http.get/post/patch(...)`). The UI calls only
   this file.
5. **UI** — `src/features/<module>/`, hooks in that module's `api.ts`, page
   files in `src/app/(app)/` stay thin.
6. **Text** — every label goes in **both** `src/i18n/en.ts` and
   `src/i18n/ar.ts` (Egyptian Arabic). TypeScript fails if a key is missing
   from Arabic.
7. **Tests** — add a case to `backend/crm/tests.py` for new endpoints,
   permissions and side effects.

### Rules that keep the demo honest

- AI features are rule-based and must compute from real records. Never show a
  number that isn't calculated; if the data can't answer, say so.
- AI replies are drafts. Nothing is sent without a staff member's click.
- Nothing is hard-deleted where history depends on it (deactivate staff instead).
- RTL: use logical classes (`ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`), never
  `ml-`/`mr-`/`left-`/`right-` for layout.

## 3. Changing the demo data

The generator (`src/mock-data/generate.ts`) is the single source of demo data.

1. Edit the generator / seeds.
2. Bump `DB_VERSION` in `src/mock-data/generate.ts` so browsers rebuild their
   stored demo instead of keeping the old one.
3. Refresh Django from the same data:

   ```powershell
   npm run export-demo                                         # → backend/crm/fixtures/demo.json
   cd backend; .\.venv\Scripts\python manage.py seed_demo      # reloads data, dates moved to today
   ```

   `seed_demo` replaces all CRM data and signs everyone out; existing logins keep
   their passwords.

## 4. Check before calling it done

```powershell
npm run typecheck
npx tsc --noEmit --noUnusedLocals                              # catches dead imports (no ESLint config yet)
cd backend; .\.venv\Scripts\python manage.py test crm; .\.venv\Scripts\python manage.py makemigrations --check --dry-run; cd ..
$env:NEXT_DIST_DIR = ".next-build"; npm run build; Remove-Item Env:NEXT_DIST_DIR
```

Building into `.next-build` avoids clashing with a running `npm run dev`.

Then look at the change in the browser:

- [ ] both languages (EN / ع in the top bar) — Arabic must read right-to-left
- [ ] mock mode **and** Django mode
- [ ] as a manager **and** as a restricted role (receptionist / doctor) in Django
- [ ] a phone-width window (≈375 px): no sideways scrolling
- [ ] no errors in the browser console

## 5. Reset & troubleshooting

| Problem | Fix |
| --- | --- |
| Demo data looks wrong / want a clean start | Sidebar → **Reset demo data** (or clear `medmind.db` in localStorage) |
| Django data needs a clean start | `npm run export-demo`, then `manage.py seed_demo` |
| New endpoint returns 404 in Django mode | Restart the API (it may be running with `--noreload`) |
| Suddenly redirected to `/login` | Session ended (e.g. after `seed_demo`) — sign in again |
| `EADDRINUSE` on 3000 / 3001 / 8000 | Another dev server is still running — stop it or use `PORT=…` |
| Odd build or route errors after big changes | Stop the dev server, delete `.next` / `.next-django`, start again |

## 6. Not set up yet

- **Version control** — the folder isn't a git repository. Start with
  `git init` and a first commit before larger changes.
- **Linting & frontend tests** — there is no ESLint config and no UI test suite;
  only the Django API tests exist.
- **Production** — see "Not production-ready yet" in
  [backend/README.md](backend/README.md#not-production-ready-yet) (PostgreSQL,
  real passwords, messaging gateways, file storage, login hardening).
