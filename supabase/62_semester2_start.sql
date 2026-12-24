-- 62: when semester 2 starts, per school year.
--
-- Homework and tests carry no semester, so a semester 2 rapport counted the
-- work of semester 1 as well (only exams are stored per semester). With this
-- date set, each rapport counts only the work of its own semester. The rule
-- itself is in lib/semester.ts; this only stores the date.
--
-- Empty (every existing school year) = nothing changes: both semesters keep
-- counting all work. The school's admin sets it on Rapporten; the existing
-- policies on school_years already let only that admin write it.
--
-- Additive, idempotent. RUN IN: Supabase SQL editor. Undo: 62_rollback.sql.

BEGIN;

ALTER TABLE public.school_years ADD COLUMN IF NOT EXISTS semester2_start date;
ALTER TABLE public.school_years DROP CONSTRAINT IF EXISTS school_years_semester2_start_check;
ALTER TABLE public.school_years ADD  CONSTRAINT school_years_semester2_start_check
  CHECK (semester2_start IS NULL OR (semester2_start > start_date AND semester2_start <= end_date));

COMMIT;
