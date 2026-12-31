import { Banknote, CalendarClock } from 'lucide-react';
import type { ReceiptSummary } from '../lib/payments';
import type { InvoiceSummary } from '../lib/analytics';
import type { DateRange } from '../lib/dashboardMetrics';
import { receiptMetrics } from '../lib/receiptMetrics';
import { formatCurrency, formatDateShort } from '../lib/invoiceUtils';
import type { Currency } from '../lib/currencies';
import Button from './Button';

interface Props {
  receipts: ReceiptSummary[];
  invoices: InvoiceSummary[];
  range: DateRange;
  client: string;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onViewInvoice: (id:string)=>void;
}
const inr = (n:number)=>formatCurrency(n,'INR');

export default function CollectionsPanel({receipts,invoices,range,client,loading,error,onRetry,onViewInvoice}:Props){
  const m=receiptMetrics(receipts,invoices,range,client);
  const period=range.start?`${formatDateShort(range.start)} – ${formatDateShort(range.end)}`:'All receipt dates';
  const largest=Math.max(1,...m.months.map(r=>r.credit));
  return <section className="dashboard-panel" aria-label="Actual INR collections">
    <div className="panel-heading">
      <div><h2 className="flex gap-2 items-center"><Banknote size={20} className="text-teal-700"/> Actual INR collections</h2><p>Receipt date · {period} · All invoice currencies, selected client</p></div>
      <span className="text-xs text-teal-700 bg-teal-50 rounded-full px-3 py-1.5 font-semibold inline-flex items-center gap-1.5"><CalendarClock size={14}/> Actual receipts</span>
    </div>
    {loading?<p role="status" className="text-slate-500 py-3">Loading recorded receipts…</p>:error?<div role="alert" className="text-red-700 space-y-3"><p>{error}</p><Button variant="secondary" onClick={onRetry}>Retry collections</Button></div>:<>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl bg-teal-50 border border-teal-200 p-4 min-w-0"><p className="text-xs text-teal-800 font-medium">Actual INR credited</p><strong className="block mt-2 text-2xl sm:text-3xl font-bold text-teal-900 break-words">{inr(m.received)}</strong><p className="text-xs text-teal-700 mt-1">{m.count} recorded receipt{m.count===1?'':'s'}</p></div>
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 min-w-0"><p className="text-xs text-slate-600">Recorded bank charges</p><strong className="block mt-2 text-xl font-semibold break-words">{inr(m.charges)}</strong><p className="text-xs text-slate-600 mt-1">Not deducted again from actual credit</p></div>
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 min-w-0"><p className="text-xs text-slate-600">Recorded other deductions</p><strong className="block mt-2 text-xl font-semibold break-words">{inr(m.deductions)}</strong><p className="text-xs text-slate-600 mt-1">Separate settlement information</p></div>
      </div>
      {m.count===0?<p className="empty-state mt-3">No actual receipts recorded for this selection. Previously marked-paid invoices are not assumed to be bank credits.</p>:<div className="grid grid-cols-1 xl:grid-cols-2 gap-4 mt-5">
        <div className="min-w-0"><h3 className="text-sm font-semibold mb-3">Monthly INR collections</h3><div className="space-y-3 max-h-72 overflow-y-auto pr-1">{m.months.map(r=><div key={r.month} className="min-w-0"><div className="flex justify-between gap-2 text-xs text-slate-600 mb-1"><span>{r.month}</span><strong className="text-slate-800">{inr(r.credit)}</strong></div><div className="h-2 bg-slate-100 rounded-full overflow-hidden"><div className="h-full bg-teal-600 rounded-full" style={{width:`${r.credit/largest*100}%`}}/></div></div>)}</div></div>
        <div className="min-w-0"><h3 className="text-sm font-semibold mb-3">Recent receipts</h3><div className="space-y-2">{m.recent.map(r=><button key={r.id} disabled={!r.invoice} onClick={()=>onViewInvoice(r.invoice_id)} className="w-full text-left flex justify-between gap-2 p-3 rounded-lg bg-slate-50 hover:bg-teal-50 border border-slate-200 min-w-0"><div className="min-w-0"><strong className="text-sm break-words block">{r.invoice?.invoice_number??'Invoice unavailable'}</strong><span className="text-xs text-slate-500 break-words">{r.invoice?.client?.name??'Unknown client'} · {formatDateShort(r.receipt_date)}</span></div><strong className="text-sm text-teal-800 shrink-0">{inr(r.received_inr)}</strong></button>)}</div></div>
        <div className="min-w-0"><h3 className="text-sm font-semibold mb-2">Collections by client</h3><div className="table-scroll"><table className="finance-table"><thead><tr><th>Client</th><th>Receipts</th><th>Actual INR</th></tr></thead><tbody>{m.clients.map(c=><tr key={c.id}><td className="whitespace-normal">{c.name}</td><td>{c.count}</td><td>{inr(c.credit)}</td></tr>)}</tbody></table></div></div>
        <div className="min-w-0"><h3 className="text-sm font-semibold mb-2">Settlement by original currency</h3><div className="table-scroll"><table className="finance-table"><thead><tr><th>Currency</th><th>Amount settled</th><th>Actual INR</th></tr></thead><tbody>{m.currencies.map(c=><tr key={c.currency}><td>{c.currency}</td><td>{formatCurrency(c.applied,c.currency as Currency)}</td><td>{inr(c.credit)}</td></tr>)}</tbody></table></div></div>
      </div>}
      <p className="text-xs text-slate-500 mt-4">Only non-voided manually recorded receipts are counted. This is recorded cash inflow, not net profit, verified bank balance or foreign-exchange conversion.</p>
    </>}
  </section>;
}
