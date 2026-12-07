# APIPL — Deployment & Operations Guide

## 1. Create the Supabase project
1. Create a project at supabase.com. Choose region **ap-south-1 (Mumbai)** for lowest latency from the plant.
2. **Authentication → Sign In / Providers → Email**: keep Email enabled and **turn OFF "Allow new users to sign up"**. Only administrators create accounts, from inside the app.
3. Note the following from **Project Settings → API**: Project URL, anon/publishable key, service-role/secret key.

## 2. Apply the database migrations (production)
Use the Supabase CLI:
```bash
npm i -g supabase            # or: npx supabase ...
supabase login
supabase link --project-ref <your-project-ref>
supabase db push             # applies supabase/migrations/* in order
```
`db push` does **not** run `seed.sql`, so production stays free of demo data.
(Alternative: paste each file in `supabase/migrations/` into the SQL Editor, in filename order.)

## 3. Create the first Super Admin
1. **Authentication → Users → Add user → Create new user**: enter the owner's email and a strong password, and tick *Auto Confirm User*.
2. **SQL Editor**, run:
```sql
update public.profiles
set role_id = (select id from public.roles where code = 'super_admin'),
    full_name = 'Owner Name'
where email = 'owner@yourdomain.com';
```
From then on, create every other user in the app (User Management).

## 3b. Phase 2 database update (Production Planning)
Run `supabase/migrations/20261207000700_planning.sql` once (or `supabase db push`). It adds the planning tables, commands, views, the `planning-documents` Storage bucket and its policies, and two approval permissions for the Manager role. It runs in one transaction: either everything is applied or nothing is.

## 3c. Corrugation plans update
Run `supabase/migrations/20261207000800_corrugation_plans.sql` once, after 3b.

## 4. Configure and deploy the web app
```bash
cp .env.example .env.local     # fill in the three values
npm install
npm run dev                    # http://localhost:3000
```
**Vercel:** import the repository and add the same three environment variables. `SUPABASE_SERVICE_ROLE_KEY` must **not** have the `NEXT_PUBLIC_` prefix. Then set Supabase **Authentication → URL Configuration → Site URL** to the production URL.

Optional: regenerate typed DB definitions with `npm run db:types` (requires `supabase link`).

## 5. Demo / training environment
Use a **separate** Supabase project (or `supabase start` locally) and run `supabase db reset`. This applies the migrations plus `supabase/seed.sql`. The seed marks the environment as `demo`, so the app shows an orange DEMO banner. All demo codes start with `DEMO-`.

## 6. Verifying security (RLS test suite)
`supabase/tests/rls_test.sql` checks 64 rules across every role: allowed and denied reads/writes, plant isolation, privilege escalation, settings, the role matrix and audit immutability. It runs inside a transaction and rolls back.

Against a local Supabase (`supabase start`):
```bash
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
```
Against plain PostgreSQL 15+ (CI), load the platform shim first:
```bash
createdb apipl_test
psql -d apipl_test -f supabase/tests/supabase_shim.sql
for f in supabase/migrations/*.sql; do psql -d apipl_test -v ON_ERROR_STOP=1 -f "$f"; done
psql -d apipl_test -f supabase/tests/rls_test.sql
```
Expected result: `passed 64 | failed 0`. Then run `supabase/tests/planning_test.sql` — expected `passed 90 | failed 0`.

## 7. Operational notes
- **Deactivating a user** marks the profile inactive (all RLS access stops at once) and bans the account in Supabase Auth, so the user cannot sign in again.
- **Master records are never hard-deleted.** Deactivate them instead. The API has no DELETE privilege on master tables.
- **Audit logs** are append-only. UPDATE, DELETE and TRUNCATE raise an error even for the table owner.
- **Backups:** enable Point-in-Time Recovery on the Supabase plan used for production.
- **Adding a plant later:** insert into `plants`, assign users to it. Plant-scoped tables (machines, operators, shifts) isolate automatically; a Super Admin sees all plants.
