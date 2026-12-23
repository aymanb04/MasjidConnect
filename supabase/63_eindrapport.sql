-- 63: eindrapport, the year's rapport next to the two semester rapports.
--
-- A third kind of rapport card, 'eind', stored with semester 2 (one per pupil
-- per school year). Each subject shows the result of semester 1, of semester 2
-- and of the year. In a school on scores the year is the average of the two
-- semester results (lib/grading.ts yearResult); in a school on marks the
-- teacher picks the year's mark, under the same rules as a semester rapport
-- (53: comment with Voldoende/Onvoldoende, no publishing without a mark).
--
-- The semester results are copied onto the line, so a printed eindrapport never
-- changes when a semester rapport is corrected later. Who may read and write
-- follows the existing policies on rapport_cards and rapport_lines.
--
-- Needs 58. Additive, idempotent. RUN IN: Supabase SQL editor. Undo: 63_rollback.sql.

BEGIN;

ALTER TABLE public.rapport_cards DROP CONSTRAINT IF EXISTS rapport_cards_kind_check;
ALTER TABLE public.rapport_cards ADD  CONSTRAINT rapport_cards_kind_check CHECK (kind IN ('cijfer', 'doelen', 'eind'));
ALTER TABLE public.rapport_cards DROP CONSTRAINT IF EXISTS rapport_cards_eind_semester_check;
ALTER TABLE public.rapport_cards ADD  CONSTRAINT rapport_cards_eind_semester_check CHECK (kind <> 'eind' OR semester = 2);

ALTER TABLE public.rapport_lines
  ADD COLUMN IF NOT EXISTS s1_result numeric,
  ADD COLUMN IF NOT EXISTS s2_result numeric,
  ADD COLUMN IF NOT EXISTS s1_mark   text,
  ADD COLUMN IF NOT EXISTS s2_mark   text;
ALTER TABLE public.rapport_lines DROP CONSTRAINT IF EXISTS rapport_lines_semester_marks_check;
ALTER TABLE public.rapport_lines ADD  CONSTRAINT rapport_lines_semester_marks_check
  CHECK ((s1_mark IS NULL OR s1_mark IN ('uitstekend', 'goed', 'voldoende', 'onvoldoende'))
     AND (s2_mark IS NULL OR s2_mark IN ('uitstekend', 'goed', 'voldoende', 'onvoldoende')));

COMMIT;
