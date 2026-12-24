-- Undo 62. Deploy an app version without the setting FIRST: the rapport pages
-- read this column. Only the chosen dates are lost.
BEGIN;
ALTER TABLE public.school_years DROP CONSTRAINT IF EXISTS school_years_semester2_start_check;
ALTER TABLE public.school_years DROP COLUMN IF EXISTS semester2_start;
COMMIT;
