-- Undo 68. School years that were already made with it stay as they are.
BEGIN;
DROP FUNCTION IF EXISTS public.start_school_year(uuid, jsonb);
COMMIT;
