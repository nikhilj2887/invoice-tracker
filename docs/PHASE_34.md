# RapidNest Finance Tracker V2 — original Phases 3 & 4
## Smart invoicing and payment realization

**Delivery scope:** feature branch `feature/finance-tracker-v2`, existing draft PR #2. Not approved for production. The expense register, company bank-account transactions and profit reporting are outside this increment.

### Smart invoicing

- Retains transactional invoice numbering, client archive/restore, invoice creation/editing, supported currencies (including DKK), original amounts and responsive Phase 2 navigation.
- Duplicate from invoice detail: copies client, currency, line items, tax and notes into a fresh editable form. New dates, number, request identity and unpaid status; no payments are copied. Select an active client if the source client is archived.
- Direct A4 PDF downloads in Modern and Classic templates, with stored company details, logo, signature, client details, dates, original-currency amounts, tax, notes, repeating table headers and page numbers. The original browser print/save flow remains available. Internal INR receipts and banking details are never added to the client-facing PDF.
- Direct PDF uses Latin-1 standard fonts; for unsupported text use the existing browser Print / Save PDF. A configured logo/signature must load successfully; the direct download reports asset errors rather than silently omitting branding. Live branding and PDF acceptance must be checked in UAT.

### Payment realization

- On an invoice, record one or more full/partial receipts. Enter the original-currency amount settled, receipt date, **exact net INR bank credit**, optional bank charges, other deductions, reference, method and notes. No external exchange-rate service or estimated income.
- Effective net realization rate = actual INR credit / original-currency amount settled. For INR invoices, net credit + bank charges + other deductions must equal the amount settled. For foreign-currency invoices these amounts are independently reported and charges/deductions are not subtracted from the net credit a second time.
- Example (illustrative only): a DKK 22,600 invoice is settled in two DKK 11,300 receipts. INR credits ₹146,000 and ₹149,000 produce ₹295,000 total actual collections, not an estimated conversion. Record bank fees separately. The invoice total remains DKK 22,600.
- The invoice balance decreases in the original currency; fully settled invoices are Paid. Partial invoices may be overdue. The list also supports a Partial filter. Prevent excess settlement, stale invoice updates, invalid dates/precision, duplicate retries and cross-account access.
- Correction voids a receipt with a reason, preserving history and recalculating totals. No destructive receipt delete or direct receipt edit. Financial invoice edits/line-item changes are blocked while active receipts exist; correct/void the affected receipts before editing and then record the corrected amounts as appropriate.
- Historical Paid invoices stay Paid, including while their actual receipt history is incomplete. No historical receipt, receipt date, rate or INR amount is inferred. Backfill only documented actual receipts. The legacy manual Mark Paid action remains on untracked invoices but never creates cash receipts; tracked invoice status is managed by settlement.
- Monthly actual INR collections use **receipt date** (India calendar), and include only non-voided recorded receipts. The date/client filters apply to collections independently of invoice date; collections aggregate INR credits across original currencies. The currency filter applies to invoicing/billing KPIs only. Original-currency settlement breakdowns are shown separately; no cross-currency nominal sum. Outstanding and aging use current remaining invoice balance, not historical month-end snapshots. Collections are not profit, verified bank balance or automatic bank feeds.

### Migration and release controls

New migration: `supabase/migrations/20261231092006_phase34_payment_realization.sql`. It adds two invoice fields, a receipt table and indexes, owner-scoped SELECT RLS/grants, payment record/void RPCs and invoice consistency guards. Existing invoice list RPC keeps its signature and returns extra fields. Prior migration files are unchanged. Historical business columns, row IDs, invoice numbers, timestamps, statuses and line items are preserved without inventing receipts. The invoice save RPC remains compatible for untracked/receipt-free invoices. Older frontend versions cannot manage the new ledger or display partial balances correctly; after a receipt is recorded the new guards deliberately reject inconsistent legacy edits and status changes.

Before release:
1. Review Phase 1 deployment prerequisites and take a restorable backup. Verify actual deployed migration history, schema, ownership, functions, RLS/grants and constraints. Do not replay historical permissive policies over production.
2. Configure an **isolated Supabase test project** and separately scoped preview environment variables. Never test receipt writes against a production-connected preview. Rehearse the migration against representative sanitized historical data (including Paid invoices); verify row counts, old-column snapshots and historical invoice totals before/after.
3. Verify hosted PostgREST schema discovery, authenticated user and cross-owner access, RPC execution, concurrent requests, actual company branding and PDF compatibility; check Supabase database advisors against the isolated stack. Execute acceptance scenarios for partial/full/void, currency accuracy, date filters, mobile, and all previous workflows.
4. Obtain explicit release approval. Use migration-first ordering (new UI expects the added schema). If release rollback is required, preserve the ledger and use a forward-fix or an approved compatible frontend with receipt operations restricted; do not drop tables/columns or restore over newer receipts. The previous frontend does not understand partial balances.
5. Do not merge, promote or deploy to production as part of this implementation.

### Verification

- Clean locked dependency installation, TypeScript check, ESLint and Vite build with synthetic public configuration.
- Node regression suite: **40 tests**, including Phase 1 and Phase 2 assertions plus payment-specific PGlite migration/transaction/security checks and receipt/dashboard calculation tests. All SQL migrations are exercised in order in the new database fixture; historical data is compared before/after.
- Three isolated Playwright/Chromium smoke suites (Phase 1, Phase 2 and combined Phase 3/4): responsive navigation; create/edit/archive/restore; synthetic partial/full receipts, retry, void, client/date filtering, duplicate, modern/classic direct PDF and long multipage invoices; existing print flow.
- Dependency audit; synthetic images used for logo/signature. See PR for final run results.
- No production data read or changed. Embedded PostgreSQL checks and mocked browser API tests are **not** a hosted Supabase/UAT certification; live schema, concurrent requests, branding and actual acceptance remain release gates.
