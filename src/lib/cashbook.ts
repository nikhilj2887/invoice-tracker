import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { emptyCashbook, type Account, type Entry, type Statement, type Cashbook } from './financeMetrics';
import { errorMessage } from './errors';
async function readAll<T>(table:string,order:string):Promise<T[]> {
  const rows:T[]=[];
  for(let offset=0;;offset+=200) {
    const {data,error}=await supabase.from(table).select('*').order(order,{ascending:false}).order('id',{ascending:false}).range(offset,offset+199);
    if(error)throw error;
    rows.push(...data as T[]);
    if(data.length<200)return rows;
  }
}
export async function loadCashbook():Promise<Cashbook> {
  const [accounts,entries,statements]=await Promise.all([readAll<Account>('finance_accounts','name'),readAll<Entry>('finance_entries','entry_date'),readAll<Statement>('finance_statements','statement_date')]);
  return {accounts,entries,statements};
}
export function useCashbook(revision=0) {
  const [data,setData]=useState<Cashbook>(emptyCashbook),[loading,setLoading]=useState(true),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  useEffect(()=>{
    let alive=true; setLoading(true);setError('');
    loadCashbook().then(v=>{if(alive)setData(v);}).catch(e=>{if(alive)setError(errorMessage(e,'Company cashbook unavailable. Verify the finance migration and connection.'));}).finally(()=>{if(alive)setLoading(false);});
    return()=>{alive=false;};
  },[revision,retry]);
  return {data,loading,error,refresh:()=>setRetry(n=>n+1)};
}
export async function mutateCashbook(action:string,data:Record<string,unknown>) {
  const {data:result,error}=await supabase.rpc('mutate_cashbook',{p_action:action,p_data:data});
  if(error)throw error;
  const saved=result as {id:string;reused:boolean;voided?:boolean};
  if(saved.voided)throw new Error('This request was recorded and subsequently voided. Reload the cashbook before recording a replacement.');
  return saved;
}
const receiptBucket='finance-receipts';
export async function uploadExpenseReceipt(entry:Entry,file:File) {
  const mime:Record<string,string>={'application/pdf':'pdf','image/png':'png','image/jpeg':'jpg'};
  const ext=mime[file.type];
  if(!ext||file.size<=0||file.size>5*1024*1024)throw new Error('Choose a PDF, PNG or JPEG receipt up to 5 MB.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(!(ext==='pdf'?bytes.slice(0,5).join(',')==='37,80,68,70,45':ext==='png'?bytes.slice(0,8).join(',')==='137,80,78,71,13,10,26,10':bytes[0]===255&&bytes[1]===216&&bytes[2]===255))throw new Error('The file does not match its selected document type.');
  const path=entry.user_id+'/'+entry.id+'/receipt.'+ext;
  const {error}=await supabase.storage.from(receiptBucket).upload(path,file,{contentType:file.type,upsert:false});
  if(error) {
    // On a lost upload response, attach only if the remote file matches exactly.
    const existing=await supabase.storage.from(receiptBucket).download(path);
    if(existing.error||!existing.data||existing.data.size!==file.size)throw error;
    const old=new Uint8Array(await existing.data.arrayBuffer());
    if(old.some((value,i)=>value!==bytes[i]))throw new Error('A different receipt already exists at this path. Use the same file to retry.');
  }
  await mutateCashbook('attach_receipt',{id:entry.id,path});
}
export function saveBlob(blob:Blob,name:string) {
  const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export async function downloadExpenseReceipt(entry:Entry) {
  const path=entry.attachment_path;
  if(!path||!['pdf','png','jpg'].some(ext=>path===entry.user_id+'/'+entry.id+'/receipt.'+ext))throw new Error('Invalid receipt reference.');
  const {data,error}=await supabase.storage.from(receiptBucket).download(path);
  if(error)throw error;
  saveBlob(data,'expense-receipt-'+entry.entry_date+'.'+path.split('.').pop());
}
