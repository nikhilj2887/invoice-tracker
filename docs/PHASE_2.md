# Phase 2 — Responsive finance workspace and dashboard

Repo: RapidNest Invoice Tracker. Branch: `feature/finance-tracker-v2`.
Phase 1 baseline: `6a1cf1c10bd255cd0568b97e4221be3d63e08a99`.
This is an incremental frontend release on the existing draft PR. Do not merge
or deploy to production. No production records, migrations, hosting settings,
secrets or database configuration were changed by Phase 2.

## Delivered

- RapidNest Finance Tracker workspace branding with a navy/teal desktop sidebar,
  persistent collapse preference, mobile navigation drawer (native dialog with
  Escape and focus return), responsive header, and a skip-to-content link.
- Dashboard, Invoices, Create Invoice, Clients and Settings remain available.
  Dashboard invoice rows link directly to the existing detail screen. Forms,
  action rows, financial tables, status pills and modal dialogs use shared
  responsive controls; mobile tables scroll inside their panels, not the page.
  Company PDF template and stored branding assets are unchanged.
- Dashboard begins with the current calendar month. INR is selected if present
  anywhere in the loaded invoice data, otherwise the first available currency
  (alphabetical), or INR when there are no invoices. The user can select any
  supported currency or click a currency breakdown row to drill into it.
- Filters: current calendar month, current calendar quarter, Indian financial
  year (1 April–31 March), all time, inclusive custom invoice-date range, and
  client ID. Invalid custom ranges do not show financial totals. All dates and
  due-date comparisons follow the browser's local calendar.
- Four KPI cards, billing trend with exact accessible table values, invoice
  status count and amounts, per-currency summary, receivables aging, top five
  clients by marked-paid invoice amount, five recently created invoices and
  up to five invoices due today through the next 30 calendar days (with count).
- All KPI cards, charts, aging, client rankings and invoice lists respect the
  period, client and selected currency. Currency breakdown intentionally
  respects period and client only and lists each currency separately. Clicking
  “All invoices” opens the unfiltered invoice management page.
- Loaded invoice data uses the Phase 1 narrow paginated query (200 rows at a
  time), rather than repeated per-filter API requests. Explicit refresh, empty
  selection, invalid range and load-error/retry states are supported. No FX API,
  new dependency, schema migration, server RPC or mandatory audit log was added.

## Financial definitions and boundaries

All displayed money is the original invoice currency including the stored
invoice tax/total; no monetary values from different currencies are added.
Arithmetic uses the existing integer minor-unit helpers. Dates refer to
**invoice date**, not collection date.

| Metric | Meaning |
| --- | --- |
| Total invoiced | Sum of invoice totals for the selection, regardless of status |
| Marked paid | Sum of currently Paid invoices for the selection; NOT bank receipts |
| Outstanding | Sum of unpaid invoices, including overdue |
| Overdue | Unpaid subset with due date strictly before today |
| Pending | Unpaid with due date today or later; old stored Overdue statuses are recalculated |
| Aging | Unpaid amounts grouped by days past due: not overdue, 1–30, 31–60, 61–90, 91+ |
| Upcoming | Pending invoices due today through 30 days from today, within filters |
| Billing trend | Creation/billing amounts by invoice date, grouped by month for up to 12 months, calendar quarter for up to 36 months, otherwise year; exceptionally long ranges (over 12 years) show periods containing invoices |

“Marked paid” reflects the status at viewing time, not the historical status
as of the selected period end. Phase 1 does not store actual receipt dates or
INR settlement amounts; a DKK invoice marked Paid is not evidence of a
specific INR credit. No bank balance, income conversion, expense, cash flow,
net profit or tax determination is fabricated. The dashboard uses local
dates as in Phase 1. Refresh to update data changed in another session.

Future phases:
- Phase 3 — invoice workflow and PDF enhancements.
- Phase 4 — manually enter exact INR received from client (and receipt date),
  so monthly actual collections can be presented accurately, without automatic
  currency conversion or estimated historical settlements.
- Phase 5 — company expense register.
- Phase 6 — company bank accounts and reconciliation.
- Later phases — recurring contracts/invoices, email, reports, UAT/release.
Only live modules are shown in navigation; no inert future module links.

## Regression and verification

Reproduce on Node 22.12+ (or 20.19+); validation used Node 24.

```sh
npm ci
npm run typecheck
npm run lint
npm test
# Isolated build; substitute UAT-only environment vars in real UAT:
VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_ANON_KEY=mock-anon-key npm run build
npx playwright install chromium
npm run test:browser
npm run test:browser:phase2
npm audit
```

Both browser tests run against local Vite with entirely mocked auth and
REST endpoints; external requests are blocked. Set
`PLAYWRIGHT_CHROMIUM_EXECUTABLE` to an existing executable when needed.
Optional `PHASE2_SCREENSHOT_DIR` writes synthetic-data screenshots locally.

- Phase 1: 16 original automated tests unchanged, including embedded seeded
  PostgreSQL migration historical data preservation, RLS/ownership, DKK and
  numbering, idempotent retry, stale edits, atomic rollback, client
  archive/restore, server pagination and PDF escaping; original browser smoke.
- Phase 2: 8 added automated tests for period boundaries, custom validation,
  exact mixed-currency isolation, stable client IDs, aging/status boundaries,
  upcoming dates, trend grouping/signed values and zero/empty state.
- Browser: mock 205 invoices across INR, DKK and USD exercise pagination and
  filters without additional reads, selected totals, invalid date range,
  drill-down, desktop collapse, responsive dashboard at 320/390/768/1440px,
  mobile drawer and Escape focus return, mobile invoice/detail/client/settings
  screens, modal dismissal, mark-paid update and dashboard refresh, load
  failure/retry. Synthetic screenshots inspected, not committed.
- TypeScript, ESLint, production bundle build with mock variables, both
  Chromium smoke suites and npm audit (zero known advisories at run time).
- The production schema, auth, real storage, company branding, data balances,
  actual settlements and multi-session concurrency were not verified.
  PGlite and browser fixtures are not a real Supabase UAT environment.

## Release gate

Existing [Phase 1 migration, backup, rollback and real Supabase UAT gates](PHASE_1.md)
remain mandatory. The Phase 1 migration must be present in the isolated UAT
database before using the feature-branch frontend. Reconcile invoice counts and
totals by currency against the UAT database, confirm roles/RLS, exercise
actual authentication and PDF/branding, and verify date/locale behavior.
The existing Git integration may generate a non-production branch preview;
do not treat it as production or as permission to use a real production database.
No production deployment or merge is authorized.
