-- Start of semester 2 (migration 62): who may set it, and which days are
-- accepted. One transaction, rolled back. Prints PASS/FAIL lines.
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
  y uuid := (SELECT key FROM bench.seeded WHERE tbl = 'school_years' AND school = 'A' LIMIT 1);
  s date; e date; res text; r text;
BEGIN
  SELECT start_date, end_date INTO s, e FROM school_years WHERE id = y;
  FOREACH r IN ARRAY ARRAY['teacher', 'student', 'leerlingenbegeleiding'] LOOP
    res := bench.try(pg_temp.who('A', r), format('UPDATE public.school_years SET semester2_start = %L WHERE id = %L', s + 100, y));
    PERFORM pg_temp.ok(r || ' cannot set the start of semester 2', res = '0' OR res = 'E42501', res);
  END LOOP;
  res := bench.try(pg_temp.who('B', 'admin'), format('UPDATE public.school_years SET semester2_start = %L WHERE id = %L', s + 100, y));
  PERFORM pg_temp.ok('another school''s admin cannot set it', res = '0' OR res = 'E42501', res);
  res := bench.try(pg_temp.who('A', 'admin'), format('UPDATE public.school_years SET semester2_start = %L WHERE id = %L', s + 100, y));
  PERFORM pg_temp.ok('the school''s own admin sets it', res = '1', res);
  res := bench.try(pg_temp.who('A', 'admin'), format('UPDATE public.school_years SET semester2_start = %L WHERE id = %L', s, y));
  PERFORM pg_temp.ok('the first day of the school year is refused', res = 'E23514', res);
  res := bench.try(pg_temp.who('A', 'admin'), format('UPDATE public.school_years SET semester2_start = %L WHERE id = %L', e + 1, y));
  PERFORM pg_temp.ok('a day after the school year is refused', res = 'E23514', res);
  res := bench.try(pg_temp.who('A', 'admin'), format('UPDATE public.school_years SET semester2_start = NULL WHERE id = %L', y));
  PERFORM pg_temp.ok('the admin can clear it again', res = '1', res);
END $$;

SELECT line FROM out ORDER BY n;
ROLLBACK;
