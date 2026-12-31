import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const A='00000000-0000-0000-0000-000000000001', B='00000000-0000-0000-0000-000000000002';
const CA='10000000-0000-0000-0000-000000000001', CB='10000000-0000-0000-0000-000000000002';
const I='20000000-0000-0000-0000-000000000001', L='20000000-0000-0000-0000-000000000002', X='20000000-0000-0000-0000-000000000003', R='20000000-0000-0000-0000-000000000004';
const req=n=>'30000000-0000-0000-0000-'+String(n).padStart(12,'0');
const dir = new URL('../supabase/migrations/',import.meta.url);
const files=readdirSync(dir).filter(f=>f.endsWith('.sql')).sort();
const migration=files.find(f=>f.includes('phase34'));
test('phase 3/4 additive migration, receipt ledger and protections in seeded PostgreSQL',async t=>{
  const db=new PGlite();await db.waitReady;
  try{
    await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO anon,authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO anon,authenticated;
    CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
    for(const f of files.filter(f=>f<migration)){await db.exec(readFileSync(new URL(f,dir),'utf8'));}
    await db.exec(`GRANT USAGE ON SCHEMA public TO authenticated,anon;
      GRANT SELECT,INSERT,UPDATE,DELETE ON public.invoices,public.invoice_items,public.clients,public.company_settings TO authenticated,anon;
      REVOKE DELETE ON public.clients FROM authenticated,anon;
      INSERT INTO auth.users VALUES ('${A}'),('${B}');
      INSERT INTO clients(id,user_id,name) VALUES ('${CA}','${A}','Customer A'),('${CB}','${B}','Customer B');
      INSERT INTO company_settings(user_id,company_name) VALUES ('${A}','RapidNest Test');
      INSERT INTO invoices(id,user_id,client_id,invoice_number,invoice_date,due_date,subtotal,tax,total,status,currency) VALUES
      ('${I}','${A}','${CA}','INV-2026-001','2026-11-01','2026-12-01',22600,0,22600,'Pending','DKK'),
      ('${L}','${A}','${CA}','INV-2026-002','2026-11-01','2026-12-01',11300,0,11300,'Paid','DKK'),
      ('${X}','${B}','${CB}','INV-2026-003','2026-11-01','2026-12-01',100,0,100,'Pending','USD'),
      ('${R}','${A}','${CA}','INV-2026-004','2026-11-01','2026-12-01',1000,0,1000,'Pending','INR');
      INSERT INTO invoice_items(invoice_id,description,quantity,price,total) VALUES ('${I}','Services',2,11300,22600);
      `);
    const snapshot=async()=>Object.fromEntries(await Promise.all(['invoices','invoice_items','clients','company_settings'].map(async table=>[table,(await db.query(`SELECT to_jsonb(t)${table==='invoices'?" - 'recorded_payment_total' - 'payment_legacy_paid'":''} AS row FROM ${table} t ORDER BY id`)).rows])));
    const before=await snapshot();
    await db.exec(readFileSync(new URL(migration,dir),'utf8'));
    // Simulate hosted default grants already present at creation without adding new grants after migration.
    const asUser=async(id)=>{await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('SET ROLE authenticated');};
    const asAdmin=async()=>{await db.exec('RESET ROLE');await db.exec("SELECT set_config('request.jwt.claim.sub','',false)");};
    const status=async(id)=>(await db.query('SELECT total::text,recorded_payment_total::text,status,payment_legacy_paid FROM invoices WHERE id=$1',[id])).rows[0];
    const record=async({invoice=I,applied=11300,credited=146000,charges=100,deductions=0,date='2026-12-30',reference='BANK-1',method='Bank transfer',notes='',request=req(1),version}={})=>{
      const expected=version===undefined?(await db.query('SELECT updated_at::text AS updated_at FROM invoices WHERE id=$1',[invoice])).rows[0]?.updated_at??null:version;
      return (await db.query('SELECT record_invoice_payment($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS result',[invoice,applied,credited,charges,deductions,date,reference,method,notes,request,expected])).rows[0].result;
    };
    const voidPayment=async(id,reason='Correction')=>(await db.query('SELECT void_invoice_payment($1,$2) AS result',[id,reason])).rows[0].result;
    let first,second;
    await t.test('all historical columns including updated_at unchanged and no receipts manufactured',async()=>{
      assert.deepEqual(await snapshot(),before);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM invoice_payments')).rows[0].n,0);
      assert.deepEqual(await status(L),{total:'11300.00',recorded_payment_total:'0.00',status:'Paid',payment_legacy_paid:null});
    });
    await asUser(A);
    await t.test('partial settlement preserves original amount, exact INR credit and charges',async()=>{
      first=await record();
      assert.equal(first.reused,false);
      assert.deepEqual(await status(I),{total:'22600.00',recorded_payment_total:'11300.00',status:'Pending',payment_legacy_paid:false});
      const p=(await db.query('SELECT currency,amount_applied::text,received_inr::text,bank_charges_inr::text,receipt_date::text FROM invoice_payments WHERE id=$1',[first.id])).rows[0];
      assert.deepEqual(p,{currency:'DKK',amount_applied:'11300.00',received_inr:'146000.00',bank_charges_inr:'100.00',receipt_date:'2026-12-30'});
    });
    await t.test('retry idempotent; conflicting payload, overpayment, future date and invalid precision rejected',async()=>{
      assert.equal((await record()).id,first.id);
      assert.equal((await record()).reused,true);
      await assert.rejects(record({credited:146001}),/different receipt/);
      await assert.rejects(record({request:req(2),applied:11300.01}),/exceeds/);
      await assert.rejects(record({request:req(2),version:'2000-01-01T00:00:00Z'}),/changed since/);
      await assert.rejects(record({request:req(2),credited:0}),/valid positive/);
      await assert.rejects(record({request:req(2),credited:1.001}),/valid positive/);
      await assert.rejects(record({request:req(2),date:'2099-01-01'}),/receipt date/);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM invoice_payments')).rows[0].n,1);
    });
    await t.test('full subsequent settlement marks Paid; invoice mutation and direct receipt writes blocked',async()=>{
      second=await record({request:req(2),credited:149000,reference:'BANK-2'});
      assert.deepEqual(await status(I),{total:'22600.00',recorded_payment_total:'22600.00',status:'Paid',payment_legacy_paid:false});
      await assert.rejects(db.query('UPDATE invoices SET recorded_payment_total=0 WHERE id=$1',[I]),/managed only/);
      await assert.rejects(db.query("UPDATE invoices SET currency='USD' WHERE id=$1",[I]),/active recorded payments/);
      await assert.rejects(db.query("UPDATE invoices SET status='Pending' WHERE id=$1",[I]),/settlement status/);
      await assert.rejects(db.query("UPDATE invoice_items SET price=1 WHERE invoice_id=$1",[I]),/active recorded payments/);
      await assert.rejects(db.query("DELETE FROM invoice_items WHERE invoice_id=$1",[I]),/active recorded payments/);
      await assert.rejects(db.query("UPDATE invoice_payments SET received_inr=1 WHERE id=$1",[first.id]));
      await assert.rejects(db.query("DELETE FROM invoice_payments WHERE id=$1",[first.id]));
      await assert.rejects(db.query("INSERT INTO invoice_payments(user_id,invoice_id,request_id,currency,amount_applied,received_inr,receipt_date) VALUES ($1,$2,$3,'DKK',1,1,current_date)",[A,I,req(90)]));
    });
    await t.test('void correction reopens balance; repeated void does not double reverse; historical legacy paid remains paid',async()=>{
      await voidPayment(second.id);assert.equal((await voidPayment(second.id)).reused,true);
      assert.equal((await status(I)).recorded_payment_total,'11300.00');assert.equal((await status(I)).status,'Pending');
      const legacy=await record({invoice:L,applied:5000,credited:65000,request:req(3)});
      assert.equal((await status(L)).status,'Paid');assert.equal((await status(L)).payment_legacy_paid,true);
      await voidPayment(legacy.id);assert.equal((await status(L)).status,'Paid');
      assert.equal((await db.query('SELECT count(*)::int AS n FROM invoice_payments WHERE voided_at IS NOT NULL')).rows[0].n,2);
    });
    await t.test('INR receipt must reconcile credit plus fees and deductions; old Paid action still works when untracked',async()=>{
      await assert.rejects(record({invoice:R,applied:1000,credited:900,charges:0,deductions:0,request:req(4)}),/must equal/);
      await record({invoice:R,applied:1000,credited:900,charges:30,deductions:70,request:req(4)});
      assert.equal((await status(R)).status,'Paid');
      const page=(await db.query("SELECT list_invoice_page('', 'All', '2026-12-31',0,25) AS result")).rows[0].result;
      assert.equal(page.rows.find(x=>x.id===I).recorded_payment_total,11300);
      assert.equal(page.rows.find(x=>x.id===I).status,'Overdue');
      const partial=(await db.query("SELECT list_invoice_page('', 'Partial', '2026-12-31',0,25) AS result")).rows[0].result;
      assert.deepEqual(partial.rows.map(x=>x.id),[I]);
    });
    await t.test('cross-owner and anonymous writes and reads rejected, including direct private RPC',async()=>{
      await asUser(B);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM invoice_payments')).rows[0].n,0);
      await assert.rejects(record({invoice:I,request:req(5)}),/access denied/);
      await assert.rejects(voidPayment(first.id),/access denied/);
      await assert.rejects(db.query('SELECT finance_private.void_invoice_payment($1,$2)',[first.id,'bad']),/access denied/);
      await assert.rejects(db.query('SELECT * FROM finance_private.invoice_number_counters'));
      await asAdmin();await db.exec('SET ROLE anon');
      await assert.rejects(db.query('SELECT * FROM invoice_payments'));
      await assert.rejects(record({request:req(6)}));
      await assert.rejects(voidPayment(first.id));
      await asUser(A);
    });
    await t.test('injected post-insert failure rolls receipt, invoice summary and request back together',async()=>{
      await asAdmin();
      await db.exec(`CREATE FUNCTION public.test_payment_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.recorded_payment_total=22600 AND OLD.recorded_payment_total=11300 THEN RAISE EXCEPTION 'Injected failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER zz_payment_fail BEFORE UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.test_payment_fail();`);
      await asUser(A);
      await assert.rejects(record({request:req(7)}),/Injected failure/);
      assert.equal((await status(I)).recorded_payment_total,'11300.00');
      assert.equal((await db.query('SELECT count(*)::int AS n FROM invoice_payments WHERE request_id=$1',[req(7)])).rows[0].n,0);
      await asAdmin();await db.exec('DROP TRIGGER zz_payment_fail ON public.invoices');
      await asUser(A);await record({request:req(7)});assert.equal((await status(I)).status,'Paid');
    });
    await t.test('old Phase 1 save RPC remains authorized and creates clean unpaid invoices',async()=>{
      const result=(await db.query("SELECT save_invoice_v2(NULL,$1,'2026-12-01','2026-12-31','DKK',0,'Duplicate test',$2,NULL,$3) AS result",[CA,JSON.stringify([{description:'Service',quantity:2,price:11300}]),req(20)])).rows[0].result;
      assert.equal((await status(result.id)).recorded_payment_total,'0.00');
      assert.equal((await status(result.id)).status,'Pending');
      await db.query("UPDATE invoices SET status='Paid' WHERE id=$1",[result.id]);
      assert.equal((await status(result.id)).status,'Paid');
    });
  }finally{await db.close();}
});
