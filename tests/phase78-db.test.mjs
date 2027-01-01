import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
const A='00000000-0000-0000-0000-000000000001', B='00000000-0000-0000-0000-000000000002';
const C='10000000-0000-0000-0000-000000000001', I='20000000-0000-0000-0000-000000000001';
const req=n=>'30000000-0000-0000-0000-'+String(n).padStart(12,'0');
const dir=new URL('../supabase/migrations/',import.meta.url),files=readdirSync(dir).filter(f=>f.endsWith('.sql')).sort(),migration=files.find(f=>f.includes('phase7_'));
test('phase 7/8 migration, access isolation and atomic expense batch',async t=>{
 const db=new PGlite(); await db.waitReady;
 try {
  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
   CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('aal',current_setting('request.jwt.claim.aal',true)) $$;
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

  const admin=async()=>{await db.exec('RESET ROLE');};
  const asUser=async(id,aal='aal2')=>{await admin();await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.aal',$2,false)",[id,aal]);await db.exec('SET ROLE authenticated');};
  const count=async(table)=>(await db.query('SELECT count(*)::int AS n FROM '+table)).rows[0].n;
  await asUser(A);
  const bank=(await db.query('SELECT mutate_cashbook($1,$2::jsonb) AS result',['create_account',JSON.stringify({request_id:req(1),name:'Operating bank',kind:'Bank',date:'2026-12-01',amount:10000})])).rows[0].result.id;
  await admin();
  const signature='signatures/'+A+'-signature-123.png';
  await db.query("INSERT INTO storage.objects(bucket_id,name) VALUES ('company-assets',$1)",[signature]);
  await db.query("UPDATE company_settings SET signature_url=$1 WHERE user_id=$2",['https://example.invalid/storage/v1/object/public/company-assets/'+signature,A]);
  const snapshot=async()=>Object.fromEntries(await Promise.all(['invoices','invoice_items','clients','company_settings','finance_accounts','finance_entries'].map(async table=>[table,(await db.query('SELECT to_jsonb(t) AS row FROM '+table+' t ORDER BY id')).rows])));
  const before=await snapshot();
  for(const f of files.filter(f=>f>=migration))await db.exec(readFileSync(new URL(f,dir),'utf8'));
  await t.test('existing financial data and stored assets preserved; company bucket private',async()=>{
   assert.deepEqual(await snapshot(),before);
   assert.equal((await db.query("SELECT public FROM storage.buckets WHERE id='company-assets'")).rows[0].public,false);
   assert.equal(await count('storage.objects'),1);
  });
  const third='00000000-0000-0000-0000-000000000003';await db.query('INSERT INTO auth.users VALUES ($1)',[third]);
  await t.test('unapproved users denied and old definer routine inaccessible',async()=>{
   await asUser(third);assert.equal(await count('invoices'),0);
   assert.equal((await db.query('SELECT finance_access_status() AS s')).rows[0].s.approved,false);
   await assert.rejects(db.query("SELECT mutate_cashbook('create_account','{}')"),/access denied/i);
   await assert.rejects(db.query("SELECT finance_private.mutate_cashbook_v1('create_account','{}')"),/permission denied/i);
   assert.equal(await count('storage.objects'),0);
  });
  await t.test('private signature owner only, anonymous blocked, MFA enforcement works',async()=>{
   await asUser(B);assert.equal(await count('storage.objects'),0);
   await asUser(A,'aal1');assert.equal(await count('storage.objects'),1);
   await admin();await db.exec('UPDATE finance_private.access_config SET enforce_mfa=true');await db.exec('SET ROLE anon');
   await assert.rejects(db.query('SELECT * FROM invoices'),/permission denied/i);assert.equal(await count('storage.objects'),0);
   await asUser(A,'aal1');assert.equal(await count('invoices'),0);assert.equal(await count('storage.objects'),0);
   await assert.rejects(db.query("SELECT mutate_cashbook('create_account','{}')"),/access denied/i);
   await asUser(A);assert.equal(await count('invoices'),1);assert.equal(await count('storage.objects'),1);
  });
  await t.test('previous invoice payment RPC remains functional through the new gate',async()=>{
   await asUser(A);
   const v=(await db.query('SELECT updated_at::text AS v FROM invoices WHERE id=$1',[I])).rows[0].v;
   const payment=(await db.query('SELECT record_invoice_payment($1,11300,146000,100,0,$2,$3,$4,$5,$6,$7) AS result',[I,'2026-12-15','BANK-1','Bank transfer','',req(21),v])).rows[0].result;
   assert.ok(payment.id);
   await asUser(A,'aal1');
   await assert.rejects(db.query('SELECT void_invoice_payment($1,$2)',[payment.id,'Test correction']),/access denied/i);
   await asUser(A);
   await db.query('SELECT void_invoice_payment($1,$2)',[payment.id,'Test correction']);
   assert.equal((await db.query('SELECT recorded_payment_total::text AS total FROM invoices WHERE id=$1',[I])).rows[0].total,'0.00');
  });
  const row=(n,amount=100.25,extra={})=>({request_id:req(n),account_id:bank,date:'2026-12-20',amount,category:'Other',counterparty:'Vendor '+n,reference:'ref '+n,notes:'',...extra});
  const batch=async rows=>(await db.query('SELECT import_expenses($1::jsonb) AS result',[JSON.stringify(rows)])).rows[0].result;
  await t.test('atomic import, exact INR, safe retry and duplicate rejection',async()=>{
   await asUser(A);const rows=[row(2),row(3,250.55)];
   assert.deepEqual(await batch(rows),{count:2,inserted:2,reused:0});
   assert.deepEqual(await batch(rows),{count:2,inserted:0,reused:2});
   assert.equal((await db.query('SELECT sum(amount)::text AS total FROM finance_entries')).rows[0].total,'350.80');
   await assert.rejects(batch([row(4,100.25,{counterparty:'Vendor 2',reference:'ref 2'})]),/duplicate/i);
   await assert.rejects(batch([row(5),row(6,0)]),/no rows saved/i);
   assert.equal(await count('finance_entries'),2);
   await assert.rejects(batch([row(7),row(7)]),/unique request ID/i);
   await asUser(B);await assert.rejects(batch([row(8)]),/account/i);assert.equal(await count('finance_entries'),0);
  });
 }finally{await db.close();}
});
