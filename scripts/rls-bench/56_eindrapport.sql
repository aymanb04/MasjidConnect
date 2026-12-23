-- Eindrapport (migration 63): one per pupil per year, same rights and same
-- publish rule as a semester rapport. One transaction, rolled back.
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
CREATE FUNCTION pg_temp.seeded(t text, s text) RETURNS uuid LANGUAGE sql AS $$
  SELECT key FROM bench.seeded WHERE tbl = t AND school = s LIMIT 1
$$;

DO $$
DECLARE
  tA uuid := pg_temp.seeded('tenants', 'A'); yA uuid := pg_temp.seeded('school_years', 'A'); cA uuid := pg_temp.seeded('classes', 'A');
  admA uuid := pg_temp.who('A', 'admin'); tchA uuid := pg_temp.who('A', 'teacher'); admB uuid := pg_temp.who('B', 'admin');
  stuA uuid := pg_temp.who('A', 'student'); stuB uuid := pg_temp.who('B', 'student');
  card uuid; res text; n int;
  ins text := 'INSERT INTO public.rapport_cards (tenant_id, student_id, school_year_id, semester, kind) VALUES (%L, %L, %L, %s, ''eind'')';
BEGIN
  UPDATE tenants SET rapport_mode = 'mark' WHERE id = tA;
  res := bench.try(admA, format(ins, tA, stuA, yA, 1)); PERFORM pg_temp.ok('an eindrapport cannot sit in semester 1', res = 'E23514', res);
  res := bench.try(stuA, format(ins, tA, stuA, yA, 2)); PERFORM pg_temp.ok('a pupil cannot make one', res LIKE 'E%', res);
  res := bench.try(admB, format(ins, tA, stuA, yA, 2)); PERFORM pg_temp.ok('another school''s admin cannot make one', res LIKE 'E%', res);
  INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, kind) VALUES (tA, stuA, yA, 2, 'eind') RETURNING id INTO card;
  res := bench.try(admA, format(ins, tA, stuA, yA, 2)); PERFORM pg_temp.ok('only one per pupil per year', res = 'E23505', res);
  INSERT INTO rapport_lines (rapport_card_id, class_id, subject_snapshot, s1_result, s2_result, result, s1_mark, s2_mark)
    VALUES (card, cA, 'Arabisch', 70, 80, 75, 'goed', 'voldoende');

  SELECT count(*) INTO n FROM rapport_cards WHERE id = card AND mode = 'mark';
  PERFORM pg_temp.ok('it takes the school''s mode', n = 1);
  res := bench.try(stuA, format('SELECT 1 FROM public.rapport_lines WHERE rapport_card_id = %L', card));
  PERFORM pg_temp.ok('the pupil does not see a draft', res = '0', res);
  res := bench.try(tchA, format('UPDATE public.rapport_cards SET status = ''published'' WHERE id = %L', card));
  PERFORM pg_temp.ok('a teacher cannot publish it', res = '0' OR res LIKE 'E%', res);
  res := bench.try(admA, format('UPDATE public.rapport_cards SET status = ''published'' WHERE id = %L', card));
  PERFORM pg_temp.ok('no publishing without a mark for the year', res = 'E23514', res);
  res := bench.try(admA, format('UPDATE public.rapport_lines SET s1_mark = ''top'' WHERE rapport_card_id = %L', card));
  PERFORM pg_temp.ok('an unknown semester mark is refused', res = 'E23514', res);
  UPDATE rapport_lines SET mark = 'goed' WHERE rapport_card_id = card;
  UPDATE rapport_cards SET status = 'published', published_at = now() WHERE id = card;
  res := bench.try(stuA, format('SELECT 1 FROM public.rapport_lines WHERE rapport_card_id = %L', card));
  PERFORM pg_temp.ok('the pupil sees it once published', res = '1', res);
  res := bench.try(stuB, format('SELECT 1 FROM public.rapport_lines WHERE rapport_card_id = %L', card));
  PERFORM pg_temp.ok('a pupil of another school does not', res = '0', res);
END $$;

SELECT line FROM out ORDER BY n;
ROLLBACK;
