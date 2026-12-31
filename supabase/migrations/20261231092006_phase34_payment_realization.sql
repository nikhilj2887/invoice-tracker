-- Additive, transactional receipt ledger. No historical invoice or receipt is fabricated.
-- Apply after Phase 1 and only after backup and isolated UAT.
BEGIN;

ALTER TABLE public.invoices
  ADD COLUMN recorded_payment_total numeric(10,2) NOT NULL DEFAULT 0
    CHECK (recorded_payment_total >= 0),
  ADD COLUMN payment_legacy_paid boolean;
-- NULL = no receipt tracking yet; true = previously marked Paid without an actual
-- receipt ledger; false = status controlled by the receipt ledger.

CREATE TABLE public.invoice_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL,
  currency text NOT NULL CHECK (currency IN ('USD','EUR','INR','GBP','DKK','AED','AUD','CAD','SGD','JPY','CNY','SAR','QAR')),
  amount_applied numeric(10,2) NOT NULL CHECK (amount_applied > 0),
  received_inr numeric(14,2) NOT NULL CHECK (received_inr > 0),
  bank_charges_inr numeric(14,2) NOT NULL DEFAULT 0 CHECK (bank_charges_inr >= 0),
  deductions_inr numeric(14,2) NOT NULL DEFAULT 0 CHECK (deductions_inr >= 0),
  receipt_date date NOT NULL,
  reference text NOT NULL DEFAULT '' CHECK (length(reference) <= 200),
  payment_method text NOT NULL DEFAULT 'Bank transfer' CHECK (payment_method IN ('Bank transfer','Cash','Card','Other')),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  void_reason text CHECK (length(void_reason) <= 500),
  UNIQUE (user_id, request_id)
);
CREATE INDEX invoice_payments_owner_date ON public.invoice_payments(user_id, receipt_date DESC, id DESC);
CREATE INDEX invoice_payments_invoice ON public.invoice_payments(invoice_id, receipt_date DESC, id DESC);

ALTER TABLE public.invoice_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.invoice_payments TO authenticated;
CREATE POLICY invoice_payments_owner_read ON public.invoice_payments
  FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);

-- Browser roles cannot write either receipt rows or aggregate/legacy metadata.
-- The private definer routines below are the only browser-accessible mutation
-- path, with explicit auth ownership, row locks and validation.
CREATE FUNCTION finance_private.guard_receipt_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.recorded_payment_total <> 0 OR NEW.payment_legacy_paid IS NOT NULL THEN
      RAISE EXCEPTION 'Receipt totals cannot be supplied on invoice creation';
    END IF;
    RETURN NEW;
  END IF;
  IF current_user IN ('authenticated','anon') THEN
    IF NEW.recorded_payment_total IS DISTINCT FROM OLD.recorded_payment_total
       OR NEW.payment_legacy_paid IS DISTINCT FROM OLD.payment_legacy_paid THEN
      RAISE EXCEPTION 'Receipt totals are managed only by payment recording' USING ERRCODE = '42501';
    END IF;
    IF OLD.payment_legacy_paid IS NOT NULL AND NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Use payment recording or void a receipt to change settlement status';
    END IF;
  END IF;
  IF OLD.recorded_payment_total > 0 AND (
    NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.client_id IS DISTINCT FROM OLD.client_id
    OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.total IS DISTINCT FROM OLD.total
    OR NEW.subtotal IS DISTINCT FROM OLD.subtotal OR NEW.tax IS DISTINCT FROM OLD.tax
    OR NEW.invoice_date IS DISTINCT FROM OLD.invoice_date OR NEW.due_date IS DISTINCT FROM OLD.due_date
    OR NEW.notes IS DISTINCT FROM OLD.notes) THEN
    RAISE EXCEPTION 'Invoice with active recorded payments cannot be edited. Correct or void the payments first.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION finance_private.guard_receipt_invoice() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER finance_guard_receipt_invoice BEFORE INSERT OR UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION finance_private.guard_receipt_invoice();

-- Also guard item changes through existing direct endpoints and save_invoice_v2.
-- Lock parents in stable order so item mutations serialize with receipt saves.
CREATE FUNCTION finance_private.guard_receipt_items()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_old uuid; v_new uuid; v_parent record;
BEGIN
  IF TG_OP <> 'INSERT' THEN v_old := OLD.invoice_id; END IF;
  IF TG_OP <> 'DELETE' THEN v_new := NEW.invoice_id; END IF;
  FOR v_parent IN SELECT id, recorded_payment_total FROM public.invoices
    WHERE id IN (v_old, v_new) ORDER BY id FOR UPDATE
  LOOP
    IF v_parent.recorded_payment_total > 0 THEN
      RAISE EXCEPTION 'Invoice with active recorded payments cannot have line items changed';
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION finance_private.guard_receipt_items() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER finance_guard_receipt_items BEFORE INSERT OR UPDATE OR DELETE ON public.invoice_items
  FOR EACH ROW EXECUTE FUNCTION finance_private.guard_receipt_items();

CREATE FUNCTION finance_private.record_invoice_payment(
  p_invoice_id uuid, p_amount_applied numeric, p_received_inr numeric,
  p_bank_charges_inr numeric, p_deductions_inr numeric, p_receipt_date date,
  p_reference text, p_payment_method text, p_notes text, p_request_id uuid, p_expected_updated_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner uuid := auth.uid();
  v_invoice public.invoices%ROWTYPE;
  v_payment public.invoice_payments%ROWTYPE;
  v_applied numeric;
  v_legacy boolean;
  v_max_inr constant numeric := 999999999999.99;
BEGIN
  IF v_owner IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'Sign in and provide a payment request ID' USING ERRCODE = '42501';
  END IF;
  IF p_amount_applied IS NULL OR NOT (p_amount_applied > 0 AND p_amount_applied <= 99999999.99)
     OR p_amount_applied <> round(p_amount_applied,2)
     OR p_received_inr IS NULL OR NOT (p_received_inr > 0 AND p_received_inr <= v_max_inr)
     OR p_received_inr <> round(p_received_inr,2)
     OR p_bank_charges_inr IS NULL OR NOT (p_bank_charges_inr >= 0 AND p_bank_charges_inr <= v_max_inr)
     OR p_bank_charges_inr <> round(p_bank_charges_inr,2)
     OR p_deductions_inr IS NULL OR NOT (p_deductions_inr >= 0 AND p_deductions_inr <= v_max_inr)
     OR p_deductions_inr <> round(p_deductions_inr,2) THEN
    RAISE EXCEPTION 'Enter valid positive amounts (charges and deductions may be zero), with up to two decimals';
  END IF;
  IF p_receipt_date IS NULL OR NOT isfinite(p_receipt_date)
     OR p_receipt_date > (now() AT TIME ZONE 'Asia/Kolkata')::date
     OR p_receipt_date < date '1900-01-01' THEN
    RAISE EXCEPTION 'Enter an actual receipt date, no later than today in India';
  END IF;
  IF p_payment_method IS NULL OR p_payment_method NOT IN ('Bank transfer','Cash','Card','Other')
    OR length(coalesce(p_reference,'')) > 200 OR length(coalesce(p_notes,'')) > 2000 THEN
    RAISE EXCEPTION 'Invalid payment method, reference or notes';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_owner::text || ':receipt:' || p_request_id::text,0));
  SELECT * INTO v_payment FROM public.invoice_payments WHERE user_id = v_owner AND request_id = p_request_id;
  IF FOUND THEN
    IF v_payment.invoice_id IS DISTINCT FROM p_invoice_id
       OR v_payment.amount_applied IS DISTINCT FROM p_amount_applied
       OR v_payment.received_inr IS DISTINCT FROM p_received_inr
       OR v_payment.bank_charges_inr IS DISTINCT FROM p_bank_charges_inr
       OR v_payment.deductions_inr IS DISTINCT FROM p_deductions_inr
       OR v_payment.receipt_date IS DISTINCT FROM p_receipt_date
       OR v_payment.payment_method IS DISTINCT FROM p_payment_method
       OR v_payment.reference IS DISTINCT FROM btrim(coalesce(p_reference,''))
       OR v_payment.notes IS DISTINCT FROM btrim(coalesce(p_notes,'')) THEN
      RAISE EXCEPTION 'This request already recorded a different receipt. Reload the invoice before trying again.';
    END IF;
    RETURN jsonb_build_object('id',v_payment.id,'reused',true,'voided',v_payment.voided_at IS NOT NULL);
  END IF;
  SELECT * INTO v_invoice FROM public.invoices WHERE id = p_invoice_id AND user_id = v_owner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found or access denied' USING ERRCODE='42501'; END IF;
  IF v_invoice.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Invoice changed since it was loaded. Reload before recording a receipt.' USING ERRCODE='40001';
  END IF;
  IF v_invoice.total <= 0 OR v_invoice.recorded_payment_total + p_amount_applied > v_invoice.total THEN
    RAISE EXCEPTION 'The amount settled exceeds the invoice amount still available for recorded receipts';
  END IF;
  IF v_invoice.currency = 'INR' AND p_received_inr + p_bank_charges_inr + p_deductions_inr <> p_amount_applied THEN
    RAISE EXCEPTION 'For INR invoices, actual credit plus charges and deductions must equal the amount settled';
  END IF;
  v_legacy := coalesce(v_invoice.payment_legacy_paid,v_invoice.status = 'Paid');
  v_applied := v_invoice.recorded_payment_total + p_amount_applied;
  INSERT INTO public.invoice_payments(user_id,invoice_id,request_id,currency,amount_applied,
    received_inr,bank_charges_inr,deductions_inr,receipt_date,reference,payment_method,notes)
  VALUES(v_owner,v_invoice.id,p_request_id,v_invoice.currency,p_amount_applied,
    p_received_inr,p_bank_charges_inr,p_deductions_inr,p_receipt_date,btrim(coalesce(p_reference,'')),p_payment_method,btrim(coalesce(p_notes,'')))
  RETURNING * INTO v_payment;
  UPDATE public.invoices SET recorded_payment_total = v_applied, payment_legacy_paid = v_legacy,
    status = CASE WHEN v_legacy OR v_applied = total THEN 'Paid' ELSE 'Pending' END
    WHERE id = v_invoice.id AND user_id = v_owner;
  RETURN jsonb_build_object('id',v_payment.id,'reused',false,'voided',false);
END;
$$;

CREATE FUNCTION finance_private.void_invoice_payment(p_payment_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner uuid := auth.uid(); v_payment public.invoice_payments%ROWTYPE;
  v_invoice public.invoices%ROWTYPE; v_applied numeric;
BEGIN
  IF v_owner IS NULL THEN RAISE EXCEPTION 'Sign in to correct a receipt' USING ERRCODE='42501'; END IF;
  IF length(coalesce(p_reason,'')) > 500 THEN RAISE EXCEPTION 'Correction note is too long'; END IF;
  SELECT * INTO v_payment FROM public.invoice_payments WHERE id = p_payment_id AND user_id = v_owner;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt not found or access denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_invoice FROM public.invoices WHERE id = v_payment.invoice_id AND user_id = v_owner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found or access denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_payment FROM public.invoice_payments WHERE id = p_payment_id AND user_id = v_owner FOR UPDATE;
  IF v_payment.voided_at IS NOT NULL THEN RETURN jsonb_build_object('id',v_payment.id,'reused',true); END IF;
  UPDATE public.invoice_payments SET voided_at = clock_timestamp(), void_reason = nullif(btrim(coalesce(p_reason,'')),'')
    WHERE id = v_payment.id AND user_id = v_owner;
  SELECT coalesce(sum(amount_applied),0) INTO v_applied FROM public.invoice_payments
    WHERE invoice_id = v_invoice.id AND user_id = v_owner AND voided_at IS NULL;
  UPDATE public.invoices SET recorded_payment_total = v_applied,
    status = CASE WHEN payment_legacy_paid OR (v_applied > 0 AND v_applied = total) THEN 'Paid' ELSE 'Pending' END
    WHERE id = v_invoice.id AND user_id = v_owner;
  RETURN jsonb_build_object('id',v_payment.id,'reused',false);
END;
$$;

-- Only the invoker wrappers are exposed via the public Data API. The actual
-- privileged mutation functions are in the non-exposed finance_private schema.
REVOKE ALL ON FUNCTION finance_private.record_invoice_payment(uuid,numeric,numeric,numeric,numeric,date,text,text,text,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance_private.void_invoice_payment(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA finance_private TO authenticated;
GRANT EXECUTE ON FUNCTION finance_private.record_invoice_payment(uuid,numeric,numeric,numeric,numeric,date,text,text,text,uuid,timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION finance_private.void_invoice_payment(uuid,text) TO authenticated;
CREATE FUNCTION public.record_invoice_payment(
  p_invoice_id uuid,p_amount_applied numeric,p_received_inr numeric,p_bank_charges_inr numeric,p_deductions_inr numeric,
  p_receipt_date date,p_reference text,p_payment_method text,p_notes text,p_request_id uuid,p_expected_updated_at timestamptz
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT finance_private.record_invoice_payment(p_invoice_id,p_amount_applied,p_received_inr,p_bank_charges_inr,
    p_deductions_inr,p_receipt_date,p_reference,p_payment_method,p_notes,p_request_id,p_expected_updated_at);
$$;
CREATE FUNCTION public.void_invoice_payment(p_payment_id uuid,p_reason text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT finance_private.void_invoice_payment(p_payment_id,p_reason);
$$;
REVOKE ALL ON FUNCTION public.record_invoice_payment(uuid,numeric,numeric,numeric,numeric,date,text,text,text,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.void_invoice_payment(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_invoice_payment(uuid,numeric,numeric,numeric,numeric,date,text,text,text,uuid,timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.void_invoice_payment(uuid,text) TO authenticated;

-- Existing RPC signature and status values remain compatible with Phase 1/2.
CREATE OR REPLACE FUNCTION public.list_invoice_page(p_search text, p_status text, p_today date, p_offset integer, p_limit integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH filtered AS MATERIALIZED (
    SELECT i.id, i.invoice_number, i.client_id, i.invoice_date, i.due_date, i.created_at, i.total, i.currency, i.recorded_payment_total, i.payment_legacy_paid,
      CASE WHEN i.status = 'Paid' THEN 'Paid'
      WHEN i.due_date < coalesce(p_today, current_date) THEN 'Overdue' ELSE 'Pending' END AS effective_status,
      CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('id', c.id, 'name', c.name) END AS client
    FROM public.invoices i LEFT JOIN public.clients c ON c.id = i.client_id
    WHERE i.user_id = auth.uid() AND (
      coalesce(btrim(p_search), '') = '' OR
      strpos(lower(i.invoice_number), lower(btrim(p_search))) > 0 OR
      strpos(lower(coalesce(c.name, '')), lower(btrim(p_search))) > 0)
  ), scoped AS MATERIALIZED (
    SELECT * FROM filtered WHERE p_status = 'All' OR p_status = effective_status
      OR (p_status = 'Partial' AND effective_status <> 'Paid' AND recorded_payment_total > 0)
  ), page AS (
    SELECT * FROM scoped ORDER BY created_at DESC NULLS LAST, id DESC
    OFFSET greatest(coalesce(p_offset, 0), 0) LIMIT least(greatest(coalesce(p_limit, 25), 1), 100)
  )
  SELECT jsonb_build_object('rows', coalesce((SELECT jsonb_agg(
    (to_jsonb(page) - 'effective_status') || jsonb_build_object('status', page.effective_status)
    ORDER BY page.created_at DESC NULLS LAST, page.id DESC) FROM page), '[]'::jsonb),
    'total', (SELECT count(*) FROM scoped));
$$;
REVOKE ALL ON FUNCTION public.list_invoice_page(text,text,date,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_invoice_page(text,text,date,integer,integer) TO authenticated;

COMMIT;
