-- 55: remove student_reports, the old uploaded-rapport table (and its storage rules).
--
-- Uploading a PDF rapport per pupil was retired on 2026-07-05, when the app
-- started generating rapports itself (rapport_cards / rapport_lines). The table
-- and its private bucket `student-reports` stayed behind, empty, but still had to
-- be exported, erased, policed and described. Data minimisation: they go.
--
-- SAFE BY CONSTRUCTION: the DO block below refuses to drop the table if it holds
-- even one row, so nothing is lost unseen and nobody has to look inside first.
-- If it refuses: stop, and decide with Ayman what those rows are.
--
-- The bucket itself is not SQL: scripts/drop-student-reports-bucket.mjs lists it
-- and refuses to delete a bucket that still holds files.
--
-- Idempotent. RUN IN: Supabase SQL editor. Undo: 55_rollback.sql (recreates the
-- empty table and its rules).

BEGIN;

DO $guard$
DECLARE n bigint;
BEGIN
  IF to_regclass('public.student_reports') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.student_reports' INTO n;
    IF n > 0 THEN
      RAISE EXCEPTION 'student_reports is not empty (% rows): not dropping it. Nothing was changed.', n;
    END IF;
  END IF;
END
$guard$;

DROP POLICY IF EXISTS reports_staff_select       ON storage.objects;
DROP POLICY IF EXISTS reports_staff_insert       ON storage.objects;
DROP POLICY IF EXISTS reports_staff_update       ON storage.objects;
DROP POLICY IF EXISTS reports_staff_delete       ON storage.objects;
DROP POLICY IF EXISTS reports_student_select_own ON storage.objects;

DROP TABLE IF EXISTS public.student_reports;

COMMIT;
