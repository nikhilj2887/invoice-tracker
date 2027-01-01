-- One atomic batch; existing single-entry validation remains authoritative.
BEGIN;
CREATE FUNCTION finance_private.import_expenses(p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_owner uuid:=auth.uid(); r jsonb; v_result jsonb; v_count int:=0; v_reused int:=0;
 v_account uuid; v_date date; v_amount numeric; v_reference text; v_payee text; v_category text; v_notes text; v_request uuid;
BEGIN
 IF v_owner IS NULL OR NOT finance_private.access_allowed() THEN RAISE EXCEPTION 'Finance access denied' USING ERRCODE='42501'; END IF;
 IF p_rows IS NULL OR jsonb_typeof(p_rows)<>'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Import between 1 and 200 expense rows'; END IF;
 IF octet_length(p_rows::text)>1500000 THEN RAISE EXCEPTION 'Import too large'; END IF;
 IF (SELECT count(DISTINCT x->>'request_id') FROM jsonb_array_elements(p_rows) AS x)<>jsonb_array_length(p_rows) THEN RAISE EXCEPTION 'Each row must have a unique request ID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(v_owner::text||':cashbook',0));
 FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
  BEGIN
   IF jsonb_typeof(r)<>'object' THEN RAISE EXCEPTION 'Invalid row'; END IF;
   v_account:=(r->>'account_id')::uuid; v_date:=(r->>'date')::date; v_amount:=(r->>'amount')::numeric;
   v_request:=(r->>'request_id')::uuid;
   v_reference:=btrim(coalesce(r->>'reference','')); v_payee:=btrim(coalesce(r->>'counterparty',''));
   v_category:=btrim(coalesce(r->>'category','')); v_notes:=btrim(coalesce(r->>'notes',''));
   IF v_category NOT IN ('Employee salaries','Contractor payments','Software & subscriptions','Hosting & infrastructure','Office & utilities','Travel & transport','Marketing & sales','Professional fees','Bank fees (separate debit)','Taxes & statutory payments','Other') THEN RAISE EXCEPTION 'Select a valid expense category'; END IF;
   IF v_request IS NULL OR v_account IS NULL OR v_date IS NULL OR v_amount IS NULL THEN RAISE EXCEPTION 'Required field missing'; END IF;
   -- Prevent identical imported/manual active expenses, including across file
   -- reuploads. A same-request retry is handled by the original routine.
   IF EXISTS(SELECT 1 FROM public.finance_entries e WHERE e.user_id=v_owner AND e.kind='expense'
      AND e.voided_at IS NULL AND e.request_id<>v_request AND e.account_id=v_account AND e.entry_date=v_date
      AND e.amount=v_amount AND lower(btrim(e.counterparty))=lower(v_payee)
      AND lower(btrim(e.reference))=lower(v_reference)) THEN
      RAISE EXCEPTION 'Potential duplicate expense; use manual entry for a genuinely separate matching transaction';
   END IF;
   v_result:=finance_private.mutate_cashbook('record_entry',jsonb_build_object(
     'request_id',v_request,'kind','expense','account_id',v_account,'date',v_date,'amount',v_amount,
     'category',v_category,'counterparty',v_payee,'reference',v_reference,'notes',v_notes));
   IF coalesce((v_result->>'voided')::boolean,false) THEN RAISE EXCEPTION 'Previously imported expense was voided'; END IF;
   IF (v_result->>'reused')::boolean THEN v_reused:=v_reused+1; END IF;
   v_count:=v_count+1;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Import row %: %; no rows saved',v_count+1,SQLERRM USING ERRCODE=SQLSTATE;
  END;
 END LOOP;
 RETURN jsonb_build_object('count',v_count,'inserted',v_count-v_reused,'reused',v_reused);
END $$;
REVOKE ALL ON FUNCTION finance_private.import_expenses(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION finance_private.import_expenses(jsonb) TO authenticated;
CREATE FUNCTION public.import_expenses(p_rows jsonb) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT finance_private.import_expenses(p_rows); $$;
REVOKE ALL ON FUNCTION public.import_expenses(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.import_expenses(jsonb) TO authenticated;
COMMIT;
