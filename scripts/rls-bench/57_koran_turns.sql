-- Koran-beurten (migration 64): who can read, add and delete turns.
-- One transaction, rolled back.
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
CREATE FUNCTION pg_temp.seeded(t text, s text) RETURNS uuid LANGUAGE sql AS $$
  SELECT key FROM bench.seeded WHERE tbl = t AND school = s LIMIT 1
$$;
CREATE FUNCTION pg_temp.ins(t uuid, c uuid, s uuid, by_ uuid, day date DEFAULT '2026-10-03', su int DEFAULT 67, a int DEFAULT 1, b int DEFAULT 5)
RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.koran_turns (tenant_id, class_id, student_id, recorded_by, heard_on, surah, ayah_from, ayah_to, kind, result)
    VALUES (%L, %L, %L, %L, %L, %s, %s, %s, ''nieuw'', ''vlot'')', t, c, s, by_, day, su, a, b)
$$;

DO $$
DECLARE
  tA uuid := pg_temp.seeded('tenants', 'A'); tB uuid := pg_temp.seeded('tenants', 'B');
  cA uuid := pg_temp.seeded('classes', 'A'); cB uuid := pg_temp.seeded('classes', 'B');
  admA uuid := pg_temp.who('A', 'admin');    admB uuid := pg_temp.who('B', 'admin');
  tchA uuid := pg_temp.who('A', 'teacher');  tchB uuid := pg_temp.who('B', 'teacher');
  stuA uuid := pg_temp.who('A', 'student');  stuB uuid := pg_temp.who('B', 'student');
  begA uuid := pg_temp.who('A', 'leerlingenbegeleiding');
  c2 uuid := gen_random_uuid(); id1 uuid; r text;
  rd text := 'SELECT 1 FROM public.koran_turns';
BEGIN
  DELETE FROM koran_turns;   -- the seed's rows; everything here is rolled back
  INSERT INTO class_teachers (class_id, teacher_id) VALUES (cA, tchA) ON CONFLICT DO NOTHING;
  INSERT INTO class_students (class_id, student_id) VALUES (cA, stuA) ON CONFLICT DO NOTHING;
  INSERT INTO classes (id, tenant_id, school_year_id, name, koran_turns) SELECT c2, tA, school_year_id, 'Andere klas', true FROM classes WHERE id = cA;

  PERFORM pg_temp.ok('off by default: no turn for a class that is not switched on', bench.try(tchA, pg_temp.ins(tA, cA, stuA, tchA)), 'E42501');
  PERFORM pg_temp.ok('a teacher cannot switch it on', bench.try(tchA, format('UPDATE public.classes SET koran_turns = true WHERE id = %L', cA)), '0');
  PERFORM pg_temp.ok('the admin can switch it on', bench.try(admA, format('UPDATE public.classes SET koran_turns = true WHERE id = %L', cA)), '1');
  UPDATE classes SET koran_turns = true WHERE id IN (cA, cB);

  PERFORM pg_temp.ok('the teacher of the class adds a turn', bench.try(tchA, pg_temp.ins(tA, cA, stuA, tchA)), '1');
  PERFORM pg_temp.ok('the admin adds a turn', bench.try(admA, pg_temp.ins(tA, cA, stuA, admA)), '1');
  PERFORM pg_temp.ok('not for a class the teacher does not teach', bench.try(tchA, pg_temp.ins(tA, c2, stuA, tchA)), 'E42501');
  PERFORM pg_temp.ok('not for a pupil who is not in the class', bench.try(admA, pg_temp.ins(tA, c2, stuA, admA)), 'E42501');
  PERFORM pg_temp.ok('not in someone else''s name', bench.try(tchA, pg_temp.ins(tA, cA, stuA, admA)), 'E42501');
  PERFORM pg_temp.ok('not for a day that still has to come', bench.try(tchA, pg_temp.ins(tA, cA, stuA, tchA, current_date + 2)), 'E42501');
  PERFORM pg_temp.ok('soera 115 is refused', bench.try(tchA, pg_temp.ins(tA, cA, stuA, tchA, '2026-10-03', 115)), 'E23514');
  PERFORM pg_temp.ok('verses the wrong way round are refused', bench.try(tchA, pg_temp.ins(tA, cA, stuA, tchA, '2026-10-03', 67, 9, 2)), 'E23514');
  PERFORM pg_temp.ok('a pupil adds nothing', bench.try(stuA, pg_temp.ins(tA, cA, stuA, stuA)), 'E42501');
  PERFORM pg_temp.ok('leerlingenbegeleiding adds nothing', bench.try(begA, pg_temp.ins(tA, cA, stuA, begA)), 'E42501');
  PERFORM pg_temp.ok('another school''s admin adds nothing here', bench.try(admB, pg_temp.ins(tA, cA, stuA, admB)), 'E42501');
  PERFORM pg_temp.ok('nor under its own school with this class', bench.try(admB, pg_temp.ins(tB, cA, stuA, admB)), 'E42501');
  PERFORM pg_temp.ok('nor for this pupil in its own class', bench.try(admB, pg_temp.ins(tB, cB, stuA, admB)), 'E42501');

  INSERT INTO koran_turns (tenant_id, class_id, student_id, recorded_by, heard_on, surah, ayah_from, ayah_to, kind, result)
    VALUES (tA, cA, stuA, tchA, '2026-10-03', 67, 1, 5, 'nieuw', 'vlot') RETURNING id INTO id1;
  PERFORM pg_temp.ok('the pupil reads the own turn', bench.try(stuA, rd), '1');
  PERFORM pg_temp.ok('the teacher reads it', bench.try(tchA, rd), '1');
  PERFORM pg_temp.ok('leerlingenbegeleiding reads it', bench.try(begA, rd), '1');
  PERFORM pg_temp.ok('a pupil of another school does not', bench.try(stuB, rd), '0');
  PERFORM pg_temp.ok('a teacher of another school does not', bench.try(tchB, rd), '0');
  PERFORM pg_temp.ok('an admin of another school does not', bench.try(admB, rd), '0');
  PERFORM pg_temp.ok('nobody edits a turn', bench.try(tchA, 'UPDATE public.koran_turns SET result = ''opnieuw'''), '0');
  PERFORM pg_temp.ok('a pupil deletes nothing', bench.try(stuA, 'DELETE FROM public.koran_turns'), '0');
  PERFORM pg_temp.ok('another school''s admin deletes nothing', bench.try(admB, 'DELETE FROM public.koran_turns'), '0');
  PERFORM pg_temp.ok('the teacher deletes a wrong turn', bench.try(tchA, 'DELETE FROM public.koran_turns'), '1');
  DELETE FROM class_teachers WHERE class_id = cA AND teacher_id = tchA;
  PERFORM pg_temp.ok('a teacher of the same school without this class reads nothing', bench.try(tchA, rd), '0');
END $$;

SELECT line FROM out ORDER BY n;
ROLLBACK;
