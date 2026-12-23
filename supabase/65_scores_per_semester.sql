-- 65: a beoordeling (a score the teacher types in, like progressie or tajweed)
-- is per semester, the way an exam already is.
--
-- There was one score per pupil, part and year, so semester 2 would have counted
-- the score of semester 1. Scores that exist now become semester 1.
--
-- The app must be deployed right after this: until then the older version cannot
-- save a beoordeling (it shows "opslaan mislukt"; nothing is lost).
--
-- Needs 34 and 47. Idempotent. RUN IN: Supabase SQL editor. Undo: 65_rollback.sql.

BEGIN;

ALTER TABLE public.category_scores ADD COLUMN IF NOT EXISTS semester smallint NOT NULL DEFAULT 1;
ALTER TABLE public.category_scores DROP CONSTRAINT IF EXISTS category_scores_semester_check;
ALTER TABLE public.category_scores ADD  CONSTRAINT category_scores_semester_check CHECK (semester IN (1, 2));

ALTER TABLE public.category_scores DROP CONSTRAINT IF EXISTS category_scores_category_student_key;
ALTER TABLE public.category_scores DROP CONSTRAINT IF EXISTS category_scores_category_student_semester_key;
ALTER TABLE public.category_scores ADD  CONSTRAINT category_scores_category_student_semester_key
  UNIQUE (category_id, student_id, semester);


-- The change log (47): says which semester.
DROP TRIGGER IF EXISTS audit_grade_change ON public.category_scores;
CREATE TRIGGER audit_grade_change AFTER UPDATE OR DELETE ON public.category_scores
  FOR EACH ROW EXECUTE FUNCTION public.audit_grade_change('score,max_score,semester', 'note');

COMMIT;
