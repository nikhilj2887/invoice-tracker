import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
const A='00000000-0000-0000-0000-000000000001', B='00000000-0000-0000-0000-000000000002';
const C='10000000-0000-0000-0000-000000000001', I='20000000-0000-0000-0000-000000000001';
const req=n=>'30000000-0000-0000-0000-'+String(n).padStart(12,'0');
const dir=new URL('../supabase/migrations/',import.meta.url),files=readdirSync(dir).filter(f=>f.endsWith('.sql')).sort(),migration=files.find(f=>f.includes('phase56'));
test('phase 5/6 migration, cashbook and receipt evidence in isolated seeded PostgreSQL',async t=>{
 const db=new PGlite(); await db.waitReady;
 try {
  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
   CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   GRANT USAGE ON SCHEMA auth TO anon,authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO anon,authenticated;
   CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
   CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,bucket_id text,name text,UNIQUE(bucket_id,name));
   ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
   GRANT USAGE ON SCHEMA storage TO authenticated,anon;
   GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated,anon;
   CREATE POLICY simulate_legacy_broad_storage ON storage.objects FOR ALL TO authenticated,anon USING (true) WITH CHECK (true);`);
  for(const f of files.filter(f=>f<migration))await db.exec(readFileSync(new URL(f,dir),'utf8'));
  await db.exec(`GRANT USAGE ON SCHEMA public TO authenticated,anon;
    GRANT SELECT,INSERT,UPDATE,DELETE ON public.invoices,public.invoice_items,public.clients,public.company_settings TO authenticated,anon;
    INSERT INTO auth.users VALUES ('${A}'),('${B}');
    INSERT INTO clients(id,user_id,name) VALUES ('${C}','${A}','Customer A');
    INSERT INTO company_settings(user_id,company_name) VALUES ('${A}','RapidNest Test');
    INSERT INTO invoices(id,user_id,client_id,invoice_number,invoice_date,due_date,subtotal,tax,total,status,currency)
    VALUES ('${I}','${A}','${C}','INV-2026-001','2026-11-01','2026-12-01',22600,0,22600,'Pending','DKK');
    INSERT INTO invoice_items(invoice_id,description,quantity,price,total) VALUES ('${I}','Services',2,11300,22600);`);
  const asUser=async id=>{await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('SET ROLE authenticated');};
  const admin=async()=>{await db.exec('RESET ROLE');await db.exec("SELECT set_config('request.jwt.claim.sub','',false)");};
  await asUser(A);
  const ver=(await db.query('SELECT updated_at::text AS v FROM invoices WHERE id=$1',[I])).rows[0].v;
  const receipt=(await db.query('SELECT record_invoice_payment($1,11300,146000,100,0,$2,$3,$4,$5,$6,$7) AS result',[I,'2026-12-15','BANK-1','Bank transfer','',req(1),ver])).rows[0].result.id;
  await admin();
  const snapshot=async()=>Object.fromEntries(await Promise.all(['invoices','invoice_items','clients','company_settings','invoice_payments'].map(async table=>[table,(await db.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY id`)).rows])));
  const before=await snapshot();await db.exec(readFileSync(new URL(migration,dir),'utf8'));
  const mutate=async(action,data)=> (await db.query('SELECT mutate_cashbook($1,$2::jsonb) AS result',[action,JSON.stringify(data)])).rows[0].result;
  const account=(n,name,amount='10000',date='2026-12-01')=>mutate('create_account',{request_id:req(n),name,kind:'Bank',date,amount});
  let bank,cash,expense,link,statement;
  const entry=(n,kind,amount='1000',extra={})=>mutate('record_entry',{request_id:req(n),kind,account_id:bank,amount,date:'2026-12-20',category:'Hosting',counterparty:'Vendor',...extra});
  const total=async(id,date='2026-12-31')=>(await db.query(`SELECT (a.opening_balance+coalesce(sum(CASE WHEN e.destination_id=a.id THEN e.amount WHEN e.kind IN ('expense','withdrawal','transfer') THEN -e.amount ELSE e.amount END),0))::text AS total
  FROM finance_accounts a LEFT JOIN finance_entries e ON (e.account_id=a.id OR e.destination_id=a.id) AND e.voided_at IS NULL AND e.entry_date<=$2 WHERE a.id=$1 GROUP BY a.id`,[id,date])).rows[0]?.total;
  await t.test('all existing invoices, receipts and settings unchanged; no accounts or transactions fabricated',async()=>{
    assert.deepEqual(await snapshot(),before);assert.equal((await db.query('SELECT count(*)::int AS n FROM finance_entries')).rows[0].n,0);
    assert.equal((await db.query("SELECT public FROM storage.buckets WHERE id='finance-receipts'")).rows[0].public,false);
  });
  await asUser(A);
  await t.test('opening balances, idempotent account creation and exact precision',async()=>{
    bank=(await account(2,'Operating account','10000.00')).id;cash=(await account(3,'Cash','0')).id;
    assert.equal((await account(2,'Operating account','10000.00')).id,bank);
    await assert.rejects(account(2,'Different','1'),/different account/);
    await assert.rejects(account(4,'Bad amount','1.001'),/valid INR/);
    await assert.rejects(account(4,'Bad date','1','2099-01-01'),/valid actual date/);
    assert.equal(await total(bank),'10000.00');
  });
  await t.test('expense, retry and transfer post exactly once with two-sided balances',async()=>{
    expense=(await entry(5,'expense','2000.55')).id;assert.equal((await entry(5,'expense','2000.55')).id,expense);
    await assert.rejects(entry(5,'expense','2001'),/different transaction/);
    await entry(6,'transfer','1000',{destination_id:cash});
    await entry(7,'funding','500');
    await entry(8,'other_income','100.25');
    await entry(9,'withdrawal','50');
    assert.equal(await total(bank),'7549.70');assert.equal(await total(cash),'1000.00');
    await assert.rejects(entry(10,'expense','0'),/positive/);
    await assert.rejects(entry(10,'expense','1',{counterparty:''}),/category and payee/);
    await assert.rejects(entry(10,'expense','1',{date:'2026-11-30'}),/predates/);
    await assert.rejects(entry(10,'transfer','1',{destination_id:bank}),/different owned/);
  });
  await t.test('link Phase 4 receipt uses canonical amount/date, and one active allocation per receipt',async()=>{
    link=(await entry(11,'invoice_receipt','1',{payment_id:receipt,date:'2026-12-30'})).id;
    const row=(await db.query('SELECT amount::text,entry_date::text,reference FROM finance_entries WHERE id=$1',[link])).rows[0];
    assert.deepEqual(row,{amount:'146000.00',entry_date:'2026-12-15',reference:'BANK-1'});
    assert.equal(await total(bank),'153549.70');
    assert.equal((await entry(11,'invoice_receipt','99',{payment_id:receipt})).id,link);
    await assert.rejects(entry(12,'invoice_receipt','1',{payment_id:receipt}),/already allocated/);
  });
  await t.test('manual statement checkpoint is not a balancing transaction; corrections are non-destructive',async()=>{
    statement=(await mutate('record_statement',{request_id:req(13),account_id:bank,date:'2026-12-31',amount:'153549.70',reference:'December'})).id;
    assert.equal(await total(bank),'153549.70');
    await assert.rejects(mutate('record_statement',{request_id:req(14),account_id:bank,date:'2026-12-31',amount:'1'}),/active statement/);
    await mutate('void_statement',{id:statement,reason:'Mistyped closing'});
    await mutate('record_statement',{request_id:req(15),account_id:bank,date:'2026-12-31',amount:'153550.00'});
    assert.equal(await total(bank),'153549.70');
  });
  await t.test('private receipt upload policy, document attachment and immutable evidence',async()=>{
    const path=A+'/'+expense+'/receipt.pdf';
    await assert.rejects(mutate('attach_receipt',{id:expense,path}),/Upload the receipt/);
    await assert.rejects(db.query("INSERT INTO storage.objects(bucket_id,name) VALUES ('finance-receipts',$1)",[B+'/'+expense+'/receipt.pdf']));
    await db.query("INSERT INTO storage.objects(bucket_id,name) VALUES ('finance-receipts',$1)",[path]);
    await mutate('attach_receipt',{id:expense,path});
    assert.equal((await db.query('SELECT attachment_path FROM finance_entries WHERE id=$1',[expense])).rows[0].attachment_path,path);
    assert.equal((await db.query("DELETE FROM storage.objects WHERE name=$1 RETURNING id",[path])).rows.length,0);
    assert.equal((await db.query("UPDATE storage.objects SET name='changed' WHERE name=$1 RETURNING id",[path])).rows.length,0);
  });
  await t.test('owner isolation, anonymous denial, direct writes denied even through private routine',async()=>{
    await assert.rejects(db.query('UPDATE finance_entries SET amount=1 WHERE id=$1',[expense]));
    await assert.rejects(db.query('DELETE FROM finance_accounts WHERE id=$1',[bank]));
    await asUser(B);assert.equal((await db.query('SELECT count(*)::int AS n FROM finance_entries')).rows[0].n,0);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id='finance-receipts'")).rows[0].n,0);
    const other=(await account(30,'Other owner','0')).id;
    await assert.rejects(entry(31,'expense','1'),/access denied/);
    await assert.rejects(entry(31,'invoice_receipt','1',{account_id:other,payment_id:receipt}),/access denied/);
    await assert.rejects(db.query('SELECT finance_private.mutate_cashbook($1,$2::jsonb)',['void_entry',JSON.stringify({id:expense,reason:'bad'})]),/access denied/);
    await admin();await db.exec('SET ROLE anon');
    await assert.rejects(db.query('SELECT * FROM finance_entries'));
    assert.equal((await db.query("SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id='finance-receipts'")).rows[0].n,0);
    await assert.rejects(mutate('record_entry',{}));await asUser(A);
  });
  await t.test('unallocation never voids receipt; reallocation then old receipt void atomically removes account credit',async()=>{
    await mutate('void_entry',{id:link,reason:'Wrong account'});
    assert.equal(await total(bank),'7549.70');assert.equal((await db.query('SELECT voided_at FROM invoice_payments WHERE id=$1',[receipt])).rows[0].voided_at,null);
    link=(await entry(16,'invoice_receipt','1',{payment_id:receipt,account_id:cash})).id;
    assert.equal(await total(cash),'147000.00');
    await db.query('SELECT void_invoice_payment($1,$2)',[receipt,'Correct bank credit']);
    assert.equal(await total(cash),'1000.00');
    assert.ok((await db.query('SELECT voided_at FROM finance_entries WHERE id=$1',[link])).rows[0].voided_at);
    await assert.rejects(entry(17,'invoice_receipt','1',{payment_id:receipt}),/Voided invoice receipt/);
  });
  await t.test('void expense restores balance exactly once; opening balances locked after activity',async()=>{
    await mutate('void_entry',{id:expense,reason:'Mistyped expense'});
    assert.equal((await mutate('void_entry',{id:expense,reason:'Retry'})).reused,true);
    assert.equal(await total(bank),'9550.25');
    const ver=(await db.query('SELECT updated_at::text AS v FROM finance_accounts WHERE id=$1',[bank])).rows[0].v;
    await assert.rejects(mutate('edit_account',{id:bank,name:'Bank',kind:'Bank',date:'2026-12-01',amount:'1',expected_updated_at:ver}),/locked after activity/);
    await mutate('edit_account',{id:bank,name:'Bank renamed',kind:'Bank',date:'2026-12-01',amount:'10000',expected_updated_at:ver});
    assert.equal(await total(bank),'9550.25');
  });
 } finally {await db.close();}
});
