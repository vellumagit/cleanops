ALTER TABLE public.membership_admin_data
  ADD COLUMN IF NOT EXISTS gst_registered boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.membership_admin_data.gst_registered IS
  'Owner/admin-managed GST registration status. Applies only to new contractor pay statements; it is not inferred from earnings.';

ALTER TABLE public.subcontractor_pay_items
  ADD COLUMN IF NOT EXISTS subtotal_cents integer,
  ADD COLUMN IF NOT EXISTS tax_rate_bps integer,
  ADD COLUMN IF NOT EXISTS tax_label text,
  ADD COLUMN IF NOT EXISTS tax_cents integer NOT NULL DEFAULT 0;

UPDATE public.subcontractor_pay_items
SET subtotal_cents = total_cents
WHERE subtotal_cents IS NULL;

ALTER TABLE public.subcontractor_pay_items
  ALTER COLUMN subtotal_cents SET DEFAULT 0,
  ALTER COLUMN subtotal_cents SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'subcontractor_pay_items_tax_rate_check'
      AND conrelid = 'public.subcontractor_pay_items'::regclass
  ) THEN
    ALTER TABLE public.subcontractor_pay_items
      ADD CONSTRAINT subcontractor_pay_items_tax_rate_check
        CHECK (tax_rate_bps IS NULL OR tax_rate_bps BETWEEN 1 AND 9999);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'subcontractor_pay_items_tax_totals_check'
      AND conrelid = 'public.subcontractor_pay_items'::regclass
  ) THEN
    ALTER TABLE public.subcontractor_pay_items
      ADD CONSTRAINT subcontractor_pay_items_tax_totals_check
        CHECK (
          subtotal_cents >= 0
          AND tax_cents >= 0
          AND total_cents = subtotal_cents + tax_cents
        );
  END IF;
END $$;

COMMENT ON COLUMN public.subcontractor_pay_items.subtotal_cents IS
  'Frozen contractor statement subtotal before GST. Existing statements are backfilled to their original total.';
COMMENT ON COLUMN public.subcontractor_pay_items.tax_rate_bps IS
  'Frozen tax rate in basis points for this statement item; NULL when no GST was charged.';
COMMENT ON COLUMN public.subcontractor_pay_items.tax_label IS
  'Frozen tax label displayed on this contractor invoice, such as GST.';
COMMENT ON COLUMN public.subcontractor_pay_items.tax_cents IS
  'Frozen GST amount in cents. total_cents is the amount due including this tax.';

NOTIFY pgrst, 'reload schema';
