-- 65: a beoordeling (a score the teacher types in, like progressie or tajweed)
-- is per semester, the way an exam already is.
--
-- There was one score per pupil, part and year, so semester 2 would have counted
-- the score of semester 1. Scores that exist now become semester 1.
--
-- The app must be deployed right after this: until then the older version cannot
-- save a beoordeling (it shows "opslaan mislukt"; nothing is lost).
--
-- Needs 34. Idempotent. RUN IN: Supabase SQL editor. Undo: 65_rollback.sql.

BEGIN;

ALTER TABLE public.category_scores ADD COLUMN IF NOT EXISTS semester smallint NOT NULL DEFAULT 1;
ALTER TABLE public.category_scores DROP CONSTRAINT IF EXISTS category_scores_semester_check;
ALTER TABLE public.category_scores ADD  CONSTRAINT category_scores_semester_check CHECK (semester IN (1, 2));

ALTER TABLE public.category_scores DROP CONSTRAINT IF EXISTS category_scores_category_student_key;
ALTER TABLE public.category_scores DROP CONSTRAINT IF EXISTS category_scores_category_student_semester_key;
ALTER TABLE public.category_scores ADD  CONSTRAINT category_scores_category_student_semester_key
  UNIQUE (category_id, student_id, semester);

COMMIT;
