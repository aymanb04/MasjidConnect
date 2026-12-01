-- Undo 53. Roll back the app first: the rapport screens read these columns and
-- call set_rapport_mode. Marks, "afgerond" state and the setting are lost.
-- No BEGIN/COMMIT: the bench runs this inside its own transaction.
DROP FUNCTION IF EXISTS public.set_rapport_mode(text);
DROP TRIGGER IF EXISTS rapport_line_done_by       ON public.rapport_lines;
DROP TRIGGER IF EXISTS rapport_card_publish_guard ON public.rapport_cards;
DROP TRIGGER IF EXISTS rapport_card_take_mode     ON public.rapport_cards;
DROP FUNCTION IF EXISTS public.rapport_line_done_by();
DROP FUNCTION IF EXISTS public.rapport_card_publish_guard();
DROP FUNCTION IF EXISTS public.rapport_card_take_mode();
ALTER TABLE public.rapport_lines DROP CONSTRAINT IF EXISTS rapport_lines_comment_required;
ALTER TABLE public.rapport_lines DROP CONSTRAINT IF EXISTS rapport_lines_mark_check;
ALTER TABLE public.rapport_lines DROP COLUMN IF EXISTS done_by;
ALTER TABLE public.rapport_lines DROP COLUMN IF EXISTS done_at;
ALTER TABLE public.rapport_lines DROP COLUMN IF EXISTS mark;
ALTER TABLE public.rapport_cards DROP COLUMN IF EXISTS mode;
ALTER TABLE public.tenants       DROP COLUMN IF EXISTS rapport_mode;
