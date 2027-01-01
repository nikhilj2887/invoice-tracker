/** Optional Chromium smoke test. The REST/auth endpoints are mocked in the
 * browser; SQL/RLS/rollback are covered separately by phase1-db.test.mjs.
 * No production environment variables or network credentials are used. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const port = 4178;
const base = 'http://127.0.0.1:' + port;
const api = 'http://127.0.0.1:54321';
const uid = '00000000-0000-0000-0000-000000000001';
const clientId = '10000000-0000-0000-0000-000000000001';
const invoiceId = '20000000-0000-0000-0000-000000000001';
const user = { id: uid, aud: 'authenticated', role: 'authenticated', email: 'test@example.invalid', app_metadata: {}, user_metadata: {}, created_at:'2026-01-01T00:00:00Z' };
const token = [JSON.stringify({alg:'HS256',typ:'JWT'}), JSON.stringify({sub:uid,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated',aal:'aal2'}),'test'].map(x=>Buffer.from(x).toString('base64url')).join('.');
const session = { access_token:token, refresh_token:'fake-refresh',expires_at: Math.floor(Date.now()/1000)+3600,expires_in:3600,token_type:'bearer',user };
const client = {id:clientId,user_id:uid,name:'Datentio Test',email:null,address:null,phone:null,archived_at:null};
let invoices = [];
const calls = [];
const server = spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'], {
  cwd: new URL('../', import.meta.url),
  env: {...process.env,VITE_SUPABASE_URL:api,VITE_SUPABASE_ANON_KEY:'mock-anon-key'}, stdio:'pipe',
});
let browser;
try {
  let ready=false;
  for(let i=0;i<100;i++) {
    try { if ((await fetch(base)).ok) { ready=true; break; } } catch { /* wait for dev server */ }
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  assert.ok(ready && server.exitCode===null, 'Local Vite server ready');
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,args:['--no-sandbox']});
  const context=await browser.newContext({viewport:{width:1366,height:768}});
  await context.addInitScript(({session})=>localStorage.setItem('sb-127-auth-token',JSON.stringify(session)),{session});
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin===base) return route.continue();
    if(url.origin!==api) return route.abort();
    const method=route.request().method(), path=url.pathname;
    const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','content-type':'application/json'};
    const fulfill=(data,status=200)=>route.fulfill({status,headers,body:JSON.stringify(data)});
    if(method==='OPTIONS') return route.fulfill({status:204,headers});

  if(path==='/rest/v1/rpc/finance_access_status')return fulfill({approved:true,require_mfa:true});
  if(path==='/auth/v1/user') return fulfill(user);
    if(path==='/rest/v1/company_settings') {
      const setting={id:'settings',user_id:uid,company_name:'RapidNest Test',company_address:'Test address',company_email:'test@example.invalid',company_phone:'',logo_url:null,signature_url:null};
      return fulfill(route.request().headers().accept?.includes('object')?setting:[setting]);
    }
    if(path==='/rest/v1/clients' && method==='GET') return fulfill([client]);
    if(path==='/rest/v1/clients' && method==='PATCH') {
      Object.assign(client,route.request().postDataJSON());return fulfill({id:client.id});
    }
    if(path==='/rest/v1/rpc/list_invoice_page') {
      const p=route.request().postDataJSON();
      const data=invoices.filter(i=>!p.p_search || i.invoice_number.toLowerCase().includes(p.p_search.toLowerCase()) || client.name.toLowerCase().includes(p.p_search.toLowerCase()));
      return fulfill({rows:data.slice(p.p_offset,p.p_offset+p.p_limit),total:data.length});
    }
    if(path==='/rest/v1/rpc/save_invoice_v2') {
      const p=route.request().postDataJSON();calls.push(p);
      assert.equal(p.p_currency,'DKK');
      const invoice={id:invoiceId,user_id:uid,client_id:clientId,invoice_number:'INV-2027-001',invoice_date:p.p_invoice_date,due_date:p.p_due_date,currency:p.p_currency,status:'Pending',subtotal:p.p_items.reduce((a,x)=>a+x.quantity*x.price,0),tax:0,notes:p.p_notes,updated_at:'2027-01-01T00:01:00Z',created_at:'2027-01-01T00:00:00Z',client,invoice_items:p.p_items.map((x,i)=>({...x,id:String(i+1),line_position:i+1,total:x.quantity*x.price}))};
      invoice.total=invoice.subtotal;
      invoices=[invoice];return fulfill({id:invoice.id,invoice_number:invoice.invoice_number,reused:false});
    }
    if(['/rest/v1/finance_accounts','/rest/v1/finance_entries','/rest/v1/finance_statements'].includes(path)) return fulfill([]);
    if(path==='/rest/v1/invoice_payments') return fulfill([]);
    if(path==='/rest/v1/invoices' && method==='GET') return fulfill(route.request().headers().accept?.includes('object')?invoices[0]:invoices);
    return fulfill({message:'Unexpected mock endpoint '+method+' '+path},404);
  });
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror', error=>errors.push(error.message));
  page.on('dialog',d=>d.accept());
  await page.goto(base);
  await page.getByRole('heading',{name:'Dashboard'}).waitFor();
  await page.getByRole('button',{name:'Create Invoice',exact:true}).click();
  await page.getByLabel('Client',{exact:true}).selectOption(clientId);
  await page.getByLabel('Invoice Date').fill('2027-01-01');
  await page.getByLabel('Due Date').fill('2027-01-31');
  await page.getByLabel('Currency',{exact:true}).selectOption('DKK');
  await page.getByPlaceholder('Description').fill('Dedicated resource');
  await page.getByPlaceholder('Qty').fill('2');
  await page.getByPlaceholder('Price').fill('11300');
  await page.getByText(/DKK\s*22,600.00/).first().waitFor();
  await page.locator('form').getByRole('button',{name:'Create Invoice',exact:true}).click();
  await page.getByRole('heading',{name:'Invoices',exact:true}).waitFor();
  await page.getByText('INV-2027-001').waitFor();
  assert.equal(calls.length,1);
  assert.equal(calls[0].p_items[0].price,11300);
  assert.ok(calls[0].p_request_id);
  await page.getByRole('button',{name:'View',exact:true}).click();
  await page.getByRole('button',{name:'Edit Invoice'}).waitFor();
  const popupPromise=page.waitForEvent('popup');
  await page.getByRole('button',{name:'Print / Save PDF'}).click();
  const popup=await popupPromise;
  await popup.getByText('RapidNest Test',{exact:true}).waitFor();
  assert.match((await popup.locator('body').innerText()).replace(/\s+/g,' '),/DKK 22,600.00/);
  await popup.close();
  await page.getByRole('button',{name:'Edit Invoice'}).click();
  await page.getByPlaceholder('Description').waitFor();
  assert.equal(await page.getByLabel('Currency',{exact:true}).inputValue(),'DKK');
  await page.getByPlaceholder('Description').fill('Updated resource');
  await page.getByRole('button',{name:'Update Invoice'}).click();
  await page.getByText('INV-2027-001').waitFor();
  assert.equal(calls[1].p_invoice_id,invoiceId);
  assert.equal(calls[1].p_expected_updated_at,'2027-01-01T00:01:00Z');
  await page.getByRole('button',{name:'Clients',exact:true}).click();
  await page.getByRole('button',{name:'Archive client'}).click();
  await page.getByText('No active clients found.').waitFor();
  await page.getByRole('button',{name:'Archived clients'}).click();
  await page.getByRole('button',{name:'Restore client'}).click();
  await page.getByText('No archived clients.').waitFor();
  assert.equal(invoices.length,1);
  assert.deepEqual(errors,[]);
  console.log('PASS: isolated browser smoke — DKK create, save, list, PDF preview, edit, archive and restore');
} finally {
  if(browser) await browser.close();
  server.kill();
}
