import { useRef,useState } from 'react';
import { Download,Upload } from 'lucide-react';
import Modal from './Modal';
import Button from './Button';
import { saveBlob } from '../lib/cashbook';
import { supabase } from '../lib/supabase';
import { errorCsv, headers, parseCsv, validateRows, type PreviewRow } from '../lib/expenseImport';
import { readWorkbook, workbook } from '../lib/expenseWorkbook';
import { csvCell, type Account,type Entry } from '../lib/financeMetrics';
import { fromMinorUnits,toMinorUnits } from '../lib/money';
const xlsx='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export default function BulkExpenses({accounts,entries,today,onClose,onImported}:{accounts:Account[];entries:Entry[];today:string;onClose:()=>void;onImported:(message:string)=>void}){
 const [rows,setRows]=useState<PreviewRow[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[filename,setFilename]=useState(''),[attempted,setAttempted]=useState(false);
 const lock=useRef(false);
 const invalid=rows.filter(r=>r.error).length;
 const total=fromMinorUnits(rows.reduce((sum,r)=>sum+toMinorUnits(r.value?.amount??0),0n));
 async function load(file?:File){
  if(!file||lock.current||attempted)return;lock.current=true;setBusy(true);setRows([]);setError('');setFilename(file.name);
  try{if(file.size>2*1024*1024||!file.size)throw new Error('Choose a file between 1 byte and 2 MB.');
   const data=/\.xlsx$/i.test(file.name)?readWorkbook(new Uint8Array(await file.arrayBuffer())):/\.csv$/i.test(file.name)?parseCsv(await file.text()):null;
   if(!data)throw new Error('Choose an XLSX or CSV file.');
   setRows(validateRows(data,accounts,entries,today));
  }catch(e){setError(e instanceof Error?e.message:'Unable to read file.');}
  finally{lock.current=false;setBusy(false);}
 }
 async function submit(){
  if(lock.current||invalid||!rows.length)return;
  lock.current=true;setBusy(true);setAttempted(true);setError('');
  try{
   const {data,error}=await supabase.rpc('import_expenses',{p_rows:rows.map(r=>r.value)});
   if(error)throw new Error(error.message);
   onImported(data.inserted+' expenses imported. '+(data.reused?data.reused+' already saved on an earlier attempt. ':'')+'Attach receipts from the expense register.');
  }catch(e){setError((e instanceof Error?e.message:'Import confirmation unavailable')+'. Retry this same batch or close and refresh before uploading another file.');}
  finally{lock.current=false;setBusy(false);}
 }
 return <Modal isOpen title="Bulk upload expenses" maxWidth="max-w-5xl" onClose={()=>{if(!lock.current&&(!attempted||confirm('An import was attempted. Close and refresh the register to verify its result?')))onClose();}}>
  <div className="space-y-4">
   <p className="text-sm text-slate-600">Download the template, enter actual INR expenses (up to 200 rows), then upload and review before saving. All rows must pass validation. Attach receipts after import.</p>
   <div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={()=>saveBlob(new Blob([workbook([],accounts.map(a=>a.name)).buffer as ArrayBuffer],{type:xlsx}),'RapidNest-expense-template.xlsx')}><Download size={16}/> Excel template</Button><Button variant="secondary" onClick={()=>saveBlob(new Blob([headers.map(csvCell).join(',')+'\r\n'],{type:'text/csv;charset=utf-8'}),'RapidNest-expense-template.csv')}>CSV template</Button></div>
   <label className="block border border-dashed rounded-lg p-4"><span className="flex gap-2 items-center font-medium"><Upload size={16}/> Expense spreadsheet</span><input aria-label="Expense spreadsheet" type="file" accept=".xlsx,.csv" disabled={busy||attempted} className="block mt-2 max-w-full" onChange={e=>void load(e.target.files?.[0])}/></label>
   {error&&<p role="alert" className="text-red-700 bg-red-50 p-3 rounded">{error}</p>}
   {!!rows.length&&<><div className="flex flex-wrap justify-between gap-2"><strong>{filename}: {rows.length-invalid} valid, {invalid} invalid · ₹{total.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}</strong>{invalid>0&&<Button variant="secondary" onClick={()=>saveBlob(new Blob([errorCsv(rows)],{type:'text/csv;charset=utf-8'}),'expense-import-errors.csv')}>Download errors</Button>}</div>
   <div className="table-scroll max-h-80"><table className="finance-table"><thead><tr><th>Row</th>{headers.map(h=><th key={h}>{h}</th>)}<th>Validation</th></tr></thead><tbody>{rows.map(r=><tr key={r.line}><td>{r.line}</td>{headers.map((h,i)=><td className="whitespace-normal break-words" key={h}>{r.cells[i]}</td>)}<td className={r.error?'text-red-700':'text-teal-700'}>{r.error||'Ready'}</td></tr>)}</tbody></table></div>
   {invalid>0&&<p className="text-sm text-red-700">Correct the errors in your file and upload again. Nothing has been saved.</p>}
   <Button disabled={busy||invalid>0} onClick={()=>void submit()}>{busy?'Saving…':attempted?'Retry same import':'Confirm import ('+rows.length+')'}</Button></>}
  </div>
 </Modal>
}
