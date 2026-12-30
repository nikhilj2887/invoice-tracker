-- Extend the original invoice currency check to include Danish Krone (DKK)
-- and all currencies already supported by the application.
-- No invoices, totals, RLS policies or column defaults are modified.
-- Run before deploying the frontend. The check is validated against existing
-- rows, so the migration fails rather than changing or deleting invalid data.
ALTER TABLE public.invoices
  DROP CONSTRAINT IF EXISTS invoices_currency_check,
  ADD CONSTRAINT invoices_currency_check
    CHECK (currency IN (
      'USD', 'EUR', 'INR', 'GBP', 'DKK', 'AED', 'AUD',
      'CAD', 'SGD', 'JPY', 'CNY', 'SAR', 'QAR'
    ));
