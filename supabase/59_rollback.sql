-- Undo 59. Removes the function only; rapports it made stay (they are ordinary
-- dagelijks werk drafts, which the admin can still delete on Rapporten).
DROP FUNCTION IF EXISTS public.rapport_doelen_ensure(uuid, int);
