-- Forward-only. No financial rows or asset bytes are rewritten. Existing users
-- remain approved until the owner reviews membership. Activate DB MFA only
-- after the new UI is deployed and approved users have successfully enrolled.
BEGIN;
CREATE TABLE finance_private.access_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  enforce_mfa boolean NOT NULL DEFAULT false
);
INSERT INTO finance_private.access_config DEFAULT VALUES;
CREATE TABLE finance_private.approved_users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
INSERT INTO finance_private.approved_users(user_id) SELECT id FROM auth.users;
ALTER TABLE finance_private.access_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_private.approved_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON finance_private.access_config,finance_private.approved_users FROM PUBLIC,anon,authenticated;

CREATE FUNCTION finance_private.access_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('approved',EXISTS(SELECT 1 FROM finance_private.approved_users WHERE user_id=auth.uid()),
 'require_mfa',(SELECT enforce_mfa FROM finance_private.access_config WHERE singleton));
$$;
REVOKE ALL ON FUNCTION finance_private.access_status() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION finance_private.access_status() TO authenticated;
CREATE FUNCTION public.finance_access_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT finance_private.access_status(); $$;
REVOKE ALL ON FUNCTION public.finance_access_status() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finance_access_status() TO authenticated;

CREATE FUNCTION finance_private.access_allowed() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce((s->>'approved')::boolean,false) AND
 (NOT coalesce((s->>'require_mfa')::boolean,true) OR coalesce(auth.jwt()->>'aal','')='aal2')
 FROM (SELECT finance_private.access_status() AS s) x;
$$;
REVOKE ALL ON FUNCTION finance_private.access_allowed() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION finance_private.access_allowed() TO authenticated;

DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['clients','invoices','invoice_items','company_settings','invoice_payments','finance_accounts','finance_entries','finance_statements'] LOOP
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon',t);
  EXECUTE format('CREATE POLICY phase7_access_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((select finance_private.access_allowed())) WITH CHECK ((select finance_private.access_allowed()))',t);
 END LOOP;
END $$;

-- SECURITY DEFINER routines bypass table RLS. Put the same gate at these
-- entry points, revoke direct access to the previous implementations.
ALTER FUNCTION finance_private.mutate_cashbook(text,jsonb) RENAME TO mutate_cashbook_v1;
REVOKE ALL ON FUNCTION finance_private.mutate_cashbook_v1(text,jsonb) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION finance_private.mutate_cashbook(p_action text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT finance_private.access_allowed() THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 RETURN finance_private.mutate_cashbook_v1(p_action,p_data);
END $$;
REVOKE ALL ON FUNCTION finance_private.mutate_cashbook(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION finance_private.mutate_cashbook(text,jsonb) TO authenticated;

ALTER FUNCTION finance_private.record_invoice_payment(uuid,numeric,numeric,numeric,numeric,date,text,text,text,uuid,timestamptz) RENAME TO record_invoice_payment_v1;
REVOKE ALL ON FUNCTION finance_private.record_invoice_payment_v1(uuid,numeric,numeric,numeric,numeric,date,text,text,text,uuid,timestamptz) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION finance_private.record_invoice_payment(uuid,numeric,numeric,numeric,numeric,date,text,text,text,uuid,timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT finance_private.access_allowed() THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 RETURN finance_private.record_invoice_payment_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11);
END $$;
REVOKE ALL ON FUNCTION finance_private.record_invoice_payment(uuid,numeric,numeric,numeric,numeric,date,text,text,text,uuid,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION finance_private.record_invoice_payment(uuid,numeric,numeric,numeric,numeric,date,text,text,text,uuid,timestamptz) TO authenticated;

ALTER FUNCTION finance_private.void_invoice_payment(uuid,text) RENAME TO void_invoice_payment_v1;
REVOKE ALL ON FUNCTION finance_private.void_invoice_payment_v1(uuid,text) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION finance_private.void_invoice_payment(uuid,text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT finance_private.access_allowed() THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 RETURN finance_private.void_invoice_payment_v1($1,$2);
END $$;
REVOKE ALL ON FUNCTION finance_private.void_invoice_payment(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION finance_private.void_invoice_payment(uuid,text) TO authenticated;

-- Existing stored paths remain valid; the public URL is now only a legacy
-- locator. Authenticated download works with an owner-specific policy.
UPDATE storage.buckets SET public=false WHERE id='company-assets';
CREATE FUNCTION finance_private.owns_company_asset(p_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND cardinality(string_to_array(p_name,'/'))=2 AND
 ((split_part(p_name,'/',1)='logos' AND left(split_part(p_name,'/',2),37)=auth.uid()::text||'-')
 OR (split_part(p_name,'/',1)='signatures' AND left(split_part(p_name,'/',2),47)=auth.uid()::text||'-signature-'));
$$;
REVOKE ALL ON FUNCTION finance_private.owns_company_asset(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION finance_private.owns_company_asset(text) TO authenticated;
CREATE POLICY phase7_company_assets_read ON storage.objects FOR SELECT TO authenticated
 USING(bucket_id='company-assets' AND finance_private.owns_company_asset(name));
CREATE POLICY phase7_company_assets_insert ON storage.objects FOR INSERT TO authenticated
 WITH CHECK(bucket_id='company-assets' AND finance_private.owns_company_asset(name));
CREATE POLICY phase7_storage_guard ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
 USING ((bucket_id NOT IN ('company-assets','finance-receipts') OR (select finance_private.access_allowed()))
 AND (bucket_id<>'company-assets' OR finance_private.owns_company_asset(name)))
 WITH CHECK ((bucket_id NOT IN ('company-assets','finance-receipts') OR (select finance_private.access_allowed()))
 AND (bucket_id<>'company-assets' OR finance_private.owns_company_asset(name)));
CREATE POLICY phase7_storage_anon ON storage.objects AS RESTRICTIVE FOR ALL TO anon
 USING(bucket_id NOT IN ('company-assets','finance-receipts')) WITH CHECK(bucket_id NOT IN ('company-assets','finance-receipts'));
CREATE POLICY phase7_asset_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(bucket_id<>'company-assets') WITH CHECK(bucket_id<>'company-assets');
CREATE POLICY phase7_asset_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated USING(bucket_id<>'company-assets');
COMMIT;
