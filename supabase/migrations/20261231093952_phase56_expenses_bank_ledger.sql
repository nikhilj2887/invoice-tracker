-- Additive INR cashbook, expenses and manual statement reconciliation.
-- Apply after phases 1–4 in isolated UAT. No backfilled transactions or balances.
BEGIN;
CREATE TABLE public.finance_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  request_id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  kind text NOT NULL CHECK (kind IN ('Bank','Cash')),
  opening_date date NOT NULL,
  opening_balance numeric(14,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id,id), UNIQUE (user_id,request_id)
);
CREATE UNIQUE INDEX finance_account_name ON public.finance_accounts(user_id,lower(name));

CREATE TABLE public.finance_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  request_id uuid NOT NULL,
  account_id uuid NOT NULL,
  destination_id uuid,
  payment_id uuid REFERENCES public.invoice_payments(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('expense','other_income','funding','withdrawal','transfer','invoice_receipt')),
  entry_date date NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0 AND amount <= 999999999999.99),
  category text NOT NULL DEFAULT '' CHECK (length(category)<=80),
  counterparty text NOT NULL DEFAULT '' CHECK (length(counterparty)<=160),
  reference text NOT NULL DEFAULT '' CHECK (length(reference)<=200),
  notes text NOT NULL DEFAULT '' CHECK (length(notes)<=2000),
  attachment_path text,
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  void_reason text CHECK (length(void_reason)<=500),
  FOREIGN KEY (user_id,account_id) REFERENCES public.finance_accounts(user_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (user_id,destination_id) REFERENCES public.finance_accounts(user_id,id) ON DELETE RESTRICT,
  UNIQUE (user_id,request_id),
  CHECK ((kind='transfer' AND destination_id IS NOT NULL AND destination_id<>account_id) OR (kind<>'transfer' AND destination_id IS NULL)),
  CHECK ((kind='invoice_receipt') = (payment_id IS NOT NULL)),
  CHECK (kind<>'expense' OR (length(btrim(category))>0 AND length(btrim(counterparty))>0)),
  CHECK (attachment_path IS NULL OR kind='expense')
);
CREATE UNIQUE INDEX finance_one_receipt_link ON public.finance_entries(payment_id) WHERE payment_id IS NOT NULL AND voided_at IS NULL;
CREATE INDEX finance_entries_owner_date ON public.finance_entries(user_id,entry_date DESC,id DESC);
CREATE INDEX finance_entries_account ON public.finance_entries(account_id);
CREATE INDEX finance_entries_destination ON public.finance_entries(destination_id) WHERE destination_id IS NOT NULL;

CREATE TABLE public.finance_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  request_id uuid NOT NULL,
  account_id uuid NOT NULL,
  statement_date date NOT NULL,
  statement_balance numeric(14,2) NOT NULL,
  reference text NOT NULL DEFAULT '' CHECK (length(reference)<=200),
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  void_reason text CHECK (length(void_reason)<=500),
  FOREIGN KEY (user_id,account_id) REFERENCES public.finance_accounts(user_id,id) ON DELETE RESTRICT,
  UNIQUE (user_id,request_id)
);
CREATE UNIQUE INDEX finance_statement_active_date ON public.finance_statements(account_id,statement_date) WHERE voided_at IS NULL;
CREATE INDEX finance_statements_owner_date ON public.finance_statements(user_id,statement_date DESC,id DESC);

ALTER TABLE public.finance_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_statements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.finance_accounts,public.finance_entries,public.finance_statements FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.finance_accounts,public.finance_entries,public.finance_statements TO authenticated;
CREATE POLICY finance_accounts_owner_read ON public.finance_accounts FOR SELECT TO authenticated USING ((select auth.uid())=user_id);
CREATE POLICY finance_entries_owner_read ON public.finance_entries FOR SELECT TO authenticated USING ((select auth.uid())=user_id);
CREATE POLICY finance_statements_owner_read ON public.finance_statements FOR SELECT TO authenticated USING ((select auth.uid())=user_id);

-- Private documents, never reuse the public logo bucket. A receipt file has a
-- deterministic path owned by the expense owner, with no user filename in it.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('finance-receipts','finance-receipts',false,5242880,ARRAY['application/pdf','image/png','image/jpeg']);
CREATE POLICY finance_receipts_owner_read ON storage.objects FOR SELECT TO authenticated USING (
  bucket_id='finance-receipts' AND split_part(name,'/',1)=(select auth.uid())::text
  AND EXISTS (SELECT 1 FROM public.finance_entries e WHERE e.user_id=(select auth.uid()) AND e.kind='expense'
    AND e.id::text=split_part(name,'/',2) AND name IN (
      e.user_id::text||'/'||e.id::text||'/receipt.pdf',e.user_id::text||'/'||e.id::text||'/receipt.png',e.user_id::text||'/'||e.id::text||'/receipt.jpg'))
);
CREATE POLICY finance_receipts_owner_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (
  bucket_id='finance-receipts' AND split_part(name,'/',1)=(select auth.uid())::text
  AND EXISTS (SELECT 1 FROM public.finance_entries e WHERE e.user_id=(select auth.uid()) AND e.kind='expense'
    AND e.voided_at IS NULL AND e.attachment_path IS NULL AND e.id::text=split_part(name,'/',2) AND name IN (
      e.user_id::text||'/'||e.id::text||'/receipt.pdf',e.user_id::text||'/'||e.id::text||'/receipt.png',e.user_id::text||'/'||e.id::text||'/receipt.jpg'))
);
-- Restrictive bucket-specific policies prevent any broader legacy Storage
-- policies from unintentionally making expense documents accessible.
CREATE POLICY finance_receipts_restrict_read ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated USING (
  bucket_id<>'finance-receipts' OR (split_part(name,'/',1)=(select auth.uid())::text
  AND EXISTS (SELECT 1 FROM public.finance_entries e WHERE e.user_id=(select auth.uid()) AND e.kind='expense'
    AND e.id::text=split_part(name,'/',2) AND name IN (
      e.user_id::text||'/'||e.id::text||'/receipt.pdf',e.user_id::text||'/'||e.id::text||'/receipt.png',e.user_id::text||'/'||e.id::text||'/receipt.jpg')))
);
CREATE POLICY finance_receipts_restrict_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (
  bucket_id<>'finance-receipts' OR (split_part(name,'/',1)=(select auth.uid())::text
  AND EXISTS (SELECT 1 FROM public.finance_entries e WHERE e.user_id=(select auth.uid()) AND e.kind='expense'
    AND e.voided_at IS NULL AND e.attachment_path IS NULL AND e.id::text=split_part(name,'/',2) AND name IN (
      e.user_id::text||'/'||e.id::text||'/receipt.pdf',e.user_id::text||'/'||e.id::text||'/receipt.png',e.user_id::text||'/'||e.id::text||'/receipt.jpg')))
);
CREATE POLICY finance_receipts_anon_read ON storage.objects AS RESTRICTIVE FOR SELECT TO anon USING (bucket_id<>'finance-receipts');
CREATE POLICY finance_receipts_anon_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO anon WITH CHECK (bucket_id<>'finance-receipts');
CREATE POLICY finance_receipts_restrict_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO PUBLIC
  USING (bucket_id<>'finance-receipts') WITH CHECK (bucket_id<>'finance-receipts');
CREATE POLICY finance_receipts_restrict_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO PUBLIC
  USING (bucket_id<>'finance-receipts');
-- No browser update/delete policy for financial evidence. The same filename is
-- retryable after an uncertain upload; an authorized administrator handles orphan cleanup.

CREATE FUNCTION finance_private.mutate_cashbook(p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_owner uuid := auth.uid(); v_id uuid; v_request uuid; v_account uuid; v_dest uuid; v_payment uuid;
  v_date date; v_amount numeric; v_kind text; v_name text; v_category text; v_counterparty text;
  v_reference text; v_notes text; v_reason text; v_path text;
  a public.finance_accounts%ROWTYPE; b public.finance_accounts%ROWTYPE;
  e public.finance_entries%ROWTYPE; s public.finance_statements%ROWTYPE; p public.invoice_payments%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF v_owner IS NULL OR p_data IS NULL OR jsonb_typeof(p_data)<>'object' THEN RAISE EXCEPTION 'Sign in and provide valid cashbook data' USING ERRCODE='42501'; END IF;
  -- Serialize mutations per owner (and unique indexes guard against retries).
  PERFORM pg_advisory_xact_lock(hashtextextended(v_owner::text||':cashbook',0));
  v_id := nullif(p_data->>'id','')::uuid;
  v_request := nullif(p_data->>'request_id','')::uuid;
  v_account := nullif(p_data->>'account_id','')::uuid;
  v_dest := nullif(p_data->>'destination_id','')::uuid;
  v_payment := nullif(p_data->>'payment_id','')::uuid;
  v_date := nullif(p_data->>'date','')::date;
  v_amount := nullif(p_data->>'amount','')::numeric;
  v_kind := p_data->>'kind';
  v_name := btrim(coalesce(p_data->>'name',''));
  v_category := btrim(coalesce(p_data->>'category',''));
  v_counterparty := btrim(coalesce(p_data->>'counterparty',''));
  v_reference := btrim(coalesce(p_data->>'reference',''));
  v_notes := btrim(coalesce(p_data->>'notes',''));
  v_reason := btrim(coalesce(p_data->>'reason',''));
  v_path := p_data->>'path';
  IF length(v_reference)>200 OR length(v_notes)>2000 OR length(v_category)>80 OR length(v_counterparty)>160 THEN
    RAISE EXCEPTION 'Reference, notes, category or payee is too long';
  END IF;

  IF p_action IN ('create_account','edit_account','record_entry','record_statement') THEN
    IF p_action='record_entry' AND v_kind='invoice_receipt' THEN
      IF v_payment IS NULL THEN RAISE EXCEPTION 'Select an actual invoice payment'; END IF;
      SELECT * INTO p FROM public.invoice_payments WHERE id=v_payment AND user_id=v_owner FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Receipt not found or access denied' USING ERRCODE='42501'; END IF;
      -- Amount/date are determined only by the canonical existing receipt.
      v_amount:=p.received_inr; v_date:=p.receipt_date; v_reference:=p.reference;
      v_category:='Invoice receipt'; v_notes:=''; v_dest:=NULL;
      SELECT invoice_number INTO v_counterparty FROM public.invoices WHERE id=p.invoice_id AND user_id=v_owner;
      v_counterparty:=coalesce(v_counterparty,'Invoice receipt');
    END IF;
    IF v_date IS NULL OR NOT isfinite(v_date) OR v_date<date '1900-01-01' OR v_date>v_today THEN RAISE EXCEPTION 'Enter a valid actual date no later than today in India'; END IF;
    IF v_amount IS NULL OR NOT (v_amount BETWEEN -999999999999.99 AND 999999999999.99) OR v_amount<>round(v_amount,2) THEN
      RAISE EXCEPTION 'Enter a valid INR amount with up to two decimals';
    END IF;
  END IF;
  IF p_action IN ('create_account','edit_account') THEN
    IF length(v_name) NOT BETWEEN 1 AND 100 OR v_kind IS NULL OR v_kind NOT IN ('Bank','Cash') THEN RAISE EXCEPTION 'Enter an account name and type'; END IF;
    IF p_action='create_account' THEN
      IF v_request IS NULL THEN RAISE EXCEPTION 'Request ID required'; END IF;
      SELECT * INTO a FROM public.finance_accounts WHERE user_id=v_owner AND request_id=v_request;
      IF FOUND THEN
        IF (a.name,a.kind,a.opening_date,a.opening_balance) IS DISTINCT FROM (v_name,v_kind,v_date,v_amount) THEN RAISE EXCEPTION 'Request already created a different account; reload'; END IF;
        RETURN jsonb_build_object('id',a.id,'reused',true);
      END IF;
      INSERT INTO public.finance_accounts(user_id,request_id,name,kind,opening_date,opening_balance)
      VALUES(v_owner,v_request,v_name,v_kind,v_date,v_amount) RETURNING * INTO a;
    ELSE
      SELECT * INTO a FROM public.finance_accounts WHERE id=v_id AND user_id=v_owner FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Account not found or access denied' USING ERRCODE='42501'; END IF;
      IF a.updated_at IS DISTINCT FROM (p_data->>'expected_updated_at')::timestamptz THEN RAISE EXCEPTION 'Account changed; reload before editing'; END IF;
      IF (a.kind,a.opening_date,a.opening_balance) IS DISTINCT FROM (v_kind,v_date,v_amount) AND (
        EXISTS(SELECT 1 FROM public.finance_entries WHERE account_id=a.id OR destination_id=a.id)
        OR EXISTS(SELECT 1 FROM public.finance_statements WHERE account_id=a.id)) THEN
        RAISE EXCEPTION 'Opening information is locked after activity; use actual transactions or contact the administrator for a controlled correction';
      END IF;
      UPDATE public.finance_accounts SET name=v_name,kind=v_kind,opening_date=v_date,opening_balance=v_amount,updated_at=clock_timestamp() WHERE id=a.id RETURNING * INTO a;
    END IF;
    RETURN jsonb_build_object('id',a.id,'reused',false);
  ELSIF p_action='record_entry' THEN
    IF v_request IS NULL OR v_kind IS NULL OR v_kind NOT IN ('expense','other_income','funding','withdrawal','transfer','invoice_receipt') OR v_amount<=0 THEN
      RAISE EXCEPTION 'Select a transaction type and positive amount';
    END IF;
    SELECT * INTO e FROM public.finance_entries WHERE user_id=v_owner AND request_id=v_request;
    IF FOUND THEN
      IF (e.kind,e.account_id,e.destination_id,e.payment_id,e.entry_date,e.amount,e.category,e.counterparty,e.reference,e.notes)
        IS DISTINCT FROM (v_kind,v_account,v_dest,v_payment,v_date,v_amount,v_category,v_counterparty,v_reference,v_notes) THEN RAISE EXCEPTION 'Request already recorded a different transaction; reload'; END IF;
      RETURN jsonb_build_object('id',e.id,'reused',true,'voided',e.voided_at IS NOT NULL);
    END IF;
    SELECT * INTO a FROM public.finance_accounts WHERE id=v_account AND user_id=v_owner FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account not found or access denied' USING ERRCODE='42501'; END IF;
    IF v_date<a.opening_date THEN RAISE EXCEPTION 'Transaction predates account opening balance'; END IF;
    IF v_kind='transfer' THEN
      SELECT * INTO b FROM public.finance_accounts WHERE id=v_dest AND user_id=v_owner FOR UPDATE;
      IF NOT FOUND OR a.id=b.id THEN RAISE EXCEPTION 'Select a different owned destination account'; END IF;
      IF v_date<b.opening_date THEN RAISE EXCEPTION 'Transaction predates destination opening balance'; END IF;
    ELSIF v_dest IS NOT NULL THEN RAISE EXCEPTION 'Destination only allowed for transfers'; END IF;
    IF v_kind='invoice_receipt' THEN
      IF p.voided_at IS NOT NULL THEN RAISE EXCEPTION 'Voided invoice receipt cannot be allocated'; END IF;
      IF EXISTS(SELECT 1 FROM public.finance_entries WHERE payment_id=p.id AND voided_at IS NULL) THEN RAISE EXCEPTION 'Invoice receipt is already allocated'; END IF;
    ELSIF v_payment IS NOT NULL THEN RAISE EXCEPTION 'Payment link only allowed for invoice receipts'; END IF;
    IF v_kind='expense' AND (v_category='' OR v_counterparty='') THEN RAISE EXCEPTION 'Expense category and payee are required'; END IF;
    INSERT INTO public.finance_entries(user_id,request_id,account_id,destination_id,payment_id,kind,entry_date,amount,category,counterparty,reference,notes)
    VALUES(v_owner,v_request,v_account,v_dest,v_payment,v_kind,v_date,v_amount,v_category,v_counterparty,v_reference,v_notes) RETURNING * INTO e;
    RETURN jsonb_build_object('id',e.id,'reused',false,'voided',false);
  ELSIF p_action='record_statement' THEN
    IF v_request IS NULL THEN RAISE EXCEPTION 'Request ID required'; END IF;
    SELECT * INTO s FROM public.finance_statements WHERE user_id=v_owner AND request_id=v_request;
    IF FOUND THEN
      IF (s.account_id,s.statement_date,s.statement_balance,s.reference) IS DISTINCT FROM (v_account,v_date,v_amount,v_reference) THEN RAISE EXCEPTION 'Request already recorded a different statement; reload'; END IF;
      RETURN jsonb_build_object('id',s.id,'reused',true,'voided',s.voided_at IS NOT NULL);
    END IF;
    SELECT * INTO a FROM public.finance_accounts WHERE id=v_account AND user_id=v_owner FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account not found or access denied' USING ERRCODE='42501'; END IF;
    IF v_date<a.opening_date THEN RAISE EXCEPTION 'Statement date predates opening balance'; END IF;
    IF EXISTS(SELECT 1 FROM public.finance_statements WHERE account_id=a.id AND statement_date=v_date AND voided_at IS NULL) THEN RAISE EXCEPTION 'An active statement exists for this date; void it before correcting'; END IF;
    INSERT INTO public.finance_statements(user_id,request_id,account_id,statement_date,statement_balance,reference)
    VALUES(v_owner,v_request,v_account,v_date,v_amount,v_reference) RETURNING * INTO s;
    RETURN jsonb_build_object('id',s.id,'reused',false,'voided',false);
  ELSIF p_action IN ('void_entry','void_statement') THEN
    IF length(v_reason) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Enter a correction reason (1–500 characters)'; END IF;
    IF p_action='void_entry' THEN
      SELECT * INTO e FROM public.finance_entries WHERE id=v_id AND user_id=v_owner FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Transaction not found or access denied' USING ERRCODE='42501'; END IF;
      IF e.voided_at IS NOT NULL THEN RETURN jsonb_build_object('id',e.id,'reused',true); END IF;
      UPDATE public.finance_entries SET voided_at=clock_timestamp(),void_reason=v_reason WHERE id=e.id;
    ELSE
      SELECT * INTO s FROM public.finance_statements WHERE id=v_id AND user_id=v_owner FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Statement not found or access denied' USING ERRCODE='42501'; END IF;
      IF s.voided_at IS NOT NULL THEN RETURN jsonb_build_object('id',s.id,'reused',true); END IF;
      UPDATE public.finance_statements SET voided_at=clock_timestamp(),void_reason=v_reason WHERE id=s.id;
    END IF;
    RETURN jsonb_build_object('id',v_id,'reused',false);
  ELSIF p_action='attach_receipt' THEN
    SELECT * INTO e FROM public.finance_entries WHERE id=v_id AND user_id=v_owner AND kind='expense' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Expense not found or access denied' USING ERRCODE='42501'; END IF;
    IF v_path IS NULL OR v_path NOT IN (v_owner::text||'/'||e.id::text||'/receipt.pdf',v_owner::text||'/'||e.id::text||'/receipt.png',v_owner::text||'/'||e.id::text||'/receipt.jpg') THEN
      RAISE EXCEPTION 'Invalid private receipt path' USING ERRCODE='42501';
    END IF;
    IF e.attachment_path=v_path THEN RETURN jsonb_build_object('id',e.id,'reused',true); END IF;
    IF e.voided_at IS NOT NULL OR e.attachment_path IS NOT NULL THEN RAISE EXCEPTION 'Expense is voided or already has a receipt'; END IF;
    IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='finance-receipts' AND name=v_path) THEN RAISE EXCEPTION 'Upload the receipt before attaching it'; END IF;
    UPDATE public.finance_entries SET attachment_path=v_path WHERE id=e.id;
    RETURN jsonb_build_object('id',e.id,'reused',false);
  END IF;
  RAISE EXCEPTION 'Unknown cashbook action';
END;
$$;
REVOKE ALL ON FUNCTION finance_private.mutate_cashbook(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION finance_private.mutate_cashbook(text,jsonb) TO authenticated;
CREATE FUNCTION public.mutate_cashbook(p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT finance_private.mutate_cashbook(p_action,p_data);
$$;
REVOKE ALL ON FUNCTION public.mutate_cashbook(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_cashbook(text,jsonb) TO authenticated;

-- Voiding a Phase 4 receipt also removes its active allocation from balances
-- in the same transaction; explicit unallocation leaves the receipt intact.
CREATE FUNCTION finance_private.void_receipt_allocation()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL THEN
    UPDATE public.finance_entries SET voided_at=NEW.voided_at,void_reason='Linked invoice receipt was voided'
      WHERE payment_id=NEW.id AND user_id=NEW.user_id AND voided_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION finance_private.void_receipt_allocation() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER finance_void_receipt_allocation AFTER UPDATE OF voided_at ON public.invoice_payments
FOR EACH ROW EXECUTE FUNCTION finance_private.void_receipt_allocation();

COMMIT;
