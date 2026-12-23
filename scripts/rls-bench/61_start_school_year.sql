-- The jaarovergang (migration 68): who may run it, what it copies, and that it
-- does nothing at all when something is wrong. One transaction, rolled back.
SET client_min_messages = warning;
BEGIN;
CREATE TEMP TABLE out (n serial, line text);
CREATE FUNCTION pg_temp.ok(name text, cond boolean, detail text DEFAULT '') RETURNS void LANGUAGE sql AS $$
  INSERT INTO out (line) VALUES (CASE WHEN cond THEN 'PASS  ' ELSE 'FAIL  ' END || name ||
    CASE WHEN cond OR detail = '' THEN '' ELSE ' -- ' || detail END)
$$;
CREATE FUNCTION pg_temp.who(s text, r text) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM bench.people WHERE school = s AND role = r
$$;

DO $$
DECLARE
  tn uuid; src uuid; nxt uuid := gen_random_uuid(); old uuid := gen_random_uuid(); k uuid; res text; r text;
  pupils jsonb; s date; classes_before int; own int; made int;
BEGIN
  SELECT tenant_id INTO tn FROM profiles WHERE id = pg_temp.who('A', 'admin');
  SELECT key INTO src FROM bench.seeded WHERE tbl = 'school_years' AND school = 'A' LIMIT 1;
  UPDATE school_years SET is_active = (id = src) WHERE tenant_id = tn;
  SELECT start_date INTO s FROM school_years WHERE id = src;
  INSERT INTO school_years (id, tenant_id, name, start_date, end_date, is_active) VALUES
    (nxt, tn, 'volgend', s + 365, s + 660, false), (old, tn, 'vorig', s - 365, s - 60, false);
  SELECT count(*) INTO own FROM classes WHERE school_year_id = src AND is_archived IS NOT TRUE;
  SELECT cs.class_id INTO k FROM class_students cs JOIN classes c ON c.id = cs.class_id
    JOIN profiles p ON p.id = cs.student_id AND p.is_active WHERE c.school_year_id = src AND c.is_archived IS NOT TRUE LIMIT 1;
  DELETE FROM class_sessions WHERE class_id = k; DELETE FROM grade_categories WHERE class_id = k;
  INSERT INTO class_sessions (class_id, tenant_id, day_of_week, start_time, end_time) VALUES (k, tn, 5, '10:00', '12:00');
  INSERT INTO grade_categories (tenant_id, class_id, name, source, weight) VALUES (tn, k, 'Huiswerk', 'huiswerk', 40), (tn, k, 'Examen', 'examen', 60);
  -- Every pupil of the old classes, plus one who is in none of them.
  SELECT jsonb_object_agg(class_id, ids) INTO pupils FROM (
    SELECT cs.class_id, jsonb_agg(cs.student_id) || to_jsonb(pg_temp.who('B', 'student')) AS ids
      FROM class_students cs JOIN classes c ON c.id = cs.class_id WHERE c.school_year_id = src GROUP BY 1) x;
  SELECT count(*) INTO classes_before FROM classes;

  FOREACH r IN ARRAY ARRAY['teacher', 'student', 'leerlingenbegeleiding'] LOOP
    res := bench.try(pg_temp.who('A', r), format('SELECT public.start_school_year(%L, %L)', nxt, pupils));
    PERFORM pg_temp.ok(r || ' cannot run the jaarovergang', res = 'E42501', res);
  END LOOP;
  res := bench.try(pg_temp.who('B', 'admin'), format('SELECT public.start_school_year(%L, %L)', nxt, pupils));
  PERFORM pg_temp.ok('another school''s admin cannot run it', left(res, 1) = 'E', res);
  res := bench.try(pg_temp.who('A', 'admin'), format('SELECT public.start_school_year(%L, %L)', old, pupils));
  PERFORM pg_temp.ok('not to an earlier year', res = 'EP0001', res);
  res := bench.try(pg_temp.who('A', 'admin'), format('SELECT public.start_school_year(%L, %L)', src, pupils));
  PERFORM pg_temp.ok('not to the active year itself', res = 'EP0001', res);
  PERFORM pg_temp.ok('nothing was made by the refused tries', (SELECT count(*) FROM classes) = classes_before);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.who('A', 'admin'), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  made := public.start_school_year(nxt, pupils);
  RESET ROLE;
  PERFORM pg_temp.ok('every class goes along', made = own AND own > 0
    AND (SELECT count(*) FROM classes WHERE school_year_id = nxt) = own, made || ' of ' || own);
  PERFORM pg_temp.ok('with its pupils, and nobody else',
    (SELECT count(*) FROM class_students cs JOIN classes c ON c.id = cs.class_id WHERE c.school_year_id = nxt)
    = (SELECT count(*) FROM class_students cs JOIN classes c ON c.id = cs.class_id JOIN profiles p ON p.id = cs.student_id AND p.is_active
        WHERE c.school_year_id = src AND c.is_archived IS NOT TRUE)
    AND NOT EXISTS (SELECT 1 FROM class_students cs JOIN classes c ON c.id = cs.class_id
        WHERE c.school_year_id = nxt AND cs.student_id = pg_temp.who('B', 'student')));
  PERFORM pg_temp.ok('with the lesson hours', (SELECT count(*) FROM class_sessions x JOIN classes c ON c.id = x.class_id WHERE c.school_year_id = nxt)
    = (SELECT count(*) FROM class_sessions x JOIN classes c ON c.id = x.class_id WHERE c.school_year_id = src AND c.is_archived IS NOT TRUE));
  PERFORM pg_temp.ok('with the puntenverdeling', (SELECT sum(weight) FROM grade_categories x JOIN classes c ON c.id = x.class_id WHERE c.school_year_id = nxt)
    = (SELECT sum(weight) FROM grade_categories x JOIN classes c ON c.id = x.class_id WHERE c.school_year_id = src AND c.is_archived IS NOT TRUE));
  PERFORM pg_temp.ok('without scores', NOT EXISTS (SELECT 1 FROM category_scores s JOIN grade_categories g ON g.id = s.category_id
    JOIN classes c ON c.id = g.class_id WHERE c.school_year_id = nxt));
  PERFORM pg_temp.ok('groups belong to the new year', NOT EXISTS (SELECT 1 FROM classes c JOIN groups g ON g.id = c.group_id
    WHERE c.school_year_id = nxt AND g.school_year_id <> nxt));
  PERFORM pg_temp.ok('the old year stays active', (SELECT is_active FROM school_years WHERE id = src) AND NOT (SELECT is_active FROM school_years WHERE id = nxt));
  res := bench.try(pg_temp.who('A', 'admin'), format('SELECT public.start_school_year(%L, %L)', nxt, pupils));
  PERFORM pg_temp.ok('a second time is refused', res = 'EP0001', res);
END $$;

SELECT line FROM out ORDER BY n;
ROLLBACK;
