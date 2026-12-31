# RapidNest Finance Tracker

A single-owner invoice and finance tracking web application. The V2 feature branch is for review; production release requires the documented preflight. Built with React, TypeScript, TailwindCSS, and Supabase.

## Features

- **Dashboard Analytics** - View currency-specific billed, marked-paid, outstanding and overdue totals; track actual INR bank credits by receipt date, and filter by period and client.
- **Invoice Management** - Create, edit, duplicate and manage professional invoices with automatic numbering
- **Client Management** - Store and manage client information
- **PDF Generation** - Directly download branded Modern or Classic invoice PDFs, or use browser printing
- **Payment Realization** - Record full or partial receipts with exact manually entered INR credit, bank charges, deductions and effective net realization rate.
- **Status Tracking** - Automatic detection of overdue invoices and remaining balances
- **Search & Filter** - Easily find invoices by client name, invoice number, or status
- **Billing Analytics** - View original-currency billing trends, aging, upcoming due invoices and top clients. Paid invoice values are not actual bank receipts.

## Tech Stack

- **Frontend**: React 18 + TypeScript + Vite
- **Styling**: TailwindCSS
- **Database**: Supabase (PostgreSQL)
- **Icons**: Lucide React
- **PDF Generation**: jsPDF / AutoTable plus browser-based print functionality

## Database Schema

### Clients Table
- `id` - UUID primary key
- `name` - Client name
- `email` - Client email
- `address` - Client address
- `phone` - Client phone number
- `created_at` - Record creation timestamp

### Invoices Table
- `id` - UUID primary key
- `invoice_number` - Auto-generated (format: INV-YYYY-001)
- `client_id` - Foreign key to clients
- `invoice_date` - Invoice creation date
- `due_date` - Payment due date
- `subtotal` - Sum of line items
- `tax` - Tax amount
- `total` - Total amount (subtotal + tax)
- `status` - Payment status (Paid, Pending, Overdue)
- `payment_method` - How payment was received
- `notes` - Additional notes
- `created_at` - Record creation timestamp

### Invoice Items Table
- `id` - UUID primary key
- `invoice_id` - Foreign key to invoices
- `description` - Item description
- `quantity` - Quantity
- `price` - Unit price
- `total` - Line item total

## Getting Started

### Prerequisites

- Node.js 22.12+ (or Node.js 20.19+) and npm; Node 24 was used for Phase 1 validation
- A Supabase account and project

### Installation

1. Clone this repository
2. Install dependencies:
   ```bash
   npm install
   ```

3. Set up your environment variables:
   - Copy `.env` and add your Supabase credentials:
     ```
     VITE_SUPABASE_URL=your_supabase_url
     VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
     ```

4. Apply repository migrations only to an isolated development/test project. See [Phase 1 release notes](docs/PHASE_1.md) for the required production preflight and backup/rollback process.

5. (Optional, isolated test project only) Load sample data:
   - Open your Supabase project dashboard
   - Go to SQL Editor
   - Copy and paste the contents of `sample-data.sql`
   - Run the query

6. Start the development server:
   ```bash
   npm run dev
   ```

## Customization

### Company Branding

To customize your company information on invoices, edit the following files:

1. **Invoice Detail Page** (`src/pages/InvoiceDetail.tsx`):
   - Update company name, address, and contact information in the header section

2. **PDF Generator** (`src/lib/pdfGenerator.ts`):
   - Update company details in the `company-details` section
   - Modify colors by changing the gradient values
   - Adjust styling to match your brand

### Tax Rate

The default tax rate is 0%. To set a different default:
- Edit `src/pages/CreateInvoice.tsx`
- Modify the initial state: `const [taxRate, setTaxRate] = useState(0);`
- Change `0` to your desired default percentage (e.g., `8.5` for 8.5%)

### Invoice Number Format

To change the invoice number format:
- Edit `src/lib/invoiceUtils.ts`
- Invoice numbering is allocated transactionally by the database INSERT trigger in the Phase 1 migration. Do not change historical numbers.
- Current format: `INV-YYYY-001`

## Usage Guide

### Creating an Invoice

1. Navigate to "Create Invoice"
2. Select a client or create a new one
3. Set invoice and due dates
4. Add line items with descriptions, quantities, and prices
5. Set tax rate if applicable
6. Add any notes
7. Click "Create Invoice"

### Managing Clients

1. Navigate to "Clients"
2. Click "Add Client" to create a new client
3. Click the edit icon to update client information
4. Archive a client to hide it from future billing without deleting any historical invoices. Archived clients can be restored.

### Viewing Invoice Details

1. Navigate to "Invoices"
2. Click "View" on any invoice
3. From the detail page you can:
   - Download the invoice as a PDF
   - Record full or partial payments and exact bank credits, or mark an untracked invoice as paid (without recording cash)
   - Duplicate the invoice into a new draft
   - View all line items and calculations

### Downloading PDFs

1. Open any invoice detail page
2. Choose Modern or Classic and click "Download PDF" for a direct PDF file
3. Alternatively use "Print / Save PDF" to open the browser print view

## Deployment

### Deploy to Vercel

1. Push your code to a Git repository (GitHub, GitLab, or Bitbucket)

2. Visit [vercel.com](https://vercel.com) and sign in

3. Click "Add New Project" and import your repository

4. Configure your environment variables:
   - Add `VITE_SUPABASE_URL`
   - Add `VITE_SUPABASE_ANON_KEY`

5. Deploy

Your application will be available at a Vercel URL (e.g., `your-app.vercel.app`)

### Deploy to Netlify

1. Push your code to a Git repository

2. Visit [netlify.com](https://netlify.com) and sign in

3. Click "Add new site" and import your repository

4. Configure build settings:
   - Build command: `npm run build`
   - Publish directory: `dist`

5. Add environment variables:
   - Add `VITE_SUPABASE_URL`
   - Add `VITE_SUPABASE_ANON_KEY`

6. Deploy

## Security Notes

This is a single-user finance application with Supabase authentication and ownership-scoped Row Level Security. The initial historical migration allowed public access, but the subsequent authentication migration replaces those policies. Verify deployed policies before release. Do not expose service-role keys in the frontend. See [Phase 1 release notes](docs/PHASE_1.md) for migration and deployment gates.

## Project Structure

```
src/
├── components/       # Reusable UI components
│   ├── Button.tsx
│   ├── Input.tsx
│   ├── Layout.tsx
│   ├── Modal.tsx
│   ├── Select.tsx
│   ├── StatsCard.tsx
│   └── StatusBadge.tsx
├── lib/             # Utilities and configurations
│   ├── analytics.ts     # Analytics calculations
│   ├── invoiceUtils.ts  # Invoice helper functions
│   ├── pdfGenerator.ts  # PDF generation
│   └── supabase.ts      # Supabase client & types
├── pages/           # Main application pages
│   ├── ClientManagement.tsx
│   ├── CreateInvoice.tsx
│   ├── Dashboard.tsx
│   ├── InvoiceDetail.tsx
│   └── InvoiceList.tsx
├── App.tsx          # Main app with routing
└── main.tsx         # Application entry point
```

## Scripts

- `npm run dev` - Start development server
- `npm run build` - Build for production
- `npm run preview` - Preview production build
- `npm run lint` - Run ESLint

## Support

For issues or questions:
1. Check the database schema in Supabase
2. Review the browser console for errors
3. Ensure environment variables are set correctly

## License

MIT License - feel free to use this for your business!

## Acknowledgments

Built with modern web technologies:
- React & TypeScript for type-safe development
- TailwindCSS for beautiful, responsive design
- Supabase for instant backend and database
- Vite for lightning-fast development

## Phase 1 validation

Run `npm ci`, `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. The database tests use an embedded, seeded PostgreSQL engine (PGlite), never a live Supabase project. For the optional mock browser smoke test, install Chromium using `npx playwright install chromium` and run `npm run test:browser`. See [Phase 1 notes](docs/PHASE_1.md).

## Phase 2 — Responsive workspace and dashboard

See [Phase 2 notes](docs/PHASE_2.md) for financial definitions, responsive navigation, test results and deferred payment/expense functionality. Run both `npm run test:browser` and `npm run test:browser:phase2` after installing Chromium. No database migration was added in Phase 2; the Phase 1 release gate still applies.

## Combined original Phases 3 & 4 — Smart invoicing and payment realization

See [implementation and release notes](docs/PHASE_34.md) for receipt semantics, backward-compatible migration, safeguards, known limitations and UAT requirements. Run all three browser smoke suites, including `npm run test:browser:phase34`; first install Chromium. Apply migrations only to isolated environments until explicit release approval. The new frontend requires the Phase 1 and Phase 3/4 migrations; no estimated FX or cash backfill. Expense and bank account tracking are implemented in the combined original Phases 5 & 6 below.

## Combined original Phases 5 & 6 — Expenses and company cashbook

See [implementation and release notes](docs/PHASE_56.md). Record actual INR expense payments, private supporting receipts, bank/cash opening balances, manual non-invoice flows, transfers, invoice receipt allocations and statement balance checkpoints. Company-wide cash flow is actual receipts plus other business income less expenses (not accounting profit). No live bank connection or automated import. Run all four smoke suites including `npm run test:browser:phase56`. Apply the additive schema only to an isolated test environment until approved.
