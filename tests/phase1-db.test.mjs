import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const A='00000000-0000-0000-0000-000000000001';
const B='00000000-0000-0000-0000-000000000002';
const CA='10000000-0000-0000-0000-000000000001';
const CB='10000000-0000-0000-0000-000000000002';
const LEGACY='20000000-0000-0000-0000-000000000001';
const REQ = n => '30000000-0000-0000-0000-' + String(n).padStart(12,'0');
const migrationDir = new URL('../supabase/migrations/', import.meta.url);
const files = readdirSync(migrationDir).filter(n=>n.endsWith('.sql')).sort();

test('phase 1 migration and RPCs in an isolated, seeded PostgreSQL engine', async t => {
  const db = new PGlite();
  await db.waitReady;
  try {
    // Minimal local Supabase role/auth and storage metadata shims. No network,
    // actual project credentials, or real production records are used.
    await db.exec(`
      CREATE ROLE anon NOLOGIN;
      CREATE ROLE authenticated NOLOGIN;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
        $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated;
      GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
      CREATE SCHEMA storage;
      CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    `);
    for (const file of files.filter(n=>n < files.find(f=>f.includes('phase1_integrity')))) {
      await db.exec(readFileSync(new URL(file,migrationDir),'utf8'));
    }
    await db.exec(`
      GRANT USAGE ON SCHEMA public TO authenticated, anon;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, anon;
      INSERT INTO auth.users VALUES ('${A}'), ('${B}');
      INSERT INTO clients(id,user_id,name) VALUES ('${CA}','${A}','Datentio %, Denmark'), ('${CB}','${B}','Other client');
      INSERT INTO company_settings(user_id,company_name) VALUES ('${A}','RapidNest Test'), ('${B}','Other Company');
      INSERT INTO invoices(id,invoice_number,user_id,client_id,invoice_date,due_date,currency,status,subtotal,tax,total,notes)
        VALUES ('${LEGACY}','INV-2026-015','${A}','${CA}','2026-12-01','2026-12-30','DKK','Paid',11300,0,11300,'legacy');
      INSERT INTO invoices(invoice_number,user_id,client_id,invoice_date,due_date,currency,status,subtotal,total)
        VALUES ('INV-2026-1000','${B}','${CB}','2026-12-01','2026-12-30','USD','Pending',25,25);
      INSERT INTO invoice_items(invoice_id,description,quantity,price,total) VALUES ('${LEGACY}','Original',1,11300,11300);
      INSERT INTO invoices(invoice_number,invoice_date,due_date,currency,subtotal,total) VALUES ('LEGACY-UNOWNED','2026-12-01','2026-12-30','INR',10,10);
    `);
    // Reproduce observed production drift: the public client read policy
    // bypassed ownership and the original uniqueness/currency constraints were
    // absent. Keep fixture records, then confirm the migration reconciles both.
    await db.exec(`
      DROP POLICY "Users can delete own clients" ON public.clients;
      CREATE POLICY "Users can delete their clients" ON public.clients FOR DELETE TO PUBLIC USING (auth.uid()=user_id);
      CREATE POLICY "Enable read access for all users" ON public.clients FOR SELECT TO PUBLIC USING (true);
      ALTER TABLE public.invoices DROP CONSTRAINT invoices_invoice_number_key;
      ALTER TABLE public.invoices DROP CONSTRAINT invoices_currency_check;
    `);
    const tables=['clients','invoices','invoice_items','company_settings'];
    const snapshot = async () => {
      const result={};
      const exclusions={clients:" - 'archived_at' - 'updated_at'",invoices:" - 'updated_at' - 'client_request_id'",invoice_items:" - 'line_position'",company_settings:""};
      for (const table of tables) result[table]=(await db.query(`SELECT to_jsonb(t)${exclusions[table]} AS record FROM ${table} t ORDER BY id`)).rows;
      return result;
    };
    const before=await snapshot();
    await db.exec(readFileSync(new URL(files.find(n=>n.includes('phase1_integrity')),migrationDir),'utf8'));
    const after=await snapshot();
    await t.test('all historical business fields and row IDs preserved', async () => {
      assert.deepEqual(after,before);
      assert.equal((await db.query('SELECT updated_at FROM invoices WHERE id=$1',[LEGACY])).rows[0].updated_at,null);
    });
    async function asUser(id) {
      await db.exec('RESET ROLE');
      await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[id]);
      await db.exec('SET ROLE authenticated');
    }
    const asAdmin = async () => {
      await db.exec('RESET ROLE');
      await db.query("SELECT set_config('request.jwt.claim.sub','',false)");
    };
    const save = async ({id=null,client=CA,date='2026-12-31',due='2027-01-30',currency='DKK',rate=0,notes='Test',items=[{description:'Dedicated resource',quantity:2,price:11300}],version=null,request=REQ(1)}={}) =>
      (await db.query('SELECT save_invoice_v2($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10) AS result',
        [id,client,date,due,currency,rate,notes,JSON.stringify(items),version,request])).rows[0].result;
    await asUser(A);
    await t.test('observed production drift is reconciled without rewriting existing data', async () => {
      assert.deepEqual((await db.query('SELECT id FROM clients ORDER BY id')).rows,[{id:CA}]);
      await assert.rejects(db.query('UPDATE clients SET user_id=$1 WHERE id=$2',[B,CA]),/row-level security/);
      await assert.rejects(db.query('DELETE FROM clients WHERE id=$1',[CA]));
      await asUser(B);
      assert.deepEqual((await db.query('SELECT id FROM clients ORDER BY id')).rows,[{id:CB}]);
      await assert.rejects(db.query("INSERT INTO invoices(invoice_number,user_id,client_id,due_date,currency) VALUES ('INV-2026-015',$1,$2,'2027-02-01','USD')",[B,CB]),/unique constraint/);
      await assert.rejects(db.query("INSERT INTO invoices(invoice_number,user_id,client_id,due_date,currency) VALUES ('INV-2026-9999',$1,$2,'2027-02-01','XYZ')",[B,CB]),/check constraint/);
      await db.exec('RESET ROLE; SET ROLE anon');
      await assert.rejects(db.query('SELECT id FROM clients'),/permission denied/);
      await asUser(A);
    });
    let created;
    await t.test('DKK invoice save assigns next historical annual number and exact totals', async () => {
      created=await save();
      assert.equal(created.invoice_number,'INV-2026-1001');
      assert.equal((await db.query('SELECT total::text AS total FROM invoices WHERE id=$1',[created.id])).rows[0].total,'22600.00');
      const items=(await db.query('SELECT quantity::text, price::text, total::text, line_position FROM invoice_items WHERE invoice_id=$1',[created.id])).rows;
      assert.equal(items.length,1);
      assert.equal(items[0].line_position,1);
      assert.equal(items[0].total,'22600.00');
    });
    await t.test('retry returns the same invoice and annual numbering resets in new invoice year', async () => {
      assert.equal((await save()).id,created.id);
      assert.equal((await save()).reused,true);
      const jan=await save({request:REQ(2),date:'2027-01-01',due:'2027-01-31'});
      assert.equal(jan.invoice_number,'INV-2027-001');
      assert.equal((await save({request:REQ(3),date:'2027-01-02',due:'2027-02-01'})).invoice_number,'INV-2027-002');
    });
    await t.test('archive/restore protects client and historical invoice', async () => {
      await assert.rejects(db.query('DELETE FROM clients WHERE id=$1',[CA]));
      await db.query('UPDATE clients SET archived_at=now() WHERE id=$1',[CA]);
      await assert.rejects(save({request:REQ(4)}),/active client/);
      const saved=await save({id:LEGACY,version:null,notes:'edited historical record',items:[{description:'Updated',quantity:1,price:11300}],request:null});
      assert.equal(saved.invoice_number,'INV-2026-015');
      assert.equal((await db.query('SELECT status FROM invoices WHERE id=$1',[LEGACY])).rows[0].status,'Paid');
      await db.query('UPDATE clients SET archived_at=NULL WHERE id=$1',[CA]);
    });
    await t.test('invalid inputs and ownership violations are rejected', async () => {
      await assert.rejects(save({client:CB,request:REQ(5)}),/active client/);
      await assert.rejects(save({items:[{description:'Invalid',quantity:0.001,price:100}],request:REQ(6)}),/two decimals/);
      await assert.rejects(save({currency:'XXX',request:REQ(7)}),/Unsupported currency/);
      await assert.rejects(save({rate:-1,request:REQ(8)}),/Tax percentage/);
      await assert.rejects(save({due:'2026-12-30',request:REQ(9)}),/valid invoice/);
      await assert.rejects(db.query('UPDATE invoices SET invoice_number=$1 WHERE id=$2',['INV-2026-9999',created.id]),/cannot be changed/);
      await assert.rejects(db.query("INSERT INTO invoices(invoice_number,client_id,user_id,due_date) VALUES ('INV-2026-9999',$1,$2,'2027-02-01')",[CB,A]),/active client/);
    });
    await t.test('failed insert rolls back header and deleted line items; stale edit rejected', async () => {
      const previous=(await db.query('SELECT * FROM invoices WHERE id=$1',[created.id])).rows[0];
      const items=(await db.query('SELECT * FROM invoice_items WHERE invoice_id=$1 ORDER BY id',[created.id])).rows;
      // Inject failure after the header UPDATE and DELETE, testing rollback of
      // all writes, not only pre-validation failure.
      await asAdmin();
      await db.exec(`CREATE FUNCTION test_fail_item() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.description='FAIL_WRITE' THEN RAISE EXCEPTION 'Injected write failure'; END IF; RETURN NEW;
        END $$; CREATE TRIGGER test_fail_item BEFORE INSERT ON invoice_items FOR EACH ROW EXECUTE FUNCTION test_fail_item();`);
      await asUser(A);
      await assert.rejects(save({id:created.id,version:previous.updated_at,items:[{description:'FAIL_WRITE',quantity:1,price:1}],request:null}),/Injected write failure/);
      assert.deepEqual((await db.query('SELECT * FROM invoices WHERE id=$1',[created.id])).rows[0],previous);
      assert.deepEqual((await db.query('SELECT * FROM invoice_items WHERE invoice_id=$1 ORDER BY id',[created.id])).rows,items);
      await assert.rejects(save({request:REQ(10),items:[{description:'FAIL_WRITE',quantity:1,price:1}]}),/Injected write failure/);
      const next=await save({request:REQ(11)});
      assert.equal(next.invoice_number,'INV-2026-1002');
      await save({id:created.id,version:previous.updated_at,items:[{description:'Rounded',quantity:1.5,price:1.01}],rate:10,request:null});
      const updated=(await db.query('SELECT subtotal::text,tax::text,total::text FROM invoices WHERE id=$1',[created.id])).rows[0];
      assert.deepEqual(updated,{subtotal:'1.52',tax:'0.15',total:'1.67'});
      await assert.rejects(save({id:created.id,version:previous.updated_at,request:null}),/changed since/);
    });
    await t.test('server pagination, literal search and row ownership', async () => {
      const page=async (search,status,offset=0,limit=1)=>(await db.query("SELECT list_invoice_page($1,$2,'2027-03-01',$3,$4) AS result",[search,status,offset,limit])).rows[0].result;
      const first=await page('Datentio %,','All');
      const second=await page('Datentio %,','All',1);
      assert.equal(first.rows.length,1); assert.equal(second.rows.length,1);
      assert.notEqual(first.rows[0].id, second.rows[0].id);
      assert.equal(first.total,5);
      assert.equal((await page('Other client','All')).total,0);
      assert.equal((await page('not found','All')).total,0);
      assert.equal((await page('','Overdue')).total,4);
      assert.equal((await page('','Paid')).total,1);
      await asUser(B);
      await assert.rejects(save({id:created.id,version:null,client:CB,request:null}),/access denied/);
      assert.equal((await page('','All')).total,1);
      await assert.rejects(db.query('SELECT * FROM finance_private.invoice_number_counters'));
      await db.exec('RESET ROLE; SET ROLE anon');
      await assert.rejects(db.query("SELECT list_invoice_page('','All','2027-01-01',0,25)"));
      await asAdmin();
      await assert.rejects(db.query('DELETE FROM clients WHERE id=$1',[CA]),/foreign key/);
    });
    await t.test('legacy explicit invoice number advances the counter without renumbering', async () => {
      await asUser(B);
      await db.query("INSERT INTO invoices(invoice_number,user_id,client_id,invoice_date,due_date,currency) VALUES ('INV-2027-050',$1,$2,'2027-01-01','2027-02-01','USD')",[B,CB]);
      const next=await save({client:CB,request:REQ(99),date:'2027-01-02',due:'2027-02-01'});
      assert.equal(next.invoice_number,'INV-2027-051');
      assert.equal((await db.query("SELECT count(*)::integer AS count FROM invoices WHERE invoice_number='INV-2027-050'")).rows[0].count,1);
    });
  } finally { await db.close(); }
});
