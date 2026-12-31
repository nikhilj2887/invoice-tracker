# RapidNest Finance Tracker V2 — original Phases 5 and 6
## Expense management and company cashbook

Feature branch `feature/finance-tracker-v2`, draft PR #2. No production merge, deployment or database changes.

### Phase 5 — Expenses
- Record actual INR business spending against the bank/cash account that paid it. Choose salary, contractor, software/subscription, hosting, office, marketing, travel, professional fees, separately debited bank fees, statutory payment or other category; enter payee, date, amount, reference and notes.
- Period (current month/quarter/Indian FY/all/custom), account, category and text filters; totals, category breakdown, receipt coverage, paginated register and spreadsheet-safe CSV export.
- Attach one actual supporting PDF, PNG or JPEG (up to 5 MB) per expense. Files are placed in a new private Supabase Storage bucket, never the public branding bucket. The client checks format and size, downloads through authenticated Storage access and uses generated filenames; RLS limits read/insert to the owner and associated expense. New bucket-specific restrictive policies guard against broader legacy Storage policies. No direct browser update/delete; voided expenses retain their evidence. Attachments are not malware-scanned by this implementation. An uncertain upload can be retried using the identical file; a storage upload and DB attachment cannot be a single atomic transaction, so administrators may need to clean up orphaned private files after interrupted uploads.
- Corrections use a reasoned void and new corrected entry, not destructive replacement. Request IDs prevent duplicate retries; existing data is never deleted.

### Phase 6 — Bank accounts
- Manually add INR bank accounts and cash-on-hand accounts with their actual opening balance and start date. Opening balance means the amount immediately BEFORE movements on that date. Signed balances (including an overdraft) are supported. Do not enter historic transactions already included in the opening balance. Name can be edited; opening date/type/amount are locked once any transactions or statement history exist.
- Record non-invoice business income, expenses, owner funding/loan proceeds, withdrawals/loan principal and internal transfers. Transfers are one atomic record representing equal source debit and destination credit. Income and expenses exclude transfers, opening balances and financing flows. All cashbook entries are in INR.
- Allocate an existing Phase 4 receipt to an account from the unallocated receipts list. It uses the canonical net INR bank credit and receipt date (never retypes FX amounts). Only one active allocation is allowed for each receipt. A receipt predating the account opening date cannot be allocated to that account. Voiding an allocation leaves the invoice receipt intact; voiding the original receipt atomically voids its linked allocation. Unallocated receipts are already counted in actual business cash income but not the account balance. Historical receipts before your chosen opening date may remain unallocated intentionally; there is no inferred historic balance/backfill.
- Account cards display today's recorded balance and opening/inflow/outflow/closing for the requested period (bounded by opening date and today). Negative recorded balances are allowed because they may indicate overdraft or missing entries; investigate rather than invent a cash adjustment.
- Manual statement reconciliation: enter actual bank statement closing balance and date/reference. Compare with the calculated book balance on the same date. Difference = statement minus recorded balance; zero means matched. The comparison recalculates when data changes; no balancing transaction is posted. Void an incorrect statement checkpoint and re-enter the correct balance.
- Bank transaction export is CSV; no statement CSV import, live bank APIs, auto-matching, automated bank-feed verification, accrual accounting, tax computation, or full general ledger is implied. No mandatory standalone audit log.

### Dashboard definitions
- Actual business income = actual non-voided Phase 4 INR receipt credits (all invoice currencies) + non-invoice business income. No double count when a receipt is allocated.
- Business expenses = non-voided expense payments. Record separately debited bank charges only, not charges already deducted from a Phase 4 net credit. Owner funding, withdrawals and transfers are excluded.
- Cash surplus/deficit = income less expense payments for selected period. This is cash-flow reporting, NOT accounting profit or actual verified bank balance. Dashboard bank/cash totals are recorded balances as of today, not based on selected invoice period. Company cash metrics intentionally ignore client/currency filters; invoice and receipt sections retain their original filters. If the cashbook migration is missing or load fails, show an explicit error/retry instead of fabricated zeros.
- The app never assumes an account, opening balance, expense or allocation from old invoices or status-only payments.

### Migration and release checks
New migration: `supabase/migrations/20261231093952_phase56_expenses_bank_ledger.sql`.
It creates `finance_accounts`, `finance_entries`, `finance_statements`, read-only authenticated owner RLS/grants, an authenticated invoker RPC with private validated mutation routine, a receipt-void trigger and private Storage receipt bucket/policies. All earlier migrations are unchanged. Existing client, invoice, line item, branding, payment records and IDs are untouched. Trigger runs only on receipt void after migration; no historic row rewrites.

1. Review Phase 1 and Phases 3/4 migration gates, prepare backup/restore rehearsal, and use an isolated Supabase UAT project with separate preview credentials. Do not test writes against production.
2. Verify deployed schema/migration history and actual storage policies, bucket permissions/size/MIME restrictions, PostgREST discovery and authenticated RPC; run Supabase advisors against isolated project. Exercise concurrent retries/transfer/receipt voids, cross-owner and unauthenticated API and Storage access, real attachments, account opening balance, statements and month/date boundaries. Verify company branding and previous invoice workflows.
3. Apply migrations in order before production frontend only after explicit release approval. Old Phases 1–4 UI still operates against additive schema but does not understand the cashbook. Do not remove ledger/evidence during rollback: use forward fixes or an approved compatible frontend while preserving data, and restrict operations not supported by the rollback UI.
4. No merge/promotion/deployment or live data change is done in this increment.

### Verification
- New isolated PostgreSQL-backed migration regression checks preserve snapshots of prior invoice/payment/business rows; test canonical allocation, owner access, input validation, retries, transfers, statement correction, receipt void and private file policy protections even with simulated broader legacy policies.
- New calculation tests cover exact cents, opening carry-forward, date filtering, allocation without double counting, excluded owner flows/transfers, voids, statement differences and CSV formula safety.
- Mocked Chromium suite exercises real UI workflows with synthetic accounts, receipts and expense documents. Earlier suites retain Phase 1–4 assertions with empty cashbook mocks.
- Refer to draft PR for recorded test run results. Hosted Supabase/Storage, real statement correctness, concurrent session/load and real business UAT remain release gates.
