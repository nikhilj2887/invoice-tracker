# Phase 1 — Technical stabilization and integrity

Scope: single-owner RapidNest Finance Tracker. Base: main commit
`0049281644d6cdf4067699442f4fe100baa18792`. This branch is for review, not
production deployment. No production database or hosting writes were performed.

## Changes

- Atomic save RPC: validates ownership, dates, supported currencies, amounts and
  line items; rounds with PostgreSQL numeric; commits invoice and every item
  together. Stale edits are rejected using updated_at. Duplicate HTTP create
  retries use a persisted, owner-scoped request UUID. On an uncertain retry,
  verify the returned invoice before creating a new one.
- Global, annual transactional number counter seeded from existing invoice
  numbers. The invoice date determines the year for new invoices; historical
  numbers are immutable, including edits to invoice date. Allocation supports
  suffixes above 999. A private counter and tightly scoped INSERT trigger prevent
  conflict and require no browser privilege. Explicit old-client numbers are
  respected during the migration-first compatibility window.
- Client archiving and restore replace destructive deletion. Existing invoices
  remain visible; the previous client FK cascade is replaced with RESTRICT.
  New invoice assignments require an active owned client. Archived clients may
  remain on their own historical invoices.
- Exact integer minor-unit preview math matches authoritative server rounding.
  Tax percentage remains configurable; no exchange-rate conversion, tax policy,
  payment dates or historical INR receipts are invented.
- Paginated literal server-side invoice search (25 per page); dashboard selects
  a narrow set of invoice fields in bounded pages, aggregates once per currency
  selection, and labels paid invoice value by invoice date (not bank receipts).
- Consistent due-date-only status, explicit loading and error states, stale
  request handling, authenticating callbacks no longer issue Supabase calls
  while auth locks are held; field labels are associated with controls.
- Print template escapes all stored text, restricts URL schemes, sets a
  restrictive CSP, and detaches the popup opener. Browser printing remains the
  existing PDF workflow; direct PDF file generation is a later phase.
- Vite updated from the prior 5.x line to 8.4.6, React Vite plugin to 5.2.0, ESLint and TypeScript ESLint updated, and transitive WebSocket dependency patched. React, TypeScript, Tailwind and Supabase application architecture retained. Node 22.12+ (or 20.19+) is now required by the build toolchain; tested on Node 24.
- Release preflight on a restored production snapshot found a permissive client
  SELECT policy and missing unique invoice number/currency constraints. The
  pending Phase 1 migration now replaces client policies with authenticated
  owner-only SELECT/INSERT/UPDATE, removes anonymous/public grants and browser
  DELETE, ensures RLS on the four original tables, enforces global unique invoice
  numbers and supported non-null currency without modifying historical records.
  The observed drift is covered by a synthetic regression fixture. The actual
  hosted database and its other policies must still be validated before release.
  No dedicated audit log, multi-role system, paid currency API, bank access or
  production secrets added.

## Test commands

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm audit --omit=dev
# Optional isolated UI test (no real Supabase connection):
npx playwright install chromium
npm run test:browser
# Or use an available Chromium binary:
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chromium npm run test:browser
```

Validation on Node 24: clean locked install (with lifecycle scripts disabled), TypeScript, ESLint (no errors or warnings), 16 Node/PostgreSQL test cases, production build and isolated Chromium smoke passed. Full npm audit reported 0 known advisories.

The database test applies the actual repository migrations to a new PGlite
PostgreSQL engine, with mocked Supabase auth roles and storage-bucket metadata.
It seeds multiple owners, old invoice numbers, a paid DKK invoice, old line
items and company settings and compares existing data before/after. It tests
DKK numeric calculations, exact numbering (including >999), repeat request,
annual reset, invalid and cross-owner inputs, archive/restore, injected write
failure after deletion of line items, stale edits and pagination. It is not a
live PostgREST/GoTrue/Storage integration or a multi-connection load test.
The browser test mocks auth and REST calls locally; it is separate from SQL tests. Chromium smoke testing passed DKK create/save/list/detail/PDF preview/edit and client archive/restore.

The final npm audit reports zero known advisories across production and development dependencies at validation time. A compatible Sucrase patch removes the previous vulnerable Glob dependency without upgrading Tailwind. This does not replace application security review or the actual Supabase advisor checks. Keep the development server private.

## Release blockers / production preflight (do not execute until approved)

1. Confirm the actual Supabase project, hosting workflow, correct production
   branch, compatible Node build runtime and any deployment triggers. Record schema and database backup, and
   verify restore using a separate project. Do not use the sample-data script
   or reset production.
2. Verify all seven historical migrations are present or equivalent, including
   DKK, and inspect actual schema and constraints (names may differ).
   Example **read-only** checks for the release owner:

   ```sql
   SELECT conname, pg_get_constraintdef(oid)
   FROM pg_constraint
   WHERE conrelid IN ('public.invoices'::regclass, 'public.clients'::regclass,
                      'public.invoice_items'::regclass)
   ORDER BY conrelid, conname;
   SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
   FROM pg_policies WHERE schemaname IN ('public','storage');
   SELECT currency, count(*) FROM public.invoices GROUP BY currency;
   SELECT count(*) FROM public.invoices WHERE client_id IS NULL OR user_id IS NULL;
   SELECT count(*) FROM public.clients WHERE user_id IS NULL;
   SELECT c.relname, c.relrowsecurity FROM pg_class c
   JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname IN
     ('clients','invoices','invoice_items','company_settings');
   ```

   Confirm the FK to clients is the expected `invoices_client_id_fkey` and
   there is no additional cascading FK; confirm RLS is enabled and only the
   intended roles can access data. If orphan/ownerless rows or unusual numbers
   exist, do not auto-correct; agree a reconciliation plan before migrating.
   Confirm actual user identity, auth settings (disable public signup at the
   project level if undesired), grants, storage policies and asset URLs. The
   existing public branding-assets bucket was left unchanged so historical
   logos/signatures still work; verify intended visibility before release.
3. Apply `20261231061448_phase1_integrity_and_performance.sql` to isolated UAT
   running the real Supabase stack. Confirm advisor results, RLS and RPC grants,
   row counts and sums by currency, ability to create/edit/view/print DKK,
   concurrency from two browser sessions and network retry/no duplicates.
   Check UI under desktop/mobile layouts and actual company logo/signature.
4. Only after written approval: backup production, apply migration atomically
   during a maintenance window, verify counts/sums, then deploy the tested app.
   Keep both steps coordinated: the new app requires the new RPCs and columns.
   The migration supports the prior frontend's explicit invoice numbers, but
   the prior frontend's invoice edits are still separate HTTP requests.
5. Rollback: before releasing, record last known-good build and schema backup.
   If migration fails, its transaction should roll back; inspect actual schema
   before retrying. If the new application fails after schema migration, stop
   writes, revert frontend to the last known-good build, retain the protective
   FK/counter and resolve issues with a forward migration. Do not blindly
   drop new columns, restore a stale snapshot, or reset the database. If schema
   restoration is needed, first preserve/reconcile any transactions created
   since backup under a planned recovery procedure.

Remaining work: actual payment realization, expenses, bank reconciliation,
recurrence, reports and redesigned navigation are later phases. No real
settlement values or production data were created by this phase.
