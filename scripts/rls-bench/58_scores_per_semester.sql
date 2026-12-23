-- Beoordelingen per semester (migration 65). One transaction, rolled back.
SET client_min_messages = warning;
BEGIN;
CREATE TEMP TABLE out (n serial, line text);
CREATE FUNCTION pg_temp.ok(name text, res text, want text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO out (line) VALUES (CASE WHEN res = want THEN 'PASS  ' ELSE 'FAIL  ' END || name ||
    CASE WHEN res = want THEN '' ELSE ' -- got ' || coalesce(res, 'nothing') || ', want ' || want END)
$$;
DO $$
DECLARE
  tch uuid := (SELECT id FROM bench.people WHERE school = 'A' AND role = 'teacher');
  stu uuid := (SELECT id FROM bench.people WHERE school = 'A' AND role = 'student');
  admB uuid := (SELECT id FROM bench.people WHERE school = 'B' AND role = 'admin');
  cat uuid;
  ins text := 'INSERT INTO public.category_scores (category_id, student_id, semester, score, max_score) VALUES (%L, %L, %s, 9, 10)';
BEGIN
  SELECT cs.category_id INTO cat FROM category_scores cs WHERE cs.student_id = stu LIMIT 1;
  PERFORM pg_temp.ok('an existing score became semester 1', (SELECT semester::text FROM category_scores WHERE category_id = cat AND student_id = stu), '1');
  PERFORM pg_temp.ok('the teacher adds the score of semester 2', bench.try(tch, format(ins, cat, stu, 2)), '1');
  PERFORM pg_temp.ok('a second score for semester 1 is refused', bench.try(tch, format(ins, cat, stu, 1)), 'E23505');
  PERFORM pg_temp.ok('semester 3 is refused', bench.try(tch, format(ins, cat, stu, 3)), 'E23514');
  PERFORM pg_temp.ok('a pupil cannot add one', bench.try(stu, format(ins, cat, stu, 2)), 'E42501');
  PERFORM pg_temp.ok('another school''s admin cannot either', bench.try(admB, format(ins, cat, stu, 2)), 'E42501');
  -- As the teacher, because the log skips the service role.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', tch, 'role', 'authenticated')::text, true);
  UPDATE category_scores SET score = 1 WHERE category_id = cat AND student_id = stu AND semester = 1;
  DELETE FROM category_scores WHERE category_id = cat AND student_id = stu AND semester = 1;
  PERFORM pg_temp.ok('the change log says which semester was cleared', (SELECT metadata->'old'->>'semester' FROM audit_logs
    WHERE entity_type = 'category_scores' AND action = 'delete' AND subject_id = stu), '1');
END $$;
SELECT line FROM out ORDER BY n;
ROLLBACK;
