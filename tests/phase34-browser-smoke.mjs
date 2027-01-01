/** Synthetic, isolated Chromium tests. No live auth/database/hosting traffic. */
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
const port=4180,base='http://127.0.0.1:'+port,api='http://127.0.0.1:54321';
const uid='00000000-0000-0000-0000-000000000001';
const user={id:uid,aud:'authenticated',role:'authenticated',email:'test@example.invalid',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
const token=[JSON.stringify({alg:'HS256',typ:'JWT'}),JSON.stringify({sub:uid,exp:Math.floor(Date.now()/1000)+86400*365,role:'authenticated',aal:'aal2'}),'test'].map(x=>Buffer.from(x).toString('base64url')).join('.');
const session={access_token:token,refresh_token:'fake-refresh',expires_at:Math.floor(Date.now()/1000)+86400*365,expires_in:86400*365,token_type:'bearer',user};
const clients=['Datentio Test','India Test'].map((name,i)=>({id:'client-'+i,user_id:uid,name,email:'test@example.invalid',address:'Test address',phone:null,archived_at:null}));
const settings={id:'settings',user_id:uid,company_name:'RapidNest Test',company_address:'Test address',company_email:'test@example.invalid',company_phone:'',logo_url:api+'/mock-brand.png',signature_url:api+'/mock-brand.png'};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9m0AAAAASUVORK5CYII=','base64');
const inv=(n,currency,total,status,invoice_date,due_date,client=0)=>({id:'inv-'+n,invoice_number:'INV-'+n,user_id:uid,client_id:clients[client].id,client:clients[client],invoice_date,due_date,created_at:invoice_date+'T10:00:00Z',updated_at:invoice_date+'T10:01:00Z',currency,total,subtotal:total,tax:0,status,recorded_payment_total:0,payment_legacy_paid:null,notes:'Test invoice',invoice_items:[{id:'item-'+n,description:'Dedicated development services',quantity:2,price:total/2,total,line_position:1}]});
const rows=[inv('101','DKK',22600,'Pending','2026-11-01','2026-12-01'),inv('102','INR',150000,'Paid','2026-12-01','2026-12-31',1),inv('103','DKK',11300,'Paid','2026-12-02','2026-12-31'),inv('104','DKK',900,'Pending','2026-12-03','2027-01-10')];
rows[3].invoice_items=Array.from({length:90},(_,i)=>({id:'long-'+i,description:'Service line '+(i+1)+' — detailed project delivery and support',quantity:1,price:10,total:10,line_position:i+1}));
rows[3].notes='Final notes after line 90.';
const receipts=[],calls=[];let simulateLost=true;
const sync=invoice=>{invoice.recorded_payment_total=receipts.filter(p=>p.invoice_id===invoice.id&&!p.voided_at).reduce((s,p)=>s+p.amount_applied,0);invoice.status=invoice.payment_legacy_paid||invoice.recorded_payment_total===invoice.total?'Paid':'Pending';};
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'],{cwd:new URL('../',import.meta.url),env:{...process.env,VITE_SUPABASE_URL:api,VITE_SUPABASE_ANON_KEY:'mock-anon-key'},stdio:'pipe'});
const temp=await mkdtemp(join(tmpdir(),'rapidnest-phase34-'));let browser;
const capture=async(page,name)=>{if(process.env.PHASE34_SCREENSHOT_DIR){await mkdir(process.env.PHASE34_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:join(process.env.PHASE34_SCREENSHOT_DIR,name+'.png'),fullPage:true});}};
try{
 let ready=false;for(let i=0;i<100;i++){try{if((await fetch(base)).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,200));}assert.ok(ready);
 browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:1366,height:900},timezoneId:'Asia/Kolkata',acceptDownloads:true});
 await context.addInitScript(({session})=>localStorage.setItem('sb-127-auth-token',JSON.stringify(session)),{session});
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin===base)return route.continue();
  if(url.origin!==api)return route.abort();
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','content-type':'application/json'};
  const fulfill=(data,status=200)=>route.fulfill({status,headers,body:JSON.stringify(data)});
  if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
  if(url.pathname==='/mock-brand.png')return route.fulfill({status:200,headers:{...headers,'content-type':'image/png'},body:png});

  if(url.pathname==='/rest/v1/rpc/finance_access_status')return fulfill({approved:true,require_mfa:true});
  if(url.pathname==='/auth/v1/user')return fulfill(user);
  if(url.pathname==='/rest/v1/company_settings')return fulfill(req.headers().accept?.includes('object')?settings:[settings]);
  if(url.pathname==='/rest/v1/clients')return fulfill(clients);
  if(url.pathname==='/rest/v1/rpc/list_invoice_page')return fulfill({rows,total:rows.length});
  if(['/rest/v1/finance_accounts','/rest/v1/finance_entries','/rest/v1/finance_statements'].includes(url.pathname))return fulfill([]);
    if(url.pathname==='/rest/v1/invoice_payments'){
    const i=url.searchParams.get('invoice_id');
    return fulfill(i?receipts.filter(p=>'eq.'+p.invoice_id===i):receipts.filter(p=>!p.voided_at));
  }
  if(url.pathname==='/rest/v1/rpc/record_invoice_payment'){
    const p=req.postDataJSON();assert.ok(p.p_expected_updated_at);calls.push(p);
    const previous=receipts.find(r=>r.request_id===p.p_request_id);
    if(previous)return fulfill({id:previous.id,reused:true});
    const invoice=rows.find(i=>i.id===p.p_invoice_id);
    invoice.payment_legacy_paid=invoice.payment_legacy_paid??invoice.status==='Paid';
    const r={id:'payment-'+(receipts.length+1),request_id:p.p_request_id,invoice_id:invoice.id,currency:invoice.currency,amount_applied:p.p_amount_applied,received_inr:p.p_received_inr,bank_charges_inr:p.p_bank_charges_inr,deductions_inr:p.p_deductions_inr,receipt_date:p.p_receipt_date,reference:p.p_reference,payment_method:p.p_payment_method,notes:p.p_notes,created_at:'2026-12-31T07:00:00Z',voided_at:null,void_reason:null};
    receipts.push(r);sync(invoice);
    if(simulateLost){simulateLost=false;return fulfill({message:'Simulated lost confirmation. Retry the same request.'},400);}
    return fulfill({id:r.id,reused:false});
  }
  if(url.pathname==='/rest/v1/rpc/void_invoice_payment'){
    const id=req.postDataJSON().p_payment_id;
    const p=receipts.find(p=>p.id===id);p.voided_at='2026-12-31T08:00:00Z';sync(rows.find(i=>i.id===p.invoice_id));return fulfill({id});
  }
  if(url.pathname==='/rest/v1/rpc/save_invoice_v2'){
    const p=req.postDataJSON();
    assert.equal(p.p_invoice_id,null);assert.equal(p.p_expected_updated_at,null);assert.ok(p.p_request_id);assert.equal(p.p_currency,'DKK');
    assert.equal(p.p_items[0].description,'Dedicated development services');assert.equal(p.p_items[0].quantity,2);assert.equal(p.p_items[0].price,11300);
    const created=inv('105',p.p_currency,22600,'Pending',p.p_invoice_date,p.p_due_date);rows.push(created);
    return fulfill({id:created.id,invoice_number:created.invoice_number,reused:false});
  }
  if(url.pathname==='/rest/v1/invoices'){const id=url.searchParams.get('id');return fulfill(id?rows.find(i=>'eq.'+i.id===id):rows);}
  return fulfill({message:'Unexpected mock endpoint '+url.pathname},404);
 });
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.clock.setFixedTime(new Date('2026-12-31T06:00:00Z'));await page.goto(base);
 const kpi=name=>page.getByRole('region',{name,exact:true});
 const actual=()=>page.getByRole('region',{name:'Actual INR collections'});
 await actual().getByText('₹0.00',{exact:true}).first().waitFor();
 await page.getByLabel('Currency',{exact:true}).selectOption('DKK');await page.getByLabel('Period').selectOption('all');
 const recent=()=>page.getByRole('heading',{name:'Recent invoices'}).locator('..').locator('..').locator('..');
 await recent().getByRole('button',{name:'View invoice INV-101'}).click();
 const recordButton=()=>page.getByRole('button',{name:'Record payment',exact:true});
 await recordButton().click();
 const dialog=()=>page.getByRole('dialog',{name:'Record actual payment'});
 await dialog().getByLabel('Invoice amount settled (DKK)').fill('11300');
 await dialog().getByLabel('Actual INR credited').fill('146000');
 await dialog().getByLabel('Bank charges (INR)').fill('100');
 await dialog().getByLabel('Transaction reference (optional)').fill('PRIVATE-BANK-REF');
 await capture(page,'receipt-form-desktop');
 await dialog().getByRole('button',{name:'Save payment'}).click();
 await dialog().getByRole('alert').getByText(/Simulated lost confirmation/).waitFor();
 await dialog().getByRole('button',{name:'Save payment'}).click();
 await page.getByText('PRIVATE-BANK-REF',{exact:true}).waitFor();
 assert.equal(calls[0].p_request_id,calls[1].p_request_id);assert.equal(receipts.length,1);
 assert.equal(await page.getByRole('button',{name:'Edit Invoice'}).isDisabled(),true);
 await page.getByText(/Outstanding invoice balance:/).getByText(/DKK\s*11,300.00/).waitFor();
 await page.setViewportSize({width:390,height:844});
 await recordButton().click();
 await dialog().getByLabel('Actual INR credited').fill('149000');
 await dialog().getByLabel('Transaction reference (optional)').fill('BANK-2');
 await capture(page,'receipt-form-mobile');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
 await dialog().getByRole('button',{name:'Save payment'}).click();
 await page.getByText('BANK-2',{exact:true}).waitFor();assert.equal(rows[0].status,'Paid');assert.equal(rows[0].recorded_payment_total,22600);
 assert.equal(await recordButton().isDisabled(),true);
 await capture(page,'payment-history-mobile');
 await page.setViewportSize({width:1366,height:900});
 // Direct-download both PDF templates; no internal receipt data is exported.
 async function download(name,template='modern'){
   await page.getByLabel('Download PDF template').selectOption(template);
   const event=page.waitForEvent('download');await page.getByRole('button',{name:'Download PDF',exact:true}).click();
   const d=await event;assert.match(d.suggestedFilename(),/^Invoice-.*\.pdf$/);
   const path=join(process.env.PHASE34_SCREENSHOT_DIR||temp,name+'.pdf');if(process.env.PHASE34_SCREENSHOT_DIR)await mkdir(process.env.PHASE34_SCREENSHOT_DIR,{recursive:true});
   await d.saveAs(path);const bytes=await readFile(path);assert.ok(bytes.subarray(0,5).toString()==='%PDF-');
   const extraction=spawnSync('pdftotext',['-layout',path,'-'],{encoding:'utf8'});
   if(!extraction.error){assert.equal(extraction.status,0);assert.match(extraction.stdout,/RapidNest Test/);assert.doesNotMatch(extraction.stdout,/PRIVATE-BANK-REF|BANK-2|295,000/);}
   return {bytes,txt:extraction.error?null:extraction.stdout};
 }
 const modern=await download('invoice-modern');if(modern.txt)assert.match(modern.txt,/DKK 22,600\.00/);
 const classic=await download('invoice-classic','classic');assert.notDeepEqual(modern.bytes,classic.bytes);
 await page.getByRole('button',{name:'Duplicate invoice'}).click();
 await page.getByRole('heading',{name:'Duplicate Invoice'}).waitFor();
 await page.getByLabel('Currency',{exact:true}).waitFor();assert.equal(await page.getByLabel('Currency',{exact:true}).inputValue(),'DKK');assert.equal(await page.getByPlaceholder('Price').inputValue(),'11300');assert.equal(await page.getByLabel('Invoice Number').inputValue(),'Assigned when saved');assert.equal(await page.getByLabel('Invoice Date').inputValue(),'2026-12-31');
 await page.locator('form').getByRole('button',{name:'Create Invoice',exact:true}).click();await page.getByText('INV-105',{exact:true}).waitFor();assert.equal(rows[4].recorded_payment_total,0);assert.equal(receipts.length,2);
 await page.getByRole('button',{name:'Dashboard',exact:true}).click();
 await actual().getByText('₹2,95,000.00',{exact:true}).first().waitFor();
 await page.getByLabel('Currency',{exact:true}).selectOption('DKK');
 await kpi('Total invoiced').getByText(/DKK\s*34,800.00/).waitFor(); // December excludes the November source.
 await actual().getByText('₹2,95,000.00',{exact:true}).first().waitFor();
 await page.getByLabel('Client',{exact:true}).selectOption('client-1');
 await actual().getByText('No actual receipts recorded', {exact:false}).waitFor();
 await page.getByLabel('Client',{exact:true}).selectOption('__all__');
 await actual().getByText('₹2,95,000.00',{exact:true}).first().waitFor();
 await capture(page,'dashboard-collections-desktop');
 await page.setViewportSize({width:390,height:844});await capture(page,'dashboard-collections-mobile');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
 await page.setViewportSize({width:1366,height:900});
 await page.getByLabel('Period').selectOption('all');
 await recent().getByRole('button',{name:'View invoice INV-101'}).click();
 await page.getByRole('button',{name:'Void receipt'}).first().click();
 await page.getByText('Voided',{exact:true}).waitFor();assert.equal(rows[0].status,'Pending');assert.equal(rows[0].recorded_payment_total,11300);
 await page.getByRole('button',{name:'Dashboard',exact:true}).click();
 await actual().getByText(/₹1,(46|49),000.00/).first().waitFor();assert.equal(receipts.filter(r=>!r.voided_at).length,1);
 await page.getByLabel('Currency',{exact:true}).selectOption('DKK');
 await recent().getByRole('button',{name:'View invoice INV-104'}).click();
 await page.getByRole('button',{name:'Download PDF',exact:true}).waitFor();
 const multi=await download('invoice-multipage');
 assert.ok((multi.bytes.toString('latin1').match(/\/Type \/Page\b/g)||[]).length>1,'multipage PDF');
 if(multi.txt){assert.match(multi.txt,/Service line 90/);assert.match(multi.txt,/Final notes after line 90/);}
 assert.deepEqual(errors,[]);
 console.log('PASS: partial/full DKK receipts, lost-confirmation retry, mobile form, safe correction, receipt-date/client filters, legacy paid exclusion, duplicate with new number and no copied receipts, direct modern/classic branded PDFs, multipage line items and private receipt data excluded');
}finally{if(browser)await browser.close();server.kill();await rm(temp,{recursive:true,force:true});}
