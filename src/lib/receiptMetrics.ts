import type { InvoiceSummary } from './analytics';
import type { ReceiptSummary } from './payments';
import { ALL_CLIENTS, UNKNOWN_CLIENT, validDateKey, type DateRange } from './dashboardMetrics';
import { toMinorUnits, fromMinorUnits } from './money';

export function indiaDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year', 'month', 'day'].map(key => parts.find(p => p.type === key)?.value).join('-');
}

export function availableReceiptMinor(invoice: Pick<InvoiceSummary, 'total' | 'recorded_payment_total'>) {
  const n = toMinorUnits(invoice.total) - toMinorUnits(invoice.recorded_payment_total ?? 0);
  return n > 0n ? n : 0n;
}
export function netRate(payment: Pick<ReceiptSummary, 'amount_applied' | 'received_inr'>) {
  return payment.amount_applied > 0 ? Number(payment.received_inr) / Number(payment.amount_applied) : 0;
}
export interface ReceiptForm {
  amount: string; credit: string; charges: string; deductions: string;
  date: string; reference: string; method: string; notes: string;
}
const parse = (value: string) => {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) throw new Error('Use non-negative amounts with at most two decimal places.');
  return toMinorUnits(value.trim());
};
export function validateReceipt(form: ReceiptForm, invoice: Pick<InvoiceSummary,'currency'|'total'|'recorded_payment_total'>, today = indiaDateKey()) {
  const amount = parse(form.amount), credit = parse(form.credit), charges = parse(form.charges || '0'), deductions = parse(form.deductions || '0');
  const maximum = 99999999999999n;
  if (amount <= 0n || amount > availableReceiptMinor(invoice)) throw new Error('Enter a settlement amount greater than zero and no more than the available invoice amount.');
  if (credit <= 0n || [credit, charges, deductions].some(n => n > maximum)) throw new Error('Enter a positive INR credit and amounts within the supported limit.');
  if (invoice.currency === 'INR' && credit + charges + deductions !== amount) throw new Error('For INR invoices, actual credit plus charges and deductions must equal the amount settled.');
  if (!validDateKey(form.date) || form.date < '1900-01-01' || form.date > today) throw new Error('Enter a valid actual receipt date, no later than today in India.');
  if (!['Bank transfer','Cash','Card','Other'].includes(form.method) || form.reference.length > 200 || form.notes.length > 2000) throw new Error('Check the method, reference and notes.');
  return { amount: fromMinorUnits(amount), credit: fromMinorUnits(credit), charges: fromMinorUnits(charges), deductions: fromMinorUnits(deductions) };
}

export function receiptMetrics(receipts: ReceiptSummary[], invoices: InvoiceSummary[], range: DateRange, client: string) {
  const byId = new Map(invoices.map(i => [i.id, i]));
  let received = 0n, charges = 0n, deductions = 0n;
  const months = new Map<string, { credit: bigint; count: number }>();
  const clients = new Map<string, { name: string; credit: bigint; count: number }>();
  const currencies = new Map<string, { applied: bigint; credit: bigint; count: number }>();
  const selected = receipts.filter(p => !p.voided_at && (!range.start || p.receipt_date >= range.start) && (!range.end || p.receipt_date <= range.end)
    && (client === ALL_CLIENTS || (byId.get(p.invoice_id)?.client_id ?? UNKNOWN_CLIENT) === client));
  for (const p of selected) {
    const credit = toMinorUnits(p.received_inr);
    received += credit; charges += toMinorUnits(p.bank_charges_inr); deductions += toMinorUnits(p.deductions_inr);
    const month = p.receipt_date.slice(0,7);
    const m = months.get(month) ?? { credit: 0n, count: 0 }; m.credit += credit; m.count++; months.set(month,m);
    const invoice = byId.get(p.invoice_id);
    const key = invoice?.client_id ?? UNKNOWN_CLIENT;
    const c = clients.get(key) ?? { name: invoice?.client?.name ?? 'Unknown client', credit: 0n, count: 0 };
    c.credit += credit; c.count++; clients.set(key,c);
    const u = currencies.get(p.currency) ?? { applied: 0n, credit: 0n, count: 0 };
    u.applied += toMinorUnits(p.amount_applied); u.credit += credit; u.count++; currencies.set(p.currency,u);
  }
  return { count: selected.length, received: fromMinorUnits(received), charges: fromMinorUnits(charges), deductions: fromMinorUnits(deductions),
    months: [...months].sort(([a],[b])=>a.localeCompare(b)).map(([month,m])=>({ month, credit: fromMinorUnits(m.credit), count:m.count })),
    clients: [...clients].sort((a,b)=>b[1].credit>a[1].credit?1:b[1].credit<a[1].credit?-1:a[0].localeCompare(b[0])).map(([id,c])=>({id,name:c.name,credit:fromMinorUnits(c.credit),count:c.count})),
    currencies: [...currencies].sort(([a],[b])=>a.localeCompare(b)).map(([currency,u])=>({currency,applied:fromMinorUnits(u.applied),credit:fromMinorUnits(u.credit),count:u.count})),
    recent: [...selected].sort((a,b)=>b.receipt_date.localeCompare(a.receipt_date)||b.id.localeCompare(a.id)).slice(0,5).map(p=>({...p,invoice:byId.get(p.invoice_id)})),
  };
}
