-- 56: Betalingen keeps only lidgeld. Chart (per family) and lonen (teachers' pay) go.
--
-- Ayman's decision, 2026-12-02. Weekend schools keep these with their own
-- bookkeeping, and pay data was never declared in the DPA's Bijlage 1
-- (legal/TODO.md "Loonadministratie is niet aangegeven in Bijlage 1"). Removing
-- the data makes the DPA true again rather than widening it.
--
-- BEFORE RUNNING: export what is there (docs/internal/ops/2026-12-02_payments_export.sql,
-- run in the SQL editor, download each result as CSV, keep it in the private
-- backup). This migration DELETES:
--   - every row of staff_pay and payroll_entries (the tables are dropped);
--   - every fee_payments row with fee_type = 'chart';
--   - fee_config.chart_amount and chart_due.
-- Lidgeld (fee_type = 'membership') is untouched. fee_payments.family_id stays as
-- a column (always NULL now) so the admin policy needs no rewrite.
--
-- Idempotent. RUN IN: Supabase SQL editor. Undo: 56_rollback.sql (structure only;
-- the data comes back only from the export).

BEGIN;

DROP TABLE IF EXISTS public.payroll_entries;
DROP TABLE IF EXISTS public.staff_pay;

DELETE FROM public.fee_payments WHERE fee_type = 'chart';
DROP INDEX IF EXISTS public.uq_fee_payments_chart;
ALTER TABLE public.fee_payments DROP CONSTRAINT IF EXISTS fee_payments_target_check;
ALTER TABLE public.fee_payments DROP CONSTRAINT IF EXISTS fee_payments_fee_type_check;
ALTER TABLE public.fee_payments ADD CONSTRAINT fee_payments_fee_type_check CHECK (fee_type = 'membership');
ALTER TABLE public.fee_payments ADD CONSTRAINT fee_payments_target_check
  CHECK (student_id IS NOT NULL AND family_id IS NULL);

ALTER TABLE public.fee_config DROP COLUMN IF EXISTS chart_amount;
ALTER TABLE public.fee_config DROP COLUMN IF EXISTS chart_due;

COMMIT;
