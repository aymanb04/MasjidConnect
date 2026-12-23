-- Undo 63: DELETES every eindrapport (cards, comments and pupils' confirmations).
-- Semester rapports are untouched. Deploy an app version without the
-- eindrapport FIRST: the rapport pages read the columns dropped here.
BEGIN;
DELETE FROM public.rapport_cards WHERE kind = 'eind';
ALTER TABLE public.rapport_lines DROP CONSTRAINT IF EXISTS rapport_lines_semester_marks_check;
ALTER TABLE public.rapport_lines
  DROP COLUMN IF EXISTS s1_result, DROP COLUMN IF EXISTS s2_result,
  DROP COLUMN IF EXISTS s1_mark,   DROP COLUMN IF EXISTS s2_mark;
ALTER TABLE public.rapport_cards DROP CONSTRAINT IF EXISTS rapport_cards_eind_semester_check;
ALTER TABLE public.rapport_cards DROP CONSTRAINT IF EXISTS rapport_cards_kind_check;
ALTER TABLE public.rapport_cards ADD  CONSTRAINT rapport_cards_kind_check CHECK (kind IN ('cijfer', 'doelen'));
COMMIT;
