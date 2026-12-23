-- 66: a teacher sees the attendance a colleague (or the admin) took for a class
-- they teach too.
--
-- There is one list per class per day. A teacher only saw lists they took
-- themselves, so the app asked for a list that already existed. READING only:
-- changing stays with whoever took it and the admin, and a class somebody does
-- not teach stays invisible.
--
-- The lookup is a set, computed once per query (see 48).
--
-- Idempotent. RUN IN: Supabase SQL editor. Undo: 66_rollback.sql.

BEGIN;

CREATE OR REPLACE FUNCTION public.my_class_attendance_session_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $fn$
  SELECT s.id FROM attendance_sessions s
    JOIN class_teachers ct ON ct.class_id = s.class_id AND ct.teacher_id = (SELECT auth.uid())
    JOIN classes c ON c.id = s.class_id
   WHERE c.tenant_id = (SELECT get_my_tenant_id());
$fn$;
REVOKE ALL ON FUNCTION public.my_class_attendance_session_ids() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_class_attendance_session_ids() TO authenticated;

DROP POLICY IF EXISTS teacher_read_class_attendance_sessions ON public.attendance_sessions;
CREATE POLICY teacher_read_class_attendance_sessions ON public.attendance_sessions
  FOR SELECT TO authenticated
  USING (id IN (SELECT public.my_class_attendance_session_ids()));

DROP POLICY IF EXISTS teacher_read_class_attendance_records ON public.attendance_records;
CREATE POLICY teacher_read_class_attendance_records ON public.attendance_records
  FOR SELECT TO authenticated
  USING (session_id IN (SELECT public.my_class_attendance_session_ids()));

COMMIT;
