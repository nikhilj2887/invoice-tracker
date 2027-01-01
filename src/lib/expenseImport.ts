import { actualDate, csvCell, expenseCategories, parseInr, type Account, type Entry } from './financeMetrics';
import { toMinorUnits } from './money';
export const headers=['Transaction Date','Account','Amount (INR)','Category','Payee / Vendor','Reference','Notes'];
export const MAX_ROWS=200;
export type ExpenseRow={request_id:string;account_id:string;date:string;amount:number;category:string;counterparty:string;reference:string;notes:string};
export type PreviewRow={line:number;cells:string[];value?:ExpenseRow;error:string};
const norm=(s:string)=>s.trim().toLowerCase();
const key=(a:string,d:string,n:number,p:string,r:string)=>JSON.stringify([a,d,String(toMinorUnits(n)),norm(p),norm(r)]);
export function parseCsv(s:string):string[][] {
  const rows:string[][]=[];let row:string[]=[],cell='',quoted=false,closed=false;
  s=s.replace(/^\uFEFF/,'');
  function finishCell(){row.push(cell);cell='';closed=false;}
  function finishRow(){finishCell();if(row.some(v=>v.trim()))rows.push(row);row=[];if(rows.length>MAX_ROWS+1)throw new Error('Maximum 200 expenses per file.');}
  for(let i=0;i<s.length;i++){
    const c=s[i];
    if(quoted){if(c==='"'){if(s[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;continue;}
    if(c===','){finishCell();continue;}
    if(c==='\r'||c==='\n'){if(c==='\r'&&s[i+1]==='\n')i++;finishRow();continue;}
    if(closed)throw new Error('Unexpected text after quoted field.');
    if(c==='"'){if(cell)throw new Error('Unexpected quotation mark.');quoted=true;}else cell+=c;
  }
  if(quoted)throw new Error('Unclosed quoted field.');
  if(cell||row.length||closed)finishRow();
  return rows;
}
export function dateValue(raw:string):string{
  const s=raw.trim();
  const d=/^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(s);
  if(d)return d[3]+'-'+d[2]+'-'+d[1];
  if(/^\d{2,6}$/.test(s)&&+s>=61)return new Date(Date.UTC(1899,11,30)+Number(s)*86400000).toISOString().slice(0,10);
  return s;
}
export function validateRows(rows:string[][],accounts:Account[],entries:Entry[],today:string,uuid=()=>crypto.randomUUID()):PreviewRow[]{
  if(!rows.length||rows[0].length!==headers.length||headers.some((h,i)=>norm(rows[0][i])!==norm(h)))throw new Error('Use the downloaded template without altering its column headers.');
  if(rows.length<2||rows.length>MAX_ROWS+1)throw new Error('Include between 1 and 200 expenses.');
  const existing=new Set(entries.filter(e=>e.kind==='expense'&&!e.voided_at).map(e=>key(e.account_id,e.entry_date,e.amount,e.counterparty,e.reference)));
  const seen=new Set<string>();
  return rows.slice(1).map((cells,i)=>{
    const row={line:i+2,cells,error:''};
    try{
      if(cells.length>headers.length)throw new Error('Too many columns.');
      const [rawDate='',accountName='',rawAmount='',rawCategory='',rawPayee='',rawRef='',rawNotes='']=cells.map(s=>s.trim());
      const date=dateValue(rawDate);actualDate(date,today);
      const matches=accounts.filter(a=>norm(a.name)===norm(accountName));
      if(matches.length!==1)throw new Error('Select an unambiguous existing account.');
      const account=matches[0];if(date<account.opening_date)throw new Error('Date predates account opening.');
      const plain=rawAmount;
      const amount=parseInr(/^(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(plain)?plain.replace(/,/g,''):plain);
      const category=expenseCategories.find(c=>norm(c)===norm(rawCategory));if(!category)throw new Error('Select a valid category.');
      if(!rawPayee||rawPayee.length>160||rawRef.length>200||rawNotes.length>2000)throw new Error('Payee required; maximum lengths: payee 160, reference 200, notes 2000.');
      const k=key(account.id,date,amount,rawPayee,rawRef);
      if(existing.has(k)||seen.has(k))throw new Error('Potential duplicate expense.');
      seen.add(k);
      return {...row,value:{request_id:uuid(),account_id:account.id,date,amount,category,counterparty:rawPayee,reference:rawRef,notes:rawNotes}};
    }catch(e){return {...row,error:e instanceof Error?e.message:'Invalid row'};}
  });
}
export function errorCsv(rows:PreviewRow[]){return [headers.concat('Error'),...rows.filter(r=>r.error).map(r=>headers.map((_,i)=>r.cells[i]??'').concat(r.error))].map(r=>r.map(csvCell).join(',')).join('\r\n');}
