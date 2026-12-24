-- Undo 66: a teacher only sees the attendance they took themselves again.
BEGIN;
DROP POLICY IF EXISTS teacher_read_class_attendance_records  ON public.attendance_records;
DROP POLICY IF EXISTS teacher_read_class_attendance_sessions ON public.attendance_sessions;
DROP FUNCTION IF EXISTS public.my_class_attendance_session_ids();
COMMIT;
