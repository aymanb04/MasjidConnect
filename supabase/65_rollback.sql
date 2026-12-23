-- Undo 65: DELETES the beoordelingen of semester 2 where semester 1 has one too
-- (only one fits per pupil and part). Deploy the older app version right after.
BEGIN;
DELETE FROM public.category_scores b USING public.category_scores a
 WHERE b.semester = 2 AND a.semester = 1 AND a.category_id = b.category_id AND a.student_id = b.student_id;
ALTER TABLE public.category_scores DROP CONSTRAINT IF EXISTS category_scores_category_student_semester_key;
ALTER TABLE public.category_scores DROP CONSTRAINT IF EXISTS category_scores_category_student_key;
ALTER TABLE public.category_scores ADD  CONSTRAINT category_scores_category_student_key UNIQUE (category_id, student_id);
ALTER TABLE public.category_scores DROP CONSTRAINT IF EXISTS category_scores_semester_check;
ALTER TABLE public.category_scores DROP COLUMN IF EXISTS semester;

-- The change log (47): as before.
DROP TRIGGER IF EXISTS audit_grade_change ON public.category_scores;
CREATE TRIGGER audit_grade_change AFTER UPDATE OR DELETE ON public.category_scores
  FOR EACH ROW EXECUTE FUNCTION public.audit_grade_change('score,max_score', 'note');

COMMIT;
