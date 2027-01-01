import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowDownLeft, ArrowUpRight, Banknote, CheckCircle2, Download, FileText, Landmark, Plus, RefreshCw, Wallet } from 'lucide-react';
import Button from '../components/Button';
import BulkExpenses from '../components/BulkExpenses';
import { workbook } from '../lib/expenseWorkbook';
import Input from '../components/Input';
import Select from '../components/Select';
import Modal from '../components/Modal';
import { mutateCashbook, saveBlob, uploadExpenseReceipt, downloadExpenseReceipt, useCashbook } from '../lib/cashbook';
import { accountBalance, accountPeriod, actualDate, csvCell, entryLabels, expenseCategories, financeMetrics, inRange, parseInr, reconcile, unallocatedReceipts, type Account, type Entry, type EntryKind, type Statement } from '../lib/financeMetrics';
import { formatCurrency, formatDateShort } from '../lib/invoiceUtils';
import { periodRange, type Period } from '../lib/dashboardMetrics';
import { indiaDateKey } from '../lib/receiptMetrics';
import { loadReceiptSummaries, type ReceiptSummary } from '../lib/payments';
import { loadDashboardInvoices, type InvoiceSummary } from '../lib/analytics';
import { errorMessage } from '../lib/errors';
import { fromMinorUnits, toMinorUnits } from '../lib/money';

const inr=(n:number)=>formatCurrency(n,'INR');
const all='__all__';
const periodOptions=[{value:'month',label:'This month'},{value:'quarter',label:'This quarter'},{value:'fy',label:'Financial year (Apr–Mar)'},{value:'all',label:'All time'},{value:'custom',label:'Custom range'}];
type Dialog =
  | {type:'account';account?:Account}
  | {type:'entry';kind:EntryKind;receipt?:ReceiptSummary}
  | {type:'statement';account?:Account}
  | {type:'void';entry?:Entry;statement?:Statement}
  | {type:'attachment';entry:Entry};
type Form = {name:string;kind:string;account:string;destination:string;date:string;amount:string;category:string;counterparty:string;reference:string;notes:string;reason:string};
const blank=(date:string):Form=>({name:'',kind:'Bank',account:'',destination:'',date,amount:'',category:expenseCategories[0],counterparty:'',reference:'',notes:'',reason:''});

export default function FinanceWorkspace({mode,onBank,onViewInvoice}:{mode:'expenses'|'bank';onBank:()=>void;onViewInvoice:(id:string)=>void}) {
  const cashbook=useCashbook();
  const [receipts,setReceipts]=useState<ReceiptSummary[]>([]),[invoices,setInvoices]=useState<InvoiceSummary[]>([]),[receiptError,setReceiptError]=useState(''),[receiptLoading,setReceiptLoading]=useState(false),[revision,setRevision]=useState(0);
  const today=indiaDateKey();
  const [period,setPeriod]=useState<Period>('month'),[custom,setCustom]=useState({start:today.slice(0,7)+'-01',end:today}),[accountFilter,setAccountFilter]=useState(all),[category,setCategory]=useState(all),[search,setSearch]=useState(''),[includeVoided,setIncludeVoided]=useState(false);
  const [dialog,setDialog]=useState<Dialog|null>(null),[form,setForm]=useState<Form>(()=>blank(today)),[file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[formError,setFormError]=useState(''),[message,setMessage]=useState(''),[actionError,setActionError]=useState('');
  const request=useRef(''),mutating=useRef(false),attempted=useRef(false);
  const [page,setPage]=useState(0);
  const [bulkOpen,setBulkOpen]=useState(false);
  useEffect(()=>{
    if(mode!=='bank')return;
    let alive=true;setReceiptLoading(true);setReceiptError('');
    Promise.all([loadReceiptSummaries(),loadDashboardInvoices()]).then(([rows,inv])=>{if(alive){setReceipts(rows);setInvoices(inv);}}).catch(e=>{if(alive)setReceiptError(errorMessage(e,'Unable to load invoice receipts.'));}).finally(()=>{if(alive)setReceiptLoading(false);});
    return()=>{alive=false;};
  },[mode,revision]);
  const data=cashbook.data;
  const accountNames=new Map(data.accounts.map(a=>[a.id,a.name]));
  const invoiceNames=new Map(invoices.map(i=>[i.id,i.invoice_number]));
  const range=periodRange(period,today,custom);
  const accountOptions=[{value:'',label:'Select an account'},...data.accounts.map(a=>({value:a.id,label:a.name+' · '+a.kind}))];
  const unallocated=useMemo(()=>unallocatedReceipts(receipts,data.entries),[receipts,data.entries]);
  const categories=[...new Set([...expenseCategories,...data.entries.filter(e=>e.kind==='expense').map(e=>e.category)])].sort();
  const filtered=range?data.entries.filter(e=>(mode==='bank'||e.kind==='expense')&&(includeVoided||!e.voided_at)&&inRange(e.entry_date,range)&&(accountFilter===all||e.account_id===accountFilter||e.destination_id===accountFilter)&&(mode==='bank'||category===all||e.category===category)&&(!search.trim()||[e.category,e.counterparty,e.reference,e.notes,entryLabels[e.kind],accountNames.get(e.account_id)||'',accountNames.get(e.destination_id||'')||''].some(s=>s.toLowerCase().includes(search.trim().toLowerCase())))):[];

  const expenseRows=filtered.filter(e=>!e.voided_at&&e.kind==='expense');
  const expenseTotal=fromMinorUnits(expenseRows.reduce((n,e)=>n+toMinorUnits(e.amount),0n));
  const selectedCat=financeMetrics({accounts:[],entries:expenseRows,statements:[]},[],{start:'',end:''},today).categories;
  const maxExpense=Math.max(1,...selectedCat.map(c=>c.amount));
  const activeAccounts=data.accounts.filter(a=>accountFilter===all||a.id===accountFilter);
  const maxPage=Math.max(0,Math.ceil(filtered.length/25)-1),activePage=Math.min(page,maxPage);
  const update=(key:keyof Form,value:string)=>setForm(f=>({...f,[key]:value}));
  function refresh() { cashbook.refresh();setRevision(n=>n+1); }
  function open(d:Dialog) {
    const start=blank(today);
    if(d.type==='account'&&d.account){start.name=d.account.name;start.kind=d.account.kind;start.date=d.account.opening_date;start.amount=String(d.account.opening_balance);}
    if(d.type==='entry'){start.kind=d.kind;start.account=accountFilter!==all?accountFilter:data.accounts.length===1?data.accounts[0].id:'';if(d.receipt){start.date=d.receipt.receipt_date;start.amount=String(d.receipt.received_inr);if(!data.accounts.some(a=>a.id===start.account&&a.opening_date<=d.receipt!.receipt_date))start.account='';}}
    if(d.type==='statement'){start.account=d.account?.id??(accountFilter!==all?accountFilter:'');}
    request.current=crypto.randomUUID();attempted.current=false;setForm(start);setFile(null);setFormError('');setActionError('');setMessage('');setDialog(d);
  }
  function close() {
    if(mutating.current)return;
    if(attempted.current&&!confirm('A save was attempted. Close and reload the records to verify its outcome before creating another entry?'))return;
    if(attempted.current)refresh();
    setDialog(null);setFormError('');
  }
  async function save(event:FormEvent) {
    event.preventDefault();
    if(!dialog||mutating.current)return;
    mutating.current=true;setBusy(true);setFormError('');
    try {
      const payload={request_id:request.current};
      if(dialog.type==='account'){
        actualDate(form.date,today);
        if(!form.name.trim())throw new Error('Enter an account name.');
        const amount=parseInr(form.amount,true);
        attempted.current=true;
        await mutateCashbook(dialog.account?'edit_account':'create_account',{...payload,id:dialog.account?.id,expected_updated_at:dialog.account?.updated_at,name:form.name,kind:form.kind,date:form.date,amount});
        setMessage('Account saved.');
      }else if(dialog.type==='entry'){
        if(!form.account)throw new Error('Select the account actually used.');
        if(dialog.receipt){
          attempted.current=true;
          await mutateCashbook('record_entry',{...payload,kind:'invoice_receipt',account_id:form.account,payment_id:dialog.receipt.id});
          setMessage('Receipt linked to the account. Invoice income was not duplicated.');
        }else{
          actualDate(form.date,today);const amount=parseInr(form.amount);
          const kind=form.kind as EntryKind;
          if(kind==='expense'&&(!form.category.trim()||!form.counterparty.trim()))throw new Error('Enter the expense category and payee.');
          if(kind==='transfer'&&(!form.destination||form.destination===form.account))throw new Error('Select a different destination account.');
          attempted.current=true;
          await mutateCashbook('record_entry',{...payload,kind,account_id:form.account,destination_id:kind==='transfer'?form.destination:null,date:form.date,amount,category:kind==='expense'?form.category:'',counterparty:form.counterparty,reference:form.reference,notes:form.notes});
          setMessage(kind==='expense'?'Expense recorded. You can attach the receipt from its row.':'Transaction recorded.');
        }
      }else if(dialog.type==='statement'){
        if(!form.account)throw new Error('Select an account.');
        actualDate(form.date,today);const amount=parseInr(form.amount,true);
        attempted.current=true;await mutateCashbook('record_statement',{...payload,account_id:form.account,date:form.date,amount,reference:form.reference});
        setMessage('Statement balance saved. The difference is calculated without changing the ledger.');
      }else if(dialog.type==='void'){
        if(!form.reason.trim())throw new Error('Enter a correction reason.');
        attempted.current=true;
        await mutateCashbook(dialog.entry?'void_entry':'void_statement',{id:dialog.entry?.id??dialog.statement?.id,reason:form.reason});
        setMessage(dialog.entry?.payment_id?'Account allocation removed. The invoice receipt remains recorded.':'Record voided and balances recalculated.');
      }else if(dialog.type==='attachment'){
        if(!file)throw new Error('Choose a PDF, PNG or JPEG file.');
        attempted.current=true;await uploadExpenseReceipt(dialog.entry,file);setMessage('Private expense receipt attached.');
      }
      attempted.current=false;setDialog(null);refresh();
    }catch(e){setFormError(errorMessage(e,'Unable to save. Retry the same form or reload before adding another record.'));}
    finally{mutating.current=false;setBusy(false);}
  }
  async function download(entry:Entry) {
    setActionError('');
    try{await downloadExpenseReceipt(entry);}catch(e){setActionError(errorMessage(e,'Unable to download receipt.'));}
  }
  function exportRows() {
    const rows:string[][]|Array<Array<string|number>>=[['Date','Type','Account','Destination','Category','Payee / source','Amount INR','Reference','Notes','Status','Correction reason'],...filtered.map(e=>[e.entry_date,entryLabels[e.kind],accountNames.get(e.account_id)||'',accountNames.get(e.destination_id||'')||'',e.category,e.counterparty,e.amount,e.reference,e.notes,e.voided_at?'Voided':'Active',e.void_reason||''])];
    saveBlob(new Blob(['\ufeff'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),mode+'-ledger.csv');
  }
  const previewStatement=dialog?.type==='statement'&&form.account&&form.date?data.accounts.find(a=>a.id===form.account):undefined;
  const bookAtDate=previewStatement?accountBalance(previewStatement,data.entries,form.date):null;
  const statementDifference=(()=>{try{return bookAtDate===null||!form.amount?null:fromMinorUnits(toMinorUnits(parseInr(form.amount,true))-toMinorUnits(bookAtDate));}catch{return null;}})();
  const eligibleAccounts=dialog?.type==='entry'&&dialog.receipt?accountOptions.filter(o=>!o.value||data.accounts.some(a=>a.id===o.value&&a.opening_date<=dialog.receipt!.receipt_date)):accountOptions;
  const title=dialog?.type==='account'?(dialog.account?'Edit account':'Add account'):dialog?.type==='entry'?(dialog.receipt?'Allocate invoice receipt':dialog.kind==='expense'?'Record expense':'Record bank transaction'):dialog?.type==='statement'?'Record statement balance':dialog?.type==='void'?'Correct record':'Attach expense receipt';

  return <div className="space-y-5">
    <div className="page-heading"><div><h1>{mode==='expenses'?'Expenses':'Bank accounts'}</h1><p>{mode==='expenses'?'Track actual business spending and supporting receipts.':'Manage recorded INR account balances and compare with bank statements.'}</p></div>
      <div className="page-actions"><Button variant="secondary" onClick={refresh} disabled={cashbook.loading}><RefreshCw size={16}/> Refresh</Button>{mode==='bank'?<Button onClick={()=>open({type:'account'})} disabled={cashbook.loading||!!cashbook.error}><Plus size={17}/> Add account</Button>:<><Button variant="secondary" disabled={!data.accounts.length||cashbook.loading||!!cashbook.error} onClick={()=>setBulkOpen(true)}>Bulk upload</Button><Button onClick={()=>open({type:'entry',kind:'expense'})} disabled={!data.accounts.length||cashbook.loading||!!cashbook.error}><Plus size={17}/> Add expense</Button></>}</div>
    </div>
    {cashbook.loading?<div className="dashboard-panel loading-message" role="status">Loading company cashbook…</div>:cashbook.error?<div className="dashboard-panel" role="alert"><p className="text-red-700 mb-3">Company cashbook unavailable. {cashbook.error}</p><Button onClick={refresh}>Retry</Button></div>:<>
      {message&&<div role="status" className="rounded-lg border border-teal-200 bg-teal-50 text-teal-900 p-3 text-sm">{message}</div>}
      {actionError&&<p role="alert" className="text-red-700">{actionError}</p>}
      {!data.accounts.length&&<div className="dashboard-panel"><h2 className="font-semibold">Set up your company account first</h2><p className="text-sm text-slate-600 mt-2 mb-4">Enter the actual opening balance and the date from which you will record cash movements. No account or balance has been assumed.</p><Button onClick={mode==='expenses'?onBank:()=>open({type:'account'})}>{mode==='expenses'?'Go to bank accounts':'Add an account'}</Button></div>}
      <div className="dashboard-filters">
        <Select label="Period" options={periodOptions} value={period} onChange={e=>{setPeriod(e.target.value as Period);setPage(0);}}/>
        <Select label="Account" options={[{value:all,label:'All accounts'},...accountOptions.slice(1)]} value={accountFilter} onChange={e=>{setAccountFilter(e.target.value);setPage(0);}}/>
        {mode==='expenses'&&<Select label="Category" options={[{value:all,label:'All categories'},...categories.map(value=>({value,label:value}))]} value={category} onChange={e=>{setCategory(e.target.value);setPage(0);}}/>}
        <Input label="Search" placeholder="Payee, reference, notes" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/>
        {period==='custom'&&<div className="custom-date-fields"><Input label="From date" type="date" value={custom.start} onChange={e=>setCustom(c=>({...c,start:e.target.value}))}/><Input label="To date" type="date" value={custom.end} onChange={e=>setCustom(c=>({...c,end:e.target.value}))}/></div>}
      </div>
      {!range?<p role="alert" className="dashboard-panel text-red-700">Enter a valid date range.</p>:<>
      {mode==='expenses'?<>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <section className="kpi-card" aria-label="Total expenses"><div className="kpi-top"><span>Expenses in selection</span><span className="kpi-icon red"><ArrowUpRight size={20}/></span></div><strong className="kpi-value">{inr(expenseTotal)}</strong><span className="kpi-note">{expenseRows.length} active expense entries</span></section>
          <section className="kpi-card"><div className="kpi-top"><span>Largest category</span><span className="kpi-icon amber"><FileText size={20}/></span></div><strong className="text-lg break-words">{selectedCat[0]?.category??'No expenses'}</strong><span className="kpi-note">{selectedCat[0]?inr(selectedCat[0].amount):'—'}</span></section>
          <section className="kpi-card"><div className="kpi-top"><span>With supporting receipt</span><span className="kpi-icon green"><CheckCircle2 size={20}/></span></div><strong className="kpi-value">{expenseRows.filter(e=>e.attachment_path).length}</strong><span className="kpi-note">of {expenseRows.length} expenses</span></section>
        </div>
        <section className="dashboard-panel"><h2 className="font-semibold mb-4">Spending by category</h2>{selectedCat.length?<div className="space-y-3">{selectedCat.map(c=><div key={c.category}><div className="flex justify-between gap-2 text-sm font-medium"><span>{c.category}</span><span>{inr(c.amount)}</span></div><div className="ranking-track mt-2"><i style={{width:c.amount/maxExpense*100+'%'}}/></div></div>)}</div>:<p className="empty-state">No active expenses match this selection.</p>}</section>
      </>:<>
        <div className="flex flex-wrap gap-2">{data.accounts.length>0&&<><Button onClick={()=>open({type:'entry',kind:'other_income'})}><Plus size={16}/> Record transaction</Button><Button variant="secondary" onClick={()=>open({type:'statement'})}><CheckCircle2 size={16}/> Reconcile statement</Button></>}</div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">{activeAccounts.map(a=>{
          const periodData=accountPeriod(a,data.entries,range,today),current=accountBalance(a,data.entries,today);
          const latest=data.statements.find(s=>s.account_id===a.id&&!s.voided_at);
          const check=latest?reconcile(latest,a,data.entries):null;
          return <section className="dashboard-panel" key={a.id}><div className="panel-heading"><div><h2 className="break-words">{a.name}</h2><p>{a.kind} · INR · recorded balance as of {formatDateShort(today)}</p></div><span className="kpi-icon blue">{a.kind==='Bank'?<Landmark size={20}/>:<Wallet size={20}/>}</span></div><strong className="text-2xl font-bold text-slate-900" aria-label={a.name+' balance'}>{current===null?'Not started':inr(current)}</strong>
            {periodData?<div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-4 text-sm"><div><div className="text-slate-500">Opening</div><strong>{inr(periodData.opening)}</strong></div><div><div className="text-slate-500">Inflows</div><strong className="text-teal-700">{inr(periodData.inflow)}</strong></div><div><div className="text-slate-500">Outflows</div><strong className="text-red-700">{inr(periodData.outflow)}</strong></div><div><div className="text-slate-500">Closing</div><strong>{inr(periodData.closing)}</strong></div></div>:<p className="text-sm text-slate-500 py-3">No tracked period within the selection.</p>}
            <div className="data-note mb-3">{latest&&check?<p>Last statement {formatDateShort(latest.statement_date)} · {check.matched?<strong className="text-teal-700">Matched</strong>:<strong className="text-amber-700">Difference {inr(check.difference)}</strong>}</p>:<p>No statement comparison recorded.</p>}</div>
            <div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={()=>open({type:'account',account:a})}>Edit account</Button><Button variant="secondary" onClick={()=>open({type:'statement',account:a})}>Compare statement</Button></div>
          </section>;
        })}</div>
        <section className="dashboard-panel"><div className="panel-heading"><div><h2>Unallocated invoice receipts</h2><p>All dates · actual Phase 4 collections not yet linked to an account. Historical receipts before your opening date may already be included in opening balances; do not allocate them again.</p></div><span className="kpi-icon green"><Banknote size={20}/></span></div>
          {receiptLoading?<p role="status" className="empty-state">Loading invoice receipts…</p>:receiptError?<div role="alert"><p className="text-red-700">{receiptError}</p><Button variant="secondary" onClick={refresh}>Retry</Button></div>:unallocated.length?<div className="table-scroll"><table className="finance-table"><thead><tr><th>Receipt date</th><th>Invoice</th><th>Actual INR credit</th><th>Allocation</th></tr></thead><tbody>{unallocated.map(r=><tr key={r.id}><td>{formatDateShort(r.receipt_date)}</td><td><button className="currency-link" onClick={()=>onViewInvoice(r.invoice_id)}>{invoiceNames.get(r.invoice_id)??'View invoice'}</button></td><td>{inr(r.received_inr)}</td><td><Button variant="secondary" disabled={!data.accounts.some(a=>a.opening_date<=r.receipt_date)} onClick={()=>open({type:'entry',kind:'invoice_receipt',receipt:r})}>Allocate receipt</Button></td></tr>)}</tbody></table></div>:<p className="empty-state">No unallocated actual receipts.</p>}
        </section>
      </>}
      <section className="dashboard-panel"><div className="panel-heading"><div><h2>{mode==='expenses'?'Expense register':'Account transactions'}</h2><p>{filtered.length} records match selection.</p></div><div className="flex flex-wrap gap-2"><Button variant="secondary" disabled={!filtered.length} onClick={exportRows}><Download size={16}/> Export CSV</Button>{mode==='expenses'&&<Button variant="secondary" disabled={!expenseRows.length} onClick={()=>saveBlob(new Blob([workbook(expenseRows.map(e=>[e.entry_date,accountNames.get(e.account_id)??'',Number(e.amount),e.category,e.counterparty,e.reference,e.notes])).buffer as ArrayBuffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'RapidNest-expenses.xlsx')}>Export Excel</Button>}</div></div>
        <label className="flex items-center gap-2 text-sm text-slate-600 mb-3"><input type="checkbox" checked={includeVoided} onChange={e=>{setIncludeVoided(e.target.checked);setPage(0);}}/> Include voided records</label>
        {filtered.length?<><div className="table-scroll"><table className="finance-table"><thead><tr><th>Date</th><th>{mode==='expenses'?'Expense / payee':'Type / source'}</th><th>Account</th><th>Amount (INR)</th><th>Reference</th><th>Actions</th></tr></thead><tbody>{filtered.slice(activePage*25,activePage*25+25).map(e=><tr key={e.id} className={e.voided_at?'text-slate-500 bg-slate-50':''}><td>{formatDateShort(e.entry_date)}</td><td className="whitespace-normal min-w-[150px]"><strong>{e.kind==='expense'?e.category:entryLabels[e.kind]}</strong><div className="text-xs break-words">{e.counterparty}</div>{e.notes&&<div className="text-xs break-words">{e.notes}</div>}</td><td className="whitespace-normal">{accountNames.get(e.account_id)??'Unknown account'}{e.destination_id&&<div className="flex items-center gap-1 text-xs"><ArrowDownLeft size={13}/> {accountNames.get(e.destination_id)}</div>}</td><td>{inr(e.amount)}</td><td className="whitespace-normal break-words max-w-[200px]">{e.reference||'—'}</td><td><div className="flex flex-wrap gap-2 min-w-[180px]">{e.kind==='expense'&&(e.attachment_path?<Button variant="secondary" onClick={()=>download(e)}><Download size={14}/> Receipt</Button>:!e.voided_at&&<Button variant="secondary" onClick={()=>open({type:'attachment',entry:e})}>Attach receipt</Button>)}{e.voided_at?<span className="text-xs whitespace-normal">Voided · {e.void_reason}</span>:<Button variant="secondary" onClick={()=>open({type:'void',entry:e})}>{e.payment_id?'Unallocate':'Void'}</Button>}</div></td></tr>)}</tbody></table></div><div className="flex items-center justify-between mt-4 text-sm"><span>Page {activePage+1} of {maxPage+1}</span><div className="flex gap-2"><Button variant="secondary" disabled={activePage===0} onClick={()=>setPage(activePage-1)}>Previous</Button><Button variant="secondary" disabled={activePage===maxPage} onClick={()=>setPage(activePage+1)}>Next</Button></div></div></>:<p className="empty-state">No matching transactions.</p>}
      </section>
      {mode==='bank'&&<section className="dashboard-panel"><div className="panel-heading"><div><h2>Statement reconciliation history</h2><p>Statement closing balance minus recorded ledger balance as of the same date. Differences can change when historical entries are corrected. No automatic adjustment is made.</p></div></div>
        {data.statements.some(s=>(includeVoided||!s.voided_at)&&(accountFilter===all||s.account_id===accountFilter)&&inRange(s.statement_date,range))?<div className="table-scroll"><table className="finance-table"><thead><tr><th>Account / date</th><th>Statement balance</th><th>Recorded balance</th><th>Difference</th><th>Reference / status</th></tr></thead><tbody>{data.statements.filter(s=>(includeVoided||!s.voided_at)&&(accountFilter===all||s.account_id===accountFilter)&&inRange(s.statement_date,range)).map(s=>{const a=data.accounts.find(a=>a.id===s.account_id),m=a?reconcile(s,a,data.entries):null;return <tr key={s.id}><td className="whitespace-normal"><strong>{a?.name}</strong><div>{formatDateShort(s.statement_date)}</div></td><td>{inr(s.statement_balance)}</td><td>{m?inr(m.book):'—'}</td><td className={m?.matched?'text-teal-700':'text-amber-700'}>{m?inr(m.difference):'—'}{m?.matched&&!s.voided_at&&<div className="text-xs">Matched</div>}</td><td><div className="whitespace-normal">{s.reference}</div>{s.voided_at?<small>Voided · {s.void_reason}</small>:<Button variant="secondary" onClick={()=>open({type:'void',statement:s})}>Void statement</Button>}</td></tr>;})}</tbody></table></div>:<p className="empty-state">No statement checkpoints match this selection.</p>}
      </section>}
      <p className="text-xs text-slate-500">Recorded cashbook only, not a live bank feed or verified bank balance. Enter separate actual debits; do not record bank fees already deducted from an invoice's net INR credit a second time.</p>
      </>}
    </>}
    {bulkOpen&&<BulkExpenses accounts={data.accounts} entries={data.entries} today={today} onClose={()=>{setBulkOpen(false);refresh();}} onImported={msg=>{setBulkOpen(false);setMessage(msg);refresh();}}/>}
    <Modal isOpen={dialog!==null} onClose={close} title={title}>
      <form onSubmit={save} className="space-y-4">
        {dialog?.type==='account'&&<><Input label="Account name" value={form.name} onChange={e=>update('name',e.target.value)} maxLength={100} required disabled={busy}/><Select label="Account type" value={form.kind} onChange={e=>update('kind',e.target.value)} options={[{value:'Bank',label:'Bank account'},{value:'Cash',label:'Cash on hand'}]} disabled={busy}/><div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><Input label="Opening date" type="date" value={form.date} onChange={e=>update('date',e.target.value)} max={today} required disabled={busy}/><Input label="Opening INR balance" inputMode="decimal" value={form.amount} onChange={e=>update('amount',e.target.value)} placeholder="Actual balance (may be negative)" required disabled={busy}/></div><p className="data-note">Balance immediately before any transactions on the opening date. Do not add or allocate older transactions already included in that balance. Opening information locks after activity.</p></>}
        {dialog?.type==='entry'&&<>
          {dialog.receipt?<p className="data-note">Allocate {inr(dialog.receipt.received_inr)} received on {formatDateShort(dialog.receipt.receipt_date)}. The existing invoice receipt is the only source of this income.</p>:dialog.kind!=='expense'&&<Select label="Transaction type" value={form.kind} onChange={e=>update('kind',e.target.value)} options={(Object.keys(entryLabels) as EntryKind[]).filter(k=>k!=='invoice_receipt').map(value=>({value,label:entryLabels[value]}))} disabled={busy}/>}
          <Select label={form.kind==='transfer'?'Source account':'Account used'} value={form.account} onChange={e=>update('account',e.target.value)} options={eligibleAccounts} required disabled={busy}/>
          {!dialog.receipt&&<>{form.kind==='transfer'&&<Select label="Destination account" value={form.destination} onChange={e=>update('destination',e.target.value)} options={accountOptions.filter(o=>!o.value||o.value!==form.account)} required disabled={busy}/>}<div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><Input label="Transaction date" type="date" value={form.date} max={today} onChange={e=>update('date',e.target.value)} required disabled={busy}/><Input label="Amount (INR)" inputMode="decimal" value={form.amount} onChange={e=>update('amount',e.target.value)} required disabled={busy}/></div>
          {form.kind==='expense'&&<Select label="Expense category" value={form.category} onChange={e=>update('category',e.target.value)} options={categories.map(value=>({value,label:value}))} required disabled={busy}/>}
          <Input label={form.kind==='expense'?'Payee / vendor':'Counterparty (optional)'} value={form.counterparty} onChange={e=>update('counterparty',e.target.value)} maxLength={160} required={form.kind==='expense'} disabled={busy}/><Input label="Reference (optional)" value={form.reference} onChange={e=>update('reference',e.target.value)} maxLength={200} disabled={busy}/>
          <label className="block text-sm font-medium">Notes (optional)<textarea className="block w-full mt-1 rounded-lg border border-slate-300 px-3 py-2" rows={2} maxLength={2000} value={form.notes} onChange={e=>update('notes',e.target.value)} disabled={busy}/></label>
          {form.kind==='other_income'&&<p className="data-note">Use only for actual non-invoice business income. Allocate invoice receipts instead; owner contributions and loans have their own transaction type.</p>}
          {form.kind==='transfer'&&<p className="data-note">One transfer posts equal outflow and inflow. It is neither business income nor expense.</p>}
          </>}
        </>}
        {dialog?.type==='statement'&&<><Select label="Account" value={form.account} options={accountOptions} onChange={e=>update('account',e.target.value)} required disabled={busy}/><div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><Input label="Statement closing date" type="date" max={today} value={form.date} onChange={e=>update('date',e.target.value)} required disabled={busy}/><Input label="Actual statement balance (INR)" inputMode="decimal" value={form.amount} onChange={e=>update('amount',e.target.value)} required disabled={busy}/></div><Input label="Statement reference (optional)" value={form.reference} onChange={e=>update('reference',e.target.value)} maxLength={200} disabled={busy}/>{bookAtDate!==null&&<div className="data-note"><p>Recorded closing balance: <strong>{inr(bookAtDate)}</strong>{statementDifference!==null&&<> · Difference: <strong>{inr(statementDifference)}</strong></>}</p></div>}<p className="text-sm text-slate-600">Save the comparison even if there is a difference. Investigate missing or incorrect transactions; no balancing entry will be generated.</p></>}
        {dialog?.type==='void'&&<><p className="text-sm text-slate-600">{dialog.entry?.payment_id?'Remove only the account allocation; the original invoice receipt remains recorded.':'Void the record instead of deleting its history. Corrected entries may be recorded separately.'}</p><Input label="Correction reason" value={form.reason} onChange={e=>update('reason',e.target.value)} required maxLength={500} disabled={busy}/></>}
        {dialog?.type==='attachment'&&<><p className="text-sm text-slate-600">Private supporting document for {dialog.entry.counterparty} · {inr(dialog.entry.amount)}. PDF, PNG or JPEG up to 5 MB. One file per expense.</p><Input label="Receipt file" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" onChange={e=>setFile(e.target.files?.[0]??null)} required disabled={busy}/></>}
        {formError&&<p role="alert" className="text-red-700 text-sm">{formError}</p>}
        <div className="flex flex-wrap justify-end gap-2"><Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" disabled={busy}>{busy?'Saving…':dialog?.type==='void'?'Confirm correction':dialog?.type==='attachment'?'Upload receipt':'Save'}</Button></div>
      </form>
    </Modal>
  </div>;
}
