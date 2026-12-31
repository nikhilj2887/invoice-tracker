import type { InvoiceSummary } from './analytics';
import type { Currency } from './currencies';
import { effectiveStatus, localDateKey } from './invoiceUtils';
import { fromMinorUnits, toMinorUnits } from './money';

export type Period = 'month' | 'quarter' | 'fy' | 'all' | 'custom';
export type DateRange = { start: string; end: string };
export const ALL_CLIENTS = '__all__';
export const UNKNOWN_CLIENT = '__unknown__';
const dateKey = (year: number, month: number, day = 1) => localDateKey(new Date(year, month - 1, day));

export function validDateKey(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00Z'))
    && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
}

export function periodRange(period: Period, today: string, custom: DateRange): DateRange | null {
  const [year, month] = today.split('-').map(Number);
  if (period === 'all') return { start: '', end: '' };
  if (period === 'custom') return validDateKey(custom.start) && validDateKey(custom.end) && custom.start <= custom.end ? custom : null;
  if (period === 'fy') {
    const fy = month >= 4 ? year : year - 1;
    return { start: dateKey(fy, 4), end: dateKey(fy + 1, 4, 0) };
  }
  const startMonth = period === 'quarter' ? Math.floor((month - 1) / 3) * 3 + 1 : month;
  return { start: dateKey(year, startMonth), end: dateKey(year, startMonth + (period === 'quarter' ? 3 : 1), 0) };
}

export function dashboardClients(invoices: InvoiceSummary[]) {
  const clients = new Map<string, string>();
  for (const invoice of invoices) clients.set(invoice.client_id ?? UNKNOWN_CLIENT, invoice.client?.name ?? 'Unknown client');
  return [...clients].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));
}

export function filterDashboard(invoices: InvoiceSummary[], range: DateRange, client: string) {
  return invoices.filter(i => (!range.start || i.invoice_date >= range.start) && (!range.end || i.invoice_date <= range.end)
    && (client === ALL_CLIENTS || (i.client_id ?? UNKNOWN_CLIENT) === client));
}

const amount = (minor: bigint) => fromMinorUnits(minor);
const emptyTotals = () => ({ billed: 0n, paid: 0n, applied: 0n, outstanding: 0n, overdue: 0n, count: 0, paidCount: 0, pendingCount: 0, overdueCount: 0 });
type MinorTotals = ReturnType<typeof emptyTotals>;
function addInvoice(t: MinorTotals, value: bigint, status: InvoiceSummary['status'], applied = 0n) {
  t.count++; t.billed += value; t.applied += applied;
  const remaining = value - applied;
  if (status === 'Paid') { t.paid += value; t.paidCount++; }
  else {
    t.outstanding += remaining;
    if (status === 'Overdue') { t.overdue += remaining; t.overdueCount++; }
    else t.pendingCount++;
  }
}
function displayTotals(t: MinorTotals) {
  return { ...t, billed: amount(t.billed), paid: amount(t.paid), applied: amount(t.applied), outstanding: amount(t.outstanding), pending: amount(t.outstanding - t.overdue), overdue: amount(t.overdue) };
}
export function currencyBreakdown(invoices: InvoiceSummary[], today: string) {
  const rows = new Map<Currency, MinorTotals>();
  for (const i of invoices) {
    const t = rows.get(i.currency) ?? emptyTotals();
    addInvoice(t, toMinorUnits(i.total), effectiveStatus(i.due_date, i.status, today), toMinorUnits(i.recorded_payment_total ?? 0));
    rows.set(i.currency, t);
  }
  return [...rows].sort(([a], [b]) => a.localeCompare(b)).map(([currency, t]) => ({ currency, ...displayTotals(t) }));
}

function dayDifference(later: string, earlier: string) {
  return (Date.parse(later + 'T00:00:00Z') - Date.parse(earlier + 'T00:00:00Z')) / 86400000;
}

const monthIndex = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1;
export function invoiceTrend(invoices: InvoiceSummary[], range: DateRange) {
  const dates = invoices.map(i => i.invoice_date).sort();
  const start = range.start || dates[0];
  const end = range.end || dates[dates.length - 1];
  if (!start || !end) return { grouping: 'month', rows: [] };
  const first = monthIndex(start), last = monthIndex(end);
  const span = last - first + 1;
  const step = span <= 12 ? 1 : span <= 36 ? 3 : 12;
  const grouping = step === 1 ? 'month' : step === 3 ? 'quarter' : 'year';
  const keyFor = (m: number) => Math.floor(m / step) * step;
  const values = new Map<number, { billed: bigint; paid: bigint }>();
  // For unusually long histories, retain actual non-empty periods instead of thousands of zero rows.
  if (span <= 144) {
    for (let m = keyFor(first); m <= last; m += step) values.set(m, { billed: 0n, paid: 0n });
  }
  for (const i of invoices) {
    const key = keyFor(monthIndex(i.invoice_date));
    const v = values.get(key) ?? { billed: 0n, paid: 0n };
    const n = toMinorUnits(i.total); v.billed += n;
    if (i.status === 'Paid') v.paid += n;
    values.set(key, v);
  }
  const rows = [...values].sort(([a], [b]) => a - b).map(([m, v]) => {
    const y = Math.floor(m / 12), month = m % 12;
    const label = step === 12 ? String(y) : step === 3 ? `Q${Math.floor(month / 3) + 1} ${y}`
      : new Date(y, month, 1).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
    return { label, billed: amount(v.billed), paid: amount(v.paid) };
  });
  return { grouping, rows };
}

export function dashboardMetrics(invoices: InvoiceSummary[], currency: Currency, range: DateRange, today: string) {
  const selected = invoices.filter(i => i.currency === currency).map(i => ({ ...i, status: effectiveStatus(i.due_date, i.status, today) }));
  const totals = emptyTotals();
  const aging = ['Not overdue', '1–30 days', '31–60 days', '61–90 days', '91+ days'].map(label => ({ label, amount: 0n, count: 0 }));
  const clients = new Map<string, { name: string; paid: bigint }>();
  const clientSummary = new Map<string, { name: string; totals: MinorTotals }>();
  for (const i of selected) {
    const value = toMinorUnits(i.total);
    const applied = toMinorUnits(i.recorded_payment_total ?? 0);
    addInvoice(totals, value, i.status, applied);
    const clientKey = i.client_id ?? UNKNOWN_CLIENT;
    const entry = clientSummary.get(clientKey) ?? { name: i.client?.name ?? 'Unknown client', totals: emptyTotals() };
    addInvoice(entry.totals, value, i.status, applied); clientSummary.set(clientKey, entry);
    if (i.status === 'Paid') {
      const key = i.client_id ?? UNKNOWN_CLIENT;
      const entry = clients.get(key) ?? { name: i.client?.name ?? 'Unknown client', paid: 0n };
      entry.paid += value; clients.set(key, entry);
    } else {
      const days = dayDifference(today, i.due_date);
      const bucket = aging[days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4];
      bucket.amount += value - applied; bucket.count++;
    }
  }
  const upcoming = selected.filter(i => i.status === 'Pending' && dayDifference(i.due_date, today) >= 0 && dayDifference(i.due_date, today) <= 30)
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id.localeCompare(b.id));
  const recent = [...selected].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || b.invoice_date.localeCompare(a.invoice_date) || b.id.localeCompare(a.id)).slice(0, 5);
  return {
    ...displayTotals(totals), clientSummary: [...clientSummary].sort((a,b)=>a[1].name.localeCompare(b[1].name)).map(([id,c])=>({id,name:c.name,...displayTotals(c.totals)})), trend: invoiceTrend(selected, range),
    aging: aging.map(b => ({ ...b, amount: amount(b.amount) })),
    topClients: [...clients].sort((a, b) => b[1].paid > a[1].paid ? 1 : b[1].paid < a[1].paid ? -1 : a[0].localeCompare(b[0]))
      .slice(0, 5).map(([id, c]) => ({ id, name: c.name, paid: amount(c.paid) })),
    recent, upcoming: upcoming.slice(0, 5), upcomingCount: upcoming.length,
  };
}
