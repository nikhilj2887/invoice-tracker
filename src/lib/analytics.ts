import { supabase, type Currency } from './supabase';
import { effectiveStatus, localDateKey } from './invoiceUtils';
import { fromMinorUnits, toMinorUnits } from './money';

export interface InvoiceSummary {
  id: string;
  invoice_number: string;
  client_id: string | null;
  client: { id: string; name: string } | null;
  invoice_date: string;
  due_date: string;
  created_at: string | null;
  total: number;
  currency: Currency;
  status: 'Paid' | 'Pending' | 'Overdue';
  recorded_payment_total?: number;
  payment_legacy_paid?: boolean | null;
}

/** One narrow paginated read instead of five overlapping full-table reads.
 * Explicit pages avoid the default API row limit hiding older invoices. */
export async function loadDashboardInvoices(): Promise<InvoiceSummary[]> {
  const invoices: InvoiceSummary[] = [];
  for (let offset = 0; ; offset += 200) {
    const { data, error } = await supabase.from('invoices')
      .select('id, invoice_number, client_id, client:clients(id,name), invoice_date, due_date, created_at, total, currency, status, recorded_payment_total, payment_legacy_paid')
      .order('created_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false })
      .range(offset, offset + 199);
    if (error) throw error;
    invoices.push(...(data as unknown as InvoiceSummary[]));
    if (data.length < 200) break;
  }
  return invoices;
}

export function summarizeDashboard(invoices: InvoiceSummary[], currency: Currency, today = localDateKey()) {
  const stats = { totalInvoices: invoices.length, paidInvoices: 0, pendingInvoices: 0,
    overdueInvoices: 0, totalRevenue: 0, monthlyRevenue: 0, averageInvoiceValue: 0 };
  let paidInCurrency = 0;
  let total = 0n, currentMonthTotal = 0n;
  const monthTotals = new Map<string, bigint>();
  const clientTotals = new Map<string, { name: string; amount: bigint }>();
  const currentMonth = today.slice(0, 7);
  const [year, month] = currentMonth.split('-').map(Number);
  // Six calendar months (including current month), not six arbitrary months.
  for (let i = 5; i >= 0; i--) monthTotals.set(localDateKey(new Date(year, month - 1 - i, 1)).slice(0, 7), 0n);

  for (const invoice of invoices) {
    const status = effectiveStatus(invoice.due_date, invoice.status, today);
    if (status === 'Paid') stats.paidInvoices++;
    else if (status === 'Overdue') stats.overdueInvoices++;
    else stats.pendingInvoices++;
    if (status !== 'Paid' || invoice.currency !== currency) continue;
    const amount = toMinorUnits(invoice.total);
    paidInCurrency++;
    total += amount;
    const monthKey = invoice.invoice_date.slice(0, 7);
    if (monthKey === currentMonth) currentMonthTotal += amount;
    if (monthTotals.has(monthKey)) monthTotals.set(monthKey, monthTotals.get(monthKey)! + amount);
    const key = invoice.client_id ?? 'unknown';
    const entry = clientTotals.get(key) ?? { name: invoice.client?.name ?? 'Unknown client', amount: 0n };
    entry.amount += amount;
    clientTotals.set(key, entry);
  }
  stats.totalRevenue = fromMinorUnits(total);
  stats.monthlyRevenue = fromMinorUnits(currentMonthTotal);
  stats.averageInvoiceValue = paidInCurrency ? fromMinorUnits((total * 2n + BigInt(paidInCurrency)) / (BigInt(paidInCurrency) * 2n)) : 0;
  return {
    stats,
    monthlyRevenue: [...monthTotals].map(([month, revenue]) => ({ month, revenue: fromMinorUnits(revenue) })),
    statusDistribution: [
      { name: 'Paid', value: stats.paidInvoices, color: '#10b981' },
      { name: 'Pending', value: stats.pendingInvoices, color: '#f59e0b' },
      { name: 'Overdue', value: stats.overdueInvoices, color: '#ef4444' },
    ],
    topClients: [...clientTotals.values()].sort((a, b) => b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0)
      .slice(0, 5).map(({ name, amount }) => ({ name, revenue: fromMinorUnits(amount) })),
    recentInvoices: invoices.slice(0, 5).map(i => ({ ...i, status: effectiveStatus(i.due_date, i.status, today) })),
  };
}
