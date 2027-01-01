/** Isolated mock browser smoke; all network traffic to synthetic API. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';
const port=4186,base='http://127.0.0.1:'+port,api='http://127.0.0.1:54321';
const uid='00000000-0000-0000-0000-000000000001';
const user={id:uid,aud:'authenticated',role:'authenticated',email:'test@example.invalid',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
const token=[JSON.stringify({alg:'HS256',typ:'JWT'}),JSON.stringify({sub:uid,exp:Math.floor(Date.now()/1000)+86400*365,role:'authenticated',aal:'aal2'}),'test'].map(x=>Buffer.from(x).toString('base64url')).join('.');
const session={access_token:token,refresh_token:'fake-refresh',expires_at:Math.floor(Date.now()/1000)+86400*365,expires_in:86400*365,token_type:'bearer',user};
const client={id:'client-1',user_id:uid,name:'Datentio Test',email:'test@example.invalid',address:'Test address',phone:null,archived_at:null};
const invoices=[{id:'inv-1',user_id:uid,invoice_number:'INV-101',client_id:client.id,client,invoice_date:'2026-11-01',due_date:'2026-12-01',created_at:'2026-11-01T10:00:00Z',updated_at:'2026-12-15T10:00:00Z',currency:'DKK',total:22600,subtotal:22600,tax:0,status:'Pending',recorded_payment_total:11300,payment_legacy_paid:false,invoice_items:[]}];
const receipt={id:'receipt-1',invoice_id:'inv-1',currency:'DKK',amount_applied:11300,received_inr:146000,bank_charges_inr:100,deductions_inr:0,receipt_date:'2026-12-15',reference:'BANK-1',voided_at:null};
const receipts=[receipt],accounts=[],entries=[],statements=[],requests=new Map();
const pdf=Buffer.from('%PDF-1.4\nSynthetic supporting receipt\n');
let lost=true, failCashbook=false, storedPath='';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'],{cwd:new URL('../',import.meta.url),env:{...process.env,VITE_SUPABASE_URL:api,VITE_SUPABASE_ANON_KEY:'mock-anon-key'},stdio:'pipe'});
let browser;
try{
 let ready=false;for(let i=0;i<100;i++){try{if((await fetch(base)).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,200));}assert.ok(ready);
 browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Asia/Kolkata',acceptDownloads:true});
 await context.addInitScript(({session})=>localStorage.setItem('sb-127-auth-token',JSON.stringify(session)),{session});
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin===base)return route.continue();if(url.origin!==api)return route.abort();
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','content-type':'application/json'};
  const fulfill=(data,status=200)=>route.fulfill({status,headers,body:JSON.stringify(data)});
  if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});

  if(url.pathname==='/rest/v1/rpc/finance_access_status')return fulfill({approved:true,require_mfa:true});
  if(url.pathname==='/auth/v1/user')return fulfill(user);
  if(url.pathname==='/rest/v1/invoices')return fulfill(invoices);
  if(url.pathname==='/rest/v1/invoice_payments')return fulfill(receipts.filter(p=>!p.voided_at));
  if(url.pathname==='/rest/v1/finance_accounts')return failCashbook?fulfill({message:'Simulated unavailable migration'},500):fulfill(accounts);
  if(url.pathname==='/rest/v1/finance_entries')return fulfill([...entries].sort((a,b)=>b.entry_date.localeCompare(a.entry_date)));
  if(url.pathname==='/rest/v1/finance_statements')return fulfill(statements);
  if(url.pathname.startsWith('/storage/v1/object/')){
    if(req.method()==='POST'){storedPath=decodeURIComponent(url.pathname.split('/finance-receipts/')[1]);assert.equal(storedPath,uid+'/'+entries.find(e=>e.kind==='expense').id+'/receipt.pdf');return fulfill({Key:'finance-receipts/'+storedPath});}
    if(req.method()==='GET'){assert.ok(decodeURIComponent(url.pathname).endsWith(storedPath));return route.fulfill({status:200,headers:{...headers,'content-type':'application/pdf'},body:pdf});}
  }
  if(url.pathname==='/rest/v1/rpc/mutate_cashbook'){
    const {p_action:action,p_data:p}=req.postDataJSON();
    const existing=p.request_id&&requests.get(p.request_id);
    if(existing){assert.deepEqual(p,existing.payload);return fulfill({id:existing.id,reused:true});}
    let id;
    if(action==='create_account'){
      assert.ok(p.request_id);id='account-'+(accounts.length+1);accounts.push({id,name:p.name,kind:p.kind,opening_date:p.date,opening_balance:p.amount,updated_at:'2026-12-31T01:00:00Z'});
    }else if(action==='record_entry'){
      id='entry-'+(entries.length+1);
      if(p.kind==='invoice_receipt'){assert.equal(p.amount,undefined);assert.equal(p.payment_id,receipt.id);assert.ok(!entries.some(e=>e.payment_id===p.payment_id&&!e.voided_at));}
      entries.push({id,user_id:uid,kind:p.kind,account_id:p.account_id,destination_id:p.destination_id??null,payment_id:p.payment_id??null,entry_date:p.kind==='invoice_receipt'?receipt.receipt_date:p.date,amount:p.kind==='invoice_receipt'?receipt.received_inr:p.amount,category:p.kind==='invoice_receipt'?'Invoice receipt':p.category??'',counterparty:p.kind==='invoice_receipt'?'INV-101':p.counterparty??'',reference:p.kind==='invoice_receipt'?receipt.reference:p.reference??'',notes:p.notes??'',attachment_path:null,voided_at:null,void_reason:null});
    }else if(action==='record_statement'){
      id='statement-'+(statements.length+1);statements.unshift({id,account_id:p.account_id,statement_date:p.date,statement_balance:p.amount,reference:p.reference,voided_at:null,void_reason:null});
    }else if(action==='void_entry'){
      id=p.id;const e=entries.find(e=>e.id===id);e.voided_at='2026-12-31T08:00:00Z';e.void_reason=p.reason;
    }else if(action==='attach_receipt'){
      id=p.id;assert.equal(p.path,storedPath);entries.find(e=>e.id===id).attachment_path=p.path;
    }else return fulfill({message:'Unexpected action '+action},400);
    if(p.request_id)requests.set(p.request_id,{id,payload:p});
    if(action==='record_entry'&&p.kind==='expense'&&lost){lost=false;return fulfill({message:'Simulated confirmation lost. Retry.'},500);}
    return fulfill({id,reused:false});
  }
  return fulfill({message:'Unexpected mock endpoint '+url.pathname},404);
 });
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.clock.setFixedTime(new Date('2026-12-31T06:00:00Z'));await page.goto(base);
 const nav=async name=>{if(page.viewportSize().width<1024){await page.getByRole('button',{name:'Open navigation'}).click();await page.getByRole('dialog',{name:'Navigation'}).getByRole('button',{name,exact:true}).click();}else await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name,exact:true}).click();};
 const capture=async name=>{if(process.env.PHASE56_SCREENSHOT_DIR){await mkdir(process.env.PHASE56_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:join(process.env.PHASE56_SCREENSHOT_DIR,name+'.png'),fullPage:true});}};
 const noOverflow=async label=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),label+' must not overflow');
 const modal=()=>page.getByRole('dialog').filter({visible:true});
 const save=async()=>{await modal().getByRole('button',{name:'Save',exact:true}).click();await modal().waitFor({state:'hidden'});};
 const addAccount=async(name,kind,amount)=>{await page.getByRole('button',{name:'Add account',exact:true}).first().click();await modal().getByLabel('Account name').fill(name);await modal().getByLabel('Account type').selectOption(kind);await modal().getByLabel('Opening date').fill('2026-12-01');await modal().getByLabel('Opening INR balance').fill(amount);await save();await page.getByLabel(name+' balance',{exact:true}).waitFor();};
 await page.getByRole('heading',{name:'Dashboard',exact:true}).waitFor();
 await page.getByRole('region',{name:'Company cash flow'}).getByText('Not configured').first().waitFor();
 await nav('Bank Accounts');await page.getByText('Set up your company account first').waitFor();
 await addAccount('Operating bank','Bank','10000');await addAccount('Cash on hand','Cash','0');
 await page.getByRole('button',{name:'Allocate receipt'}).click();await modal().getByLabel('Account used').selectOption('account-1');await save();
 await page.getByLabel('Operating bank balance',{exact:true}).filter({hasText:'₹1,56,000.00'}).waitFor();
 await nav('Expenses');await page.getByRole('button',{name:'Add expense'}).click();
 await modal().getByLabel('Account used').selectOption('account-1');await modal().getByLabel('Transaction date').fill('2026-12-20');await modal().getByLabel('Amount (INR)').fill('1000.50');await modal().getByLabel('Expense category').selectOption('Hosting & infrastructure');await modal().getByLabel('Payee / vendor').fill('Synthetic hosting vendor');await modal().getByLabel('Reference (optional)').fill('HOST-DEC');
 await modal().getByRole('button',{name:'Save',exact:true}).click();await modal().getByRole('alert').getByText(/Simulated confirmation lost/).waitFor();await save();
 await page.getByRole('region',{name:'Total expenses'}).getByText('₹1,000.50').waitFor();assert.equal(entries.filter(e=>e.kind==='expense').length,1);
 await page.getByRole('button',{name:'Attach receipt'}).click();await modal().getByLabel('Receipt file').setInputFiles({name:'receipt.pdf',mimeType:'application/pdf',buffer:pdf});await modal().getByRole('button',{name:'Upload receipt'}).click();await modal().waitFor({state:'hidden'});
 await page.getByRole('button',{name:'Receipt',exact:true}).waitFor();const download=page.waitForEvent('download');await page.getByRole('button',{name:'Receipt',exact:true}).click();const doc=await download;assert.deepEqual(await readFile(await doc.path()),pdf);
 const exp=page.waitForEvent('download');await page.getByRole('button',{name:'Export CSV'}).click();assert.match(await readFile(await (await exp).path(),'utf8'),/Synthetic hosting vendor/);
 await capture('expenses-desktop');await noOverflow('expense desktop');
 await nav('Bank Accounts');
 const record=async(kind,amount,dest)=>{await page.getByRole('button',{name:'Record transaction'}).click();await modal().getByLabel('Transaction type').selectOption(kind);await modal().getByLabel(kind==='transfer'?'Source account':'Account used').selectOption('account-1');if(dest)await modal().getByLabel('Destination account').selectOption(dest);await modal().getByLabel('Transaction date').fill('2026-12-30');await modal().getByLabel('Amount (INR)').fill(amount);await save();};
 await record('transfer','5000','account-2');await record('other_income','200');await record('funding','1000');
 await page.getByLabel('Operating bank balance',{exact:true}).filter({hasText:'₹1,51,199.50'}).waitFor();await page.getByLabel('Cash on hand balance',{exact:true}).filter({hasText:'₹5,000.00'}).waitFor();
 await page.getByRole('button',{name:'Reconcile statement'}).click();await modal().getByLabel('Account',{exact:true}).selectOption('account-1');await modal().getByLabel('Actual statement balance (INR)').fill('151199.50');await modal().getByText(/Difference/).waitFor();await save();
 await page.getByRole('heading',{name:'Statement reconciliation history'}).waitFor();await page.getByText('Matched',{exact:true}).first().waitFor();
 await capture('bank-desktop');await noOverflow('bank desktop');
 await nav('Dashboard');const cashflow=page.getByRole('region',{name:'Company cash flow'});await cashflow.getByText('₹1,46,200.00').first().waitFor();await cashflow.getByText('₹1,000.50').first().waitFor();await cashflow.getByText('₹1,45,199.50').first().waitFor();
 await capture('dashboard-desktop');
 await page.setViewportSize({width:390,height:844});await nav('Expenses');await page.getByRole('button',{name:'Void',exact:true}).click();await modal().getByLabel('Correction reason').fill('Wrong expense');await modal().getByRole('button',{name:'Confirm correction'}).click();await modal().waitFor({state:'hidden'});await page.getByRole('region',{name:'Total expenses'}).getByText('₹0.00').waitFor();await noOverflow('expense mobile');
 await page.getByLabel('Include voided records').check();await page.getByText(/Voided · Wrong expense/).waitFor();await capture('expenses-mobile');
 await nav('Bank Accounts');await page.getByLabel('Operating bank balance',{exact:true}).filter({hasText:'₹1,52,200.00'}).waitFor();await page.getByText('Difference -₹1,000.50',{exact:true}).waitFor();await noOverflow('bank mobile');await capture('bank-mobile');
 await page.setViewportSize({width:320,height:750});await noOverflow('bank 320');
 // Missing cashbook schema must not pretend there are zero balances or break old billing metrics.
 failCashbook=true;await nav('Dashboard');await page.getByRole('region',{name:'Company cash flow'}).getByText(/Cash flow unavailable/).waitFor();await page.getByRole('region',{name:'Total invoiced'}).waitFor();failCashbook=false;await page.getByRole('region',{name:'Company cash flow'}).getByRole('button',{name:'Retry'}).click();await page.getByRole('region',{name:'Company cash flow'}).getByText('₹1,46,200.00').first().waitFor();await noOverflow('dashboard 320');
 assert.deepEqual(errors,[]);
 console.log('PASS: account setup, receipt allocation, expense retry, private supporting receipt upload/download, CSV, transfer, other income, funding, matching/mismatching statement, void, cash flow, mobile and migration error/retry');
}finally{await browser?.close();server.kill();}
