-- Undo 54. Roll back the app first: /api/tenant/logo writes this column.
-- No BEGIN/COMMIT: the bench runs this inside its own transaction.
ALTER TABLE public.tenants DROP COLUMN IF EXISTS logo_bg;
