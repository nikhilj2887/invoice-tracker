import type { ReceiptSummary } from './payments';
import { fromMinorUnits, toMinorUnits } from './money';
import { validDateKey, type DateRange } from './dashboardMetrics';

export type EntryKind = 'expense' | 'other_income' | 'funding' | 'withdrawal' | 'transfer' | 'invoice_receipt';
export type Account = { id:string; name:string; kind:'Bank'|'Cash'; opening_date:string; opening_balance:number; updated_at:string };
export type Entry = { id:string; user_id:string; account_id:string; destination_id:string|null; payment_id:string|null; kind:EntryKind; entry_date:string; amount:number; category:string; counterparty:string; reference:string; notes:string; attachment_path:string|null; voided_at:string|null; void_reason:string|null };
export type Statement = { id:string; account_id:string; statement_date:string; statement_balance:number; reference:string; voided_at:string|null; void_reason:string|null };
export type Cashbook = { accounts:Account[]; entries:Entry[]; statements:Statement[] };
export const entryLabels:Record<EntryKind,string> = {expense:'Expense',other_income:'Other business income',funding:'Owner funding / loan proceeds',withdrawal:'Owner withdrawal / loan principal',transfer:'Account transfer',invoice_receipt:'Invoice receipt'};
export const expenseCategories = ['Employee salaries','Contractor payments','Software & subscriptions','Hosting & infrastructure','Office & utilities','Travel & transport','Marketing & sales','Professional fees','Bank fees (separate debit)','Taxes & statutory payments','Other'];
export const emptyCashbook:Cashbook = {accounts:[],entries:[],statements:[]};
export const inRange=(date:string,range:DateRange)=> (!range.start||date>=range.start)&&(!range.end||date<=range.end);
const active = (e:Entry)=>!e.voided_at;
export function parseInr(value:string, signed=false) {
  if (!(signed?/^-?\d+(?:\.\d{1,2})?$/:/^\d+(?:\.\d{1,2})?$/).test(value.trim())) throw new Error('Enter an INR amount with up to two decimal places.');
  const n=toMinorUnits(value.trim());
  if (n>99999999999999n||n<(-99999999999999n)||(!signed&&n<=0n)) throw new Error('Amount is outside the allowed range.');
  return fromMinorUnits(n);
}
export function actualDate(value:string,today:string) {
  if(!validDateKey(value)||value<'1900-01-01'||value>today) throw new Error('Enter an actual date no later than today in India.');
}
export function accountMovement(e:Entry,accountId:string):bigint {
  if (!active(e)) return 0n;
  const n=toMinorUnits(e.amount);
  if(e.kind==='transfer'&&e.destination_id===accountId)return n;
  if(e.account_id!==accountId)return 0n;
  return ['expense','withdrawal','transfer'].includes(e.kind)?-n:n;
}
export function accountBalance(account:Account,entries:Entry[],asOf:string):number|null {
  if(asOf<account.opening_date)return null;
  return fromMinorUnits(entries.reduce((sum,e)=>e.entry_date>=account.opening_date&&e.entry_date<=asOf?sum+accountMovement(e,account.id):sum,toMinorUnits(account.opening_balance)));
}
export function accountPeriod(account:Account,entries:Entry[],range:DateRange,today:string) {
  const end=range.end&&range.end<today?range.end:today;
  const start=range.start&&range.start>account.opening_date?range.start:account.opening_date;
  if(end<start)return null;
  let opening=toMinorUnits(account.opening_balance),inflow=0n,outflow=0n;
  for(const e of entries) {
    if(e.entry_date<account.opening_date||e.entry_date>end)continue;
    const n=accountMovement(e,account.id);
    if(e.entry_date<start)opening+=n;else if(n>=0n)inflow+=n;else outflow-=n;
  }
  return {opening:fromMinorUnits(opening),inflow:fromMinorUnits(inflow),outflow:fromMinorUnits(outflow),closing:fromMinorUnits(opening+inflow-outflow),start,end};
}
export function reconcile(statement:Statement,account:Account,entries:Entry[]) {
  const book=accountBalance(account,entries,statement.statement_date);
  if(book===null)return null;
  const difference=fromMinorUnits(toMinorUnits(statement.statement_balance)-toMinorUnits(book));
  return {book,difference,matched:difference===0};
}
export function unallocatedReceipts(receipts:ReceiptSummary[],entries:Entry[]) {
  const linked=new Set(entries.filter(active).map(e=>e.payment_id).filter(Boolean));
  return receipts.filter(p=>!p.voided_at&&!linked.has(p.id));
}
export function financeMetrics(data:Cashbook,receipts:ReceiptSummary[],range:DateRange,today:string) {
  let invoice=0n,other=0n,expenses=0n;
  const months=new Map<string,{invoice:bigint;other:bigint;expense:bigint}>();
  const month=(d:string)=>{const k=d.slice(0,7);const m=months.get(k)??{invoice:0n,other:0n,expense:0n};months.set(k,m);return m;};
  const categories=new Map<string,bigint>();
  for(const r of receipts)if(!r.voided_at&&inRange(r.receipt_date,range)&&r.receipt_date<=today){const n=toMinorUnits(r.received_inr);invoice+=n;month(r.receipt_date).invoice+=n;}
  for(const e of data.entries)if(active(e)&&inRange(e.entry_date,range)&&e.entry_date<=today){
    const n=toMinorUnits(e.amount);
    if(e.kind==='expense'){expenses+=n;month(e.entry_date).expense+=n;categories.set(e.category,(categories.get(e.category)??0n)+n);}
    if(e.kind==='other_income'){other+=n;month(e.entry_date).other+=n;}
  }
  const balances=data.accounts.map(a=>({account:a,balance:accountBalance(a,data.entries,today)}));
  const bankBalance=balances.filter(x=>x.account.kind==='Bank').reduce((n,x)=>n+toMinorUnits(x.balance??0),0n);
  const cashBalance=balances.filter(x=>x.account.kind==='Cash').reduce((n,x)=>n+toMinorUnits(x.balance??0),0n);
  return {invoice:fromMinorUnits(invoice),other:fromMinorUnits(other),income:fromMinorUnits(invoice+other),expenses:fromMinorUnits(expenses),surplus:fromMinorUnits(invoice+other-expenses),
    bankBalance:fromMinorUnits(bankBalance),cashBalance:fromMinorUnits(cashBalance),accountCount:data.accounts.length,
    categories:[...categories].sort((a,b)=>b[1]>a[1]?1:b[1]<a[1]?-1:a[0].localeCompare(b[0])).map(([category,n])=>({category,amount:fromMinorUnits(n)})),
    months:[...months].sort(([a],[b])=>a.localeCompare(b)).map(([month,m])=>({month,income:fromMinorUnits(m.invoice+m.other),expense:fromMinorUnits(m.expense),surplus:fromMinorUnits(m.invoice+m.other-m.expense)})),
    unallocated:unallocatedReceipts(receipts,data.entries)
  };
}
// Formula-safe CSV for local spreadsheets; no hidden/internal IDs.
export function csvCell(value:string|number) {
  let s=String(value);
  // Text (not numeric values) that could be evaluated by spreadsheet software.
  if(typeof value==='string'){let i=0;while(i<s.length&&(s.charCodeAt(i)<=32||/\s/.test(s[i])))i++;if('=+-@'.includes(s[i]||' '))s="'"+s;}
  return '"'+s.replace(/"/g,'""')+'"';
}
