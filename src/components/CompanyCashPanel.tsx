import { ArrowDownLeft, ArrowUpRight, Landmark, Wallet } from 'lucide-react';
import { financeMetrics, type Cashbook } from '../lib/financeMetrics';
import type { ReceiptSummary } from '../lib/payments';
import type { DateRange } from '../lib/dashboardMetrics';
import { indiaDateKey } from '../lib/receiptMetrics';
import { formatCurrency } from '../lib/invoiceUtils';
import Button from './Button';
const inr=(n:number)=>formatCurrency(n,'INR');
export default function CompanyCashPanel({data,receipts,range,loading,error,onRetry,onExpenses,onBank}:{data:Cashbook;receipts:ReceiptSummary[];range:DateRange;loading:boolean;error:string;onRetry:()=>void;onExpenses:()=>void;onBank:()=>void}){
  const today=indiaDateKey();
  const m=financeMetrics(data,receipts,range,today);
  return <section className="dashboard-panel" aria-label="Company cash flow"><div className="panel-heading"><div><h2>Company cash flow</h2><p>INR · selected period · all clients and invoice currencies</p></div><div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={onExpenses}>Expenses</Button><Button variant="secondary" onClick={onBank}>Bank accounts</Button></div></div>
    {loading?<p role="status" className="empty-state">Loading company cashbook…</p>:error?<div><p className="text-red-700 mb-3">Cash flow unavailable. {error}</p><Button variant="secondary" onClick={onRetry}>Retry</Button></div>:<>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[{label:'Actual business income',value:m.income,note:'Invoice credits + other business income',icon:ArrowDownLeft,style:'text-teal-800'},{label:'Business expenses',value:m.expenses,note:'Recorded expense payments',icon:ArrowUpRight,style:'text-red-700'},{label:'Cash surplus / deficit',value:m.surplus,note:'Business cash inflows − expenses',icon:Wallet,style:m.surplus<0?'text-red-700':'text-teal-800'}].map(({label,value,note,icon:Icon,style})=><div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-4 min-w-0"><div className="flex items-center gap-2 text-sm text-slate-600"><Icon size={16}/>{label}</div><strong className={'block mt-2 text-xl sm:text-2xl break-words '+style}>{inr(value)}</strong><small className="text-slate-500">{note}</small></div>)}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4"><div className="rounded-lg border border-slate-200 p-3"><div className="text-sm text-slate-600 flex gap-2 items-center"><Landmark size={16}/> Recorded bank balances · today</div><strong className="text-lg">{data.accounts.some(a=>a.kind==='Bank')?inr(m.bankBalance):'Not configured'}</strong></div><div className="rounded-lg border border-slate-200 p-3"><div className="text-sm text-slate-600 flex gap-2 items-center"><Wallet size={16}/> Recorded cash balances · today</div><strong className="text-lg">{data.accounts.some(a=>a.kind==='Cash')?inr(m.cashBalance):'Not configured'}</strong></div></div>
      {m.unallocated.length>0&&<div className="data-note mt-3"><p>{m.unallocated.length} actual invoice receipt{m.unallocated.length===1?' is':'s are'} not allocated to accounts (all dates). Receipt income is still counted above; account balances include only allocated receipts. <button className="currency-link" onClick={onBank}>Review allocations</button></p></div>}
      {m.months.length>0&&<div className="mt-5"><h3 className="text-sm font-semibold mb-3">Monthly income and expenses</h3><div className="table-scroll"><table className="finance-table"><thead><tr><th>Month</th><th>Business income</th><th>Expenses</th><th>Cash surplus / deficit</th></tr></thead><tbody>{m.months.map(r=><tr key={r.month}><td>{r.month}</td><td>{inr(r.income)}</td><td>{inr(r.expense)}</td><td className={r.surplus<0?'text-red-700':'text-teal-700'}>{inr(r.surplus)}</td></tr>)}</tbody></table></div></div>}
      <p className="text-xs text-slate-500 mt-4">This section ignores client/currency filters. Transfers, opening balances, owner funding and withdrawals are excluded from business income and expenses. Reported cash surplus is not accounting profit or a live bank balance.</p>
    </>}
  </section>;
}
