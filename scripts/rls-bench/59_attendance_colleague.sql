-- A teacher reads, but does not change, attendance a colleague took for a class
-- they teach too (migration 66). One transaction, rolled back.
SET client_min_messages = warning;
BEGIN;
CREATE TEMP TABLE out (n serial, line text);
CREATE FUNCTION pg_temp.ok(name text, res text, want text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO out (line) VALUES (CASE WHEN res LIKE want THEN 'PASS  ' ELSE 'FAIL  ' END || name ||
    CASE WHEN res LIKE want THEN '' ELSE ' -- got ' || coalesce(res, 'nothing') || ', want ' || want END)
$$;
CREATE FUNCTION pg_temp.who(s text, r text) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM bench.people WHERE school = s AND role = r
$$;
DO $$
DECLARE
  tch uuid := pg_temp.who('A', 'teacher'); adm uuid := pg_temp.who('A', 'admin'); stu uuid := pg_temp.who('A', 'student');
  tchB uuid := pg_temp.who('B', 'teacher');
  t uuid; y uuid; c1 uuid := gen_random_uuid(); c2 uuid := gen_random_uuid(); s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid();
BEGIN
  SELECT tenant_id INTO t FROM profiles WHERE id = tch;
  SELECT id INTO y FROM school_years WHERE tenant_id = t LIMIT 1;
  -- c1: taught by tch. c2: not. Both lists were taken by the admin.
  INSERT INTO classes (id, tenant_id, school_year_id, name) VALUES (c1, t, y, 'Van mij'), (c2, t, y, 'Niet van mij');
  INSERT INTO class_teachers (class_id, teacher_id) VALUES (c1, tch);
  INSERT INTO class_students (class_id, student_id) VALUES (c1, stu), (c2, stu);
  INSERT INTO attendance_sessions (id, class_id, teacher_id, session_date) VALUES (s1, c1, adm, '2026-10-03'), (s2, c2, adm, '2026-10-03');
  INSERT INTO attendance_records (session_id, student_id, status) VALUES (s1, stu, 'absent'), (s2, stu, 'absent');

  PERFORM pg_temp.ok('sees the list of a colleague for the own class', bench.try(tch, format('SELECT 1 FROM public.attendance_sessions WHERE id = %L', s1)), '1');
  PERFORM pg_temp.ok('and who was absent', bench.try(tch, format('SELECT 1 FROM public.attendance_records WHERE session_id = %L', s1)), '1');
  PERFORM pg_temp.ok('not the list of a class of somebody else', bench.try(tch, format('SELECT 1 FROM public.attendance_sessions WHERE id = %L', s2)), '0');
  PERFORM pg_temp.ok('nor its records', bench.try(tch, format('SELECT 1 FROM public.attendance_records WHERE session_id = %L', s2)), '0');
  PERFORM pg_temp.ok('cannot change a colleague''s record', bench.try(tch, format('UPDATE public.attendance_records SET status = ''present'' WHERE session_id = %L', s1)), '0');
  PERFORM pg_temp.ok('cannot delete it', bench.try(tch, format('DELETE FROM public.attendance_records WHERE session_id = %L', s1)), '0');
  PERFORM pg_temp.ok('cannot save over it', bench.try(tch, format('INSERT INTO public.attendance_records (session_id, student_id, status) VALUES (%L, %L, ''present'') ON CONFLICT (session_id, student_id) DO UPDATE SET status = excluded.status', s1, stu)), 'E42501');
  PERFORM pg_temp.ok('cannot take over the list', bench.try(tch, format('UPDATE public.attendance_sessions SET teacher_id = %L WHERE id = %L', tch, s1)), '0');
  PERFORM pg_temp.ok('a teacher of another school sees nothing', bench.try(tchB, format('SELECT 1 FROM public.attendance_records WHERE session_id IN (%L, %L)', s1, s2)), '0');
  INSERT INTO class_teachers (class_id, teacher_id) VALUES (c1, tchB);
  PERFORM pg_temp.ok('not even when linked to the class by mistake', bench.try(tchB, format('SELECT 1 FROM public.attendance_records WHERE session_id = %L', s1)), '0');
END $$;
SELECT line FROM out ORDER BY n;
ROLLBACK;
