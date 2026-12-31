-- Phase 1: forward-only, transactional schema changes. Existing financial rows,
-- numbers, clients and settings are not rewritten. Inspect actual production
-- constraints/policies and take a backup before applying (see docs/PHASE_1.md).
BEGIN;

-- Prevent writes while numbering is seeded and the FK is replaced.
LOCK TABLE public.clients, public.invoices IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS client_request_id uuid;
ALTER TABLE public.invoice_items
  ADD COLUMN IF NOT EXISTS line_position integer;

-- Remove the original cascade. If the deployed schema has a different FK
-- name or other cascading FK, fail on preflight rather than assuming parity.
ALTER TABLE public.invoices DROP CONSTRAINT invoices_client_id_fkey;
ALTER TABLE public.invoices ADD CONSTRAINT invoices_client_id_fkey
  FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE RESTRICT;
-- Production preflight found manually managed client policies, including
-- a permissive SELECT USING (true). Permissive policies combine with OR, so
-- adding an owner policy alone would not close the access gap. Replace all
-- client policies with the intended owner-only archive workflow. No rows change.
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_settings ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'clients'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.clients', p.policyname);
  END LOOP;
END;
$$;
REVOKE ALL ON public.clients FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.clients TO authenticated;
CREATE POLICY clients_owner_select ON public.clients FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
CREATE POLICY clients_owner_insert ON public.clients FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY clients_owner_update ON public.clients FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- Actual production did not have the historical number or currency constraint.
-- Validate existing rows instead of repairing or renumbering them silently.
ALTER TABLE public.invoices ALTER COLUMN invoice_number SET NOT NULL;
ALTER TABLE public.invoices
  DROP CONSTRAINT IF EXISTS invoices_currency_check,
  ADD CONSTRAINT invoices_currency_check CHECK (currency IN (
    'USD','EUR','INR','GBP','DKK','AED','AUD','CAD','SGD','JPY','CNY','SAR','QAR'
  )),
  ALTER COLUMN currency SET NOT NULL;
-- A fresh historical schema already has a unique index. Reuse an equivalent
-- valid non-partial one, otherwise enforce global uniqueness on the live schema.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attname = 'invoice_number'
    WHERE i.indrelid = 'public.invoices'::regclass
      AND i.indisunique AND i.indisvalid AND i.indisready
      AND i.indpred IS NULL AND i.indexprs IS NULL
      AND i.indnkeyatts = 1 AND i.indkey[0] = a.attnum
  ) THEN
    CREATE UNIQUE INDEX finance_invoice_number_unique ON public.invoices(invoice_number);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_clients_owner_name ON public.clients(user_id, name, id);
CREATE INDEX IF NOT EXISTS idx_clients_active_name ON public.clients(user_id, name) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_invoices_owner_created ON public.invoices(user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_owner_due_status ON public.invoices(user_id, status, due_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_owner_request ON public.invoices(user_id, client_request_id) WHERE client_request_id IS NOT NULL;

-- No historical timestamps are invented; they remain NULL until a row is
-- subsequently created or edited through normal application operations.
CREATE OR REPLACE FUNCTION public.finance_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.finance_touch_updated_at() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER finance_touch_clients BEFORE INSERT OR UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.finance_touch_updated_at();
CREATE TRIGGER finance_touch_invoices BEFORE INSERT OR UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.finance_touch_updated_at();

-- Global annual counter preserves the existing globally unique invoice numbers.
-- This private table is never accessible to the browser; the only privileged
-- function is an INSERT trigger that returns NEW and cannot be called as RPC.
CREATE SCHEMA IF NOT EXISTS finance_private;
REVOKE ALL ON SCHEMA finance_private FROM PUBLIC, anon, authenticated;
CREATE TABLE finance_private.invoice_number_counters (
  invoice_year integer PRIMARY KEY,
  last_number numeric NOT NULL CHECK (last_number >= 0 AND last_number = trunc(last_number))
);
ALTER TABLE finance_private.invoice_number_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE finance_private.invoice_number_counters FROM PUBLIC, anon, authenticated;

INSERT INTO finance_private.invoice_number_counters(invoice_year, last_number)
SELECT split_part(invoice_number, '-', 2)::integer,
       max(split_part(invoice_number, '-', 3)::numeric)
FROM public.invoices
WHERE invoice_number ~ '^INV-[0-9]{4}-[0-9]+$'
GROUP BY 1;

CREATE FUNCTION finance_private.assign_invoice_number()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_year integer;
  v_number numeric;
  v_number_text text;
BEGIN
  IF auth.uid() IS NOT NULL AND NEW.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Invoice ownership mismatch' USING ERRCODE = '42501';
  END IF;

  -- Keep the old frontend compatible while DB is deployed before app.
  -- Explicit legacy numbers also advance the counter, without renumbering.
  IF NEW.invoice_number IS NOT NULL AND btrim(NEW.invoice_number) <> '' THEN
    IF NEW.invoice_number ~ '^INV-[0-9]{4}-[0-9]+$' THEN
      INSERT INTO finance_private.invoice_number_counters AS c(invoice_year, last_number)
      VALUES (split_part(NEW.invoice_number, '-', 2)::integer, split_part(NEW.invoice_number, '-', 3)::numeric)
      ON CONFLICT (invoice_year) DO UPDATE SET last_number = greatest(c.last_number, excluded.last_number);
    END IF;
    RETURN NEW;
  END IF;

  v_year := extract(year FROM NEW.invoice_date)::integer;
  IF v_year IS NULL OR v_year < 1 OR v_year > 9999 THEN
    RAISE EXCEPTION 'Invalid invoice year';
  END IF;

  -- The row-level lock taken by the upsert serializes allocations and rolls
  -- the counter back if the whole invoice transaction fails.
  INSERT INTO finance_private.invoice_number_counters AS c(invoice_year, last_number)
  VALUES (v_year, 1)
  ON CONFLICT (invoice_year) DO UPDATE SET last_number = c.last_number + 1
  RETURNING last_number INTO v_number;
  v_number_text := v_number::text;
  NEW.invoice_number := 'INV-' || lpad(v_year::text, 4, '0') || '-' ||
    lpad(v_number_text, greatest(3, length(v_number_text)), '0');
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION finance_private.assign_invoice_number() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER finance_assign_invoice_number BEFORE INSERT ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION finance_private.assign_invoice_number();

-- Keep historical numbers immutable and reject assigning another owner's or
-- an archived client, including through direct PostgREST writes.
CREATE FUNCTION public.finance_guard_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.invoice_number IS DISTINCT FROM OLD.invoice_number THEN
      RAISE EXCEPTION 'Existing invoice numbers cannot be changed';
    END IF;
    IF NEW.client_id IS NOT DISTINCT FROM OLD.client_id AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id THEN
      RETURN NEW;
    END IF;
  END IF;
  IF auth.uid() IS NOT NULL THEN
    IF NEW.user_id IS DISTINCT FROM auth.uid() OR NEW.client_id IS NULL THEN
      RAISE EXCEPTION 'A client owned by the signed-in user is required' USING ERRCODE = '42501';
    END IF;
    PERFORM 1 FROM public.clients c
      WHERE c.id = NEW.client_id AND c.user_id = NEW.user_id AND c.archived_at IS NULL
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Select an active client that belongs to your account' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.finance_guard_invoice() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER finance_guard_invoice BEFORE INSERT OR UPDATE OF client_id, user_id, invoice_number ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.finance_guard_invoice();

-- Transactional save, with owner RLS, exact numeric calculation, stale-edit
-- rejection, and a request ID to make retried creation safe.
CREATE FUNCTION public.save_invoice_v2(
  p_invoice_id uuid, p_client_id uuid, p_invoice_date date, p_due_date date,
  p_currency text, p_tax_rate numeric, p_notes text, p_items jsonb,
  p_expected_updated_at timestamptz, p_request_id uuid
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_owner uuid := auth.uid();
  v_invoice public.invoices%ROWTYPE;
  v_item record;
  v_subtotal numeric := 0;
  v_tax numeric;
  v_total numeric;
  v_max constant numeric := 99999999.99;
BEGIN
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Sign in to save an invoice' USING ERRCODE = '42501';
  END IF;
  IF p_invoice_id IS NULL THEN
    IF p_request_id IS NULL THEN RAISE EXCEPTION 'A creation request ID is required'; END IF;
    -- Serialize retries for the same user and request, not all invoices.
    PERFORM pg_advisory_xact_lock(hashtextextended(v_owner::text || ':' || p_request_id::text, 0));
    SELECT * INTO v_invoice FROM public.invoices
      WHERE user_id = v_owner AND client_request_id = p_request_id;
    IF FOUND THEN
      RETURN jsonb_build_object('id', v_invoice.id, 'invoice_number', v_invoice.invoice_number, 'reused', true);
    END IF;
  ELSE
    SELECT * INTO v_invoice FROM public.invoices WHERE id = p_invoice_id AND user_id = v_owner FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found or access denied' USING ERRCODE = '42501'; END IF;
    IF v_invoice.updated_at IS DISTINCT FROM p_expected_updated_at THEN
      RAISE EXCEPTION 'This invoice changed since it was opened. Reload it before editing.' USING ERRCODE = '40001';
    END IF;
  END IF;

  IF p_client_id IS NULL OR p_invoice_date IS NULL OR p_due_date IS NULL OR p_due_date < p_invoice_date THEN
    RAISE EXCEPTION 'Select a client and valid invoice and due dates';
  END IF;
  -- A historical invoice may keep its archived client; no new assignments.
  PERFORM 1 FROM public.clients c WHERE c.id = p_client_id AND c.user_id = v_owner
    AND (c.archived_at IS NULL OR (p_invoice_id IS NOT NULL AND v_invoice.client_id = c.id)) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Select an active client that belongs to your account' USING ERRCODE = '42501'; END IF;
  IF p_currency IS NULL OR p_currency NOT IN ('USD','EUR','INR','GBP','DKK','AED','AUD','CAD','SGD','JPY','CNY','SAR','QAR') THEN
    RAISE EXCEPTION 'Unsupported currency';
  END IF;
  IF p_tax_rate IS NULL OR NOT (p_tax_rate >= 0 AND p_tax_rate <= 100) THEN
    RAISE EXCEPTION 'Tax percentage must be 0 to 100';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Invoice line items must be an array';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Enter between 1 and 500 line items';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(description text, quantity numeric, price numeric)
  LOOP
    IF v_item.description IS NULL OR btrim(v_item.description) = '' OR
       v_item.quantity IS NULL OR NOT (v_item.quantity > 0 AND v_item.quantity <= v_max) OR
       v_item.price IS NULL OR NOT (v_item.price > 0 AND v_item.price <= v_max) OR
       v_item.quantity <> round(v_item.quantity, 2) OR v_item.price <> round(v_item.price, 2) THEN
      RAISE EXCEPTION 'Every line requires a description and positive quantity and price with up to two decimals';
    END IF;
    v_subtotal := v_subtotal + round(v_item.quantity * v_item.price, 2);
    IF v_subtotal > v_max THEN RAISE EXCEPTION 'Invoice amount exceeds the supported maximum'; END IF;
  END LOOP;
  v_tax := round(v_subtotal * p_tax_rate / 100, 2);
  v_total := v_subtotal + v_tax;
  IF v_total > v_max THEN RAISE EXCEPTION 'Invoice amount exceeds the supported maximum'; END IF;

  IF p_invoice_id IS NULL THEN
    INSERT INTO public.invoices(user_id, invoice_number, client_id, invoice_date, due_date,
      currency, subtotal, tax, total, status, notes, client_request_id)
    VALUES (v_owner, NULL, p_client_id, p_invoice_date, p_due_date,
      p_currency, v_subtotal, v_tax, v_total, 'Pending', p_notes, p_request_id)
    RETURNING * INTO v_invoice;
  ELSE
    UPDATE public.invoices SET client_id = p_client_id, invoice_date = p_invoice_date,
      due_date = p_due_date, currency = p_currency, subtotal = v_subtotal,
      tax = v_tax, total = v_total, notes = p_notes
    WHERE id = p_invoice_id AND user_id = v_owner RETURNING * INTO v_invoice;
    DELETE FROM public.invoice_items WHERE invoice_id = v_invoice.id;
    IF EXISTS (SELECT 1 FROM public.invoice_items WHERE invoice_id = v_invoice.id) THEN
      RAISE EXCEPTION 'Existing line items could not be replaced';
    END IF;
  END IF;

  INSERT INTO public.invoice_items(invoice_id, description, quantity, price, total, line_position)
    SELECT v_invoice.id, btrim(x.item->>'description'), (x.item->>'quantity')::numeric,
      (x.item->>'price')::numeric, round((x.item->>'quantity')::numeric * (x.item->>'price')::numeric, 2),
      x.position::integer
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS x(item, position);
  RETURN jsonb_build_object('id', v_invoice.id, 'invoice_number', v_invoice.invoice_number, 'reused', false);
END;
$$;
REVOKE ALL ON FUNCTION public.save_invoice_v2(uuid,uuid,date,date,text,numeric,text,jsonb,timestamptz,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_invoice_v2(uuid,uuid,date,date,text,numeric,text,jsonb,timestamptz,uuid) TO authenticated;

-- Server-side pagination + literal text search (no interpolated filter
-- strings), a stable order and a scoped row count. Paid/overdue status is
-- calculated consistently without mutating historical statuses.
CREATE FUNCTION public.list_invoice_page(p_search text, p_status text, p_today date, p_offset integer, p_limit integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH filtered AS MATERIALIZED (
    SELECT i.id, i.invoice_number, i.client_id, i.invoice_date, i.due_date, i.created_at, i.total, i.currency,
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
