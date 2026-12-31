import { useEffect, useRef, useState } from 'react';
import { Banknote, Plus, RefreshCw, Undo2 } from 'lucide-react';
import { supabase, type InvoiceWithDetails, type InvoicePayment } from '../lib/supabase';
import { loadInvoicePayments } from '../lib/payments';
import { availableReceiptMinor, indiaDateKey, netRate, validateReceipt, type ReceiptForm } from '../lib/receiptMetrics';
import { fromMinorUnits, toMinorUnits } from '../lib/money';
import { formatCurrency, formatDate } from '../lib/invoiceUtils';
import { errorMessage } from '../lib/errors';
import Button from './Button';
import Input from './Input';
import Select from './Select';
import Modal from './Modal';

interface Props { invoice: InvoiceWithDetails; onChanged: () => void }
const inr = (n: number) => formatCurrency(n, 'INR');
const blankForm = (available: number): ReceiptForm => ({amount: available.toFixed(2), credit: '', charges: '0', deductions: '0', date: indiaDateKey(), reference: '', method: 'Bank transfer', notes: ''});

export default function InvoicePayments({ invoice, onChanged }: Props) {
  const [rows,setRows] = useState<InvoicePayment[]>([]);
  const [loading,setLoading] = useState(true);
  const [loadError,setLoadError] = useState('');
  const [revision,setRevision] = useState(0);
  const [open,setOpen] = useState(false);
  const [form,setForm] = useState<ReceiptForm>(()=>blankForm(fromMinorUnits(availableReceiptMinor(invoice))));
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const saving = useRef(false);
  const requestId = useRef<string | null>(null);
  const available = fromMinorUnits(availableReceiptMinor(invoice));
  const fmt = (n:number) => formatCurrency(n,invoice.currency);
  const active = rows.filter(r=>!r.voided_at);
  const total = (field: 'received_inr'|'bank_charges_inr'|'deductions_inr') => fromMinorUnits(active.reduce((sum,p)=>sum+toMinorUnits(p[field]),0n));
  const legacy = invoice.status==='Paid' && (invoice.payment_legacy_paid === true || invoice.payment_legacy_paid == null) && available>0;

  useEffect(()=>{
    let alive=true;setLoading(true);setLoadError('');
    loadInvoicePayments(invoice.id).then(r=>{if(alive)setRows(r);}).catch(()=>{if(alive)setLoadError('Payment history unavailable. Check that the payment migration is applied in UAT, then retry.');}).finally(()=>{if(alive)setLoading(false);});
    return ()=>{alive=false;};
  },[invoice.id,revision]);

  function update(key: keyof ReceiptForm, value: string) { setForm(old=>({...old,[key]:value})); }
  function openForm() {
    requestId.current=null;setForm(blankForm(available));setError('');setNotice('');setOpen(true);
  }
  function closeForm() {
    if (saving.current) return;
    // A previous request may have committed despite a lost response. Keep the
    // same form/request open until retried or the invoice is reloaded.
    if (requestId.current && !confirm('The previous request may have saved. Reload the invoice before recording another receipt?')) return;
    if(requestId.current){onChanged();return;}
    setOpen(false);setError('');
  }

  async function save(e:React.FormEvent) {
    e.preventDefault();if(saving.current)return;setError('');
    let amounts;
    try { amounts=validateReceipt(form,invoice); } catch(err) { setError(errorMessage(err,'Check receipt amounts.'));return; }
    saving.current=true;setBusy(true);
    if(!requestId.current)requestId.current=crypto.randomUUID();
    try {
      const {data,error:rpcError}=await supabase.rpc('record_invoice_payment',{
        p_invoice_id:invoice.id,p_amount_applied:amounts.amount,p_received_inr:amounts.credit,
        p_bank_charges_inr:amounts.charges,p_deductions_inr:amounts.deductions,p_receipt_date:form.date,
        p_reference:form.reference,p_payment_method:form.method,p_notes:form.notes,p_request_id:requestId.current,p_expected_updated_at:invoice.updated_at??null,
      });
      if(rpcError)throw rpcError;
      if(!data?.id)throw new Error('Receipt not confirmed. Retry the same request.');
      requestId.current=null;setOpen(false);onChanged();
    }catch(err){setError(errorMessage(err,'Unable to confirm payment. Retry the same receipt or reload before creating another.'));}
    finally{saving.current=false;setBusy(false);}
  }
  async function voidPayment(id:string) {
    if(saving.current||!confirm('Void this recorded receipt? It will remain in payment history but be excluded from collections and settlement totals.'))return;
    saving.current=true;setBusy(true);setNotice('');
    try {
      const {data,error:rpcError}=await supabase.rpc('void_invoice_payment',{p_payment_id:id,p_reason:''});
      if(rpcError)throw rpcError;
      if(!data?.id)throw new Error('Correction not confirmed.');
      onChanged();
    }catch(err){setNotice(errorMessage(err,'Unable to confirm correction. Reload and retry.'));}
    finally{saving.current=false;setBusy(false);}
  }

  const previewRate = Number(form.amount)>0 && Number(form.credit)>0 ? Number(form.credit)/Number(form.amount) : null;
  return <section className="dashboard-panel" aria-label="Payment realization">
    <div className="panel-heading"><div><h2 className="flex gap-2 items-center"><Banknote size={20}/> Payment realization</h2><p>Internal records · not included in client invoice PDFs</p></div>
      <Button onClick={openForm} disabled={busy||loading||!!loadError||available<=0}><Plus size={17}/> Record payment</Button>
    </div>
    {loading ? <p role="status" className="text-slate-500">Loading payment history…</p> : loadError ? <div role="alert" className="space-y-3 text-red-700"><p>{loadError}</p><Button variant="secondary" onClick={()=>setRevision(r=>r+1)}><RefreshCw size={16}/> Retry payments</Button></div> : <>
      {notice&&<p role="alert" className="text-red-700 mb-4">{notice} <button className="underline" onClick={onChanged}>Reload invoice</button></p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
        {[['Recorded settlement',fmt(Number(invoice.recorded_payment_total??0))],['Actual INR credited',inr(total('received_inr'))],['Bank charges',inr(total('bank_charges_inr'))],['Other deductions',inr(total('deductions_inr'))]].map(([label,value])=><div key={label} className="rounded-lg border border-slate-200 bg-slate-50 p-3 min-w-0"><p className="text-xs text-slate-600">{label}</p><strong className="block mt-1 font-semibold break-words">{value}</strong></div>)}
      </div>
      <div className="flex flex-wrap justify-between gap-2 text-sm mb-4"><span>Outstanding invoice balance: <strong>{fmt(invoice.status==='Paid'?0:available)}</strong></span><span>Available to record: <strong>{fmt(available)}</strong></span></div>
      {legacy&&<p className="data-note mb-4">This invoice was previously marked paid. {fmt(available)} has no recorded settlement yet. Historical bank credits are not estimated; enter actual receipts only if known. The existing Paid status is preserved.</p>}
      {!rows.length?<p className="empty-state">No actual receipts recorded for this invoice.</p>:<div className="table-scroll"><table className="finance-table"><thead><tr><th>Receipt date / reference</th><th>Amount settled</th><th>Actual INR credit</th><th>Bank charges</th><th>Other deductions</th><th>Net INR rate</th><th>Status / correction</th></tr></thead><tbody>{rows.map(p=><tr key={p.id} className={p.voided_at?'text-slate-500 bg-slate-50':''}><td className="whitespace-normal min-w-[135px]"><strong>{formatDate(p.receipt_date)}</strong><div className="text-xs break-words">{p.reference||p.payment_method}</div>{p.notes&&<div className="text-xs break-words max-w-[180px]">{p.notes}</div>}</td><td>{formatCurrency(p.amount_applied,p.currency)}</td><td>{inr(p.received_inr)}</td><td>{inr(p.bank_charges_inr)}</td><td>{inr(p.deductions_inr)}</td><td>{p.currency==='INR'?'—':`₹${netRate(p).toFixed(4)}/${p.currency}`}</td><td>{p.voided_at?<span className="text-slate-500 font-medium">Voided</span>:<Button variant="secondary" className="whitespace-nowrap" disabled={busy} onClick={()=>voidPayment(p.id)}><Undo2 size={14}/> Void receipt</Button>}</td></tr>)}</tbody></table></div>}
      <p className="text-xs text-slate-500 mt-3">Credit is the amount actually received after deductions. Charges and deductions are recorded separately and never subtracted again from credit. Voided receipts are excluded from totals.</p>
    </>}
    <Modal isOpen={open} onClose={closeForm} title="Record actual payment">
      <form onSubmit={save} className="space-y-4">
        <p className="text-sm text-slate-600">Enter the actual amount settled on the invoice and the exact INR credit. No market exchange rate is used.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input label={`Invoice amount settled (${invoice.currency})`} inputMode="decimal" value={form.amount} onChange={e=>update('amount',e.target.value)} required disabled={busy}/>
          <Input label="Actual INR credited" inputMode="decimal" placeholder="Enter bank credit" value={form.credit} onChange={e=>update('credit',e.target.value)} required disabled={busy}/>
          <Input label="Bank charges (INR)" inputMode="decimal" value={form.charges} onChange={e=>update('charges',e.target.value)} disabled={busy}/>
          <Input label="Other deductions (INR)" inputMode="decimal" value={form.deductions} onChange={e=>update('deductions',e.target.value)} disabled={busy}/>
          <Input label="Receipt date" type="date" max={indiaDateKey()} min="1900-01-01" value={form.date} onChange={e=>update('date',e.target.value)} required disabled={busy}/>
          <Select label="Payment method" value={form.method} onChange={e=>update('method',e.target.value)} options={['Bank transfer','Cash','Card','Other'].map(value=>({value,label:value}))} disabled={busy}/>
        </div>
        <Input label="Transaction reference (optional)" maxLength={200} value={form.reference} onChange={e=>update('reference',e.target.value)} disabled={busy}/>
        <label className="block text-sm font-medium text-slate-700">Notes (optional)<textarea className="block w-full mt-1 rounded-lg border border-slate-300 px-3 py-2" rows={2} maxLength={2000} value={form.notes} disabled={busy} onChange={e=>update('notes',e.target.value)}/></label>
        {invoice.currency!=='INR'&&previewRate!==null&&Number.isFinite(previewRate)&&<p className="data-note">Effective net realization: ₹{previewRate.toFixed(4)} per {invoice.currency} (actual INR credit ÷ invoice amount settled).</p>}
        {invoice.currency==='INR'&&<p className="text-xs text-slate-600">For INR invoices, actual credit + charges + deductions must equal the amount settled.</p>}
        {error&&<p role="alert" className="text-red-700 text-sm">{error}</p>}
        <div className="flex flex-wrap gap-3 justify-end"><Button variant="secondary" onClick={closeForm} disabled={busy}>Cancel</Button><Button type="submit" disabled={busy}>{busy?'Recording…':'Save payment'}</Button></div>
      </form>
    </Modal>
  </section>;
}
