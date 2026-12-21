-- "Ik heb mijn rapport bekeken" (migration 61). One transaction, rolled back.
-- Prints PASS/FAIL lines. The last block drops the card check from the insert
-- policy inside this transaction, to prove the attacks below would be seen.
SET client_min_messages = warning;
BEGIN;
CREATE TEMP TABLE out (n serial, line text);
GRANT ALL ON out, out_n_seq TO authenticated, anon;
CREATE TEMP TABLE ids (k text PRIMARY KEY, v uuid, ts timestamptz);
GRANT ALL ON ids TO authenticated, anon;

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
-- p confirms card c for publication ts (in tenant t); rows inserted or SQLSTATE.
CREATE FUNCTION pg_temp.seen(p uuid, c uuid, ts timestamptz, t uuid, stu uuid DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT bench.try(p, format(
    'INSERT INTO public.rapport_card_seen (tenant_id, rapport_card_id, student_id, card_published_at) VALUES (%L, %L, %L, %L)',
    t, c, coalesce(stu, p), ts))
$$;
CREATE FUNCTION pg_temp.count_as(p uuid, c uuid) RETURNS text LANGUAGE sql AS $$
  SELECT bench.try(p, format('SELECT 1 FROM public.rapport_card_seen WHERE rapport_card_id = %L', c))
$$;

DO $$
DECLARE
  tA uuid := pg_temp.seeded('tenants', 'A'); yA uuid := pg_temp.seeded('school_years', 'A');
  tB uuid := pg_temp.seeded('tenants', 'B');
  admA uuid := pg_temp.who('A', 'admin'); tchA uuid := pg_temp.who('A', 'teacher');
  lbA uuid := pg_temp.who('A', 'leerlingenbegeleiding');
  stuA uuid := pg_temp.who('A', 'student'); stuB uuid := pg_temp.who('B', 'student');
  other uuid; pub uuid; draft uuid; othersCard uuid; ts timestamptz := '2026-12-20 10:00+01';
  res text;
BEGIN
  other := bench.person('A', tA, 'student', 'Klasgenoot');
  INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, kind, status, published_at)
    VALUES (tA, stuA, yA, 2, 'cijfer', 'published', ts) RETURNING id INTO pub;
  INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, kind, status)
    VALUES (tA, stuA, yA, 2, 'doelen', 'draft') RETURNING id INTO draft;
  INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, kind, status, published_at)
    VALUES (tA, other, yA, 2, 'cijfer', 'published', ts) RETURNING id INTO othersCard;
  INSERT INTO ids VALUES ('pub', pub, ts), ('othersCard', othersCard, ts), ('stuA', stuA, NULL), ('tA', tA, NULL);

  -- who may confirm what
  res := pg_temp.seen(stuA, pub, ts, tA);
  PERFORM pg_temp.ok('pupil confirms their own published rapport', res = '1', res);
  res := pg_temp.seen(stuA, othersCard, ts, tA);
  PERFORM pg_temp.ok('pupil cannot confirm a classmate''s rapport', res LIKE 'E%', res);
  res := pg_temp.seen(stuA, othersCard, ts, tA, other);
  PERFORM pg_temp.ok('pupil cannot confirm in a classmate''s name', res LIKE 'E%', res);
  res := pg_temp.seen(stuA, draft, ts, tA);
  PERFORM pg_temp.ok('pupil cannot confirm a draft', res LIKE 'E%', res);
  res := pg_temp.seen(stuA, pub, ts - interval '1 day', tA);
  PERFORM pg_temp.ok('pupil cannot confirm an earlier publication of the rapport', res LIKE 'E%', res);
  res := pg_temp.seen(admA, pub, ts, tA, stuA);
  PERFORM pg_temp.ok('admin cannot confirm on the pupil''s behalf', res LIKE 'E%', res);
  res := pg_temp.seen(tchA, pub, ts, tA, stuA);
  PERFORM pg_temp.ok('teacher cannot confirm on the pupil''s behalf', res LIKE 'E%', res);
  res := pg_temp.seen(stuB, pub, ts, tB, stuB);
  PERFORM pg_temp.ok('pupil of another school cannot confirm it', res LIKE 'E%', res);
  res := pg_temp.seen(stuB, pub, ts, tA, stuA);
  PERFORM pg_temp.ok('pupil of another school cannot confirm it in the owner''s name', res LIKE 'E%', res);

  -- a real confirmation, then who sees it and whether it can be changed
  INSERT INTO rapport_card_seen (tenant_id, rapport_card_id, student_id, card_published_at) VALUES (tA, pub, stuA, ts);
  res := pg_temp.seen(stuA, pub, ts, tA);
  PERFORM pg_temp.ok('confirming the same publication twice is refused', res = 'E23505', res);
  PERFORM pg_temp.ok('pupil sees their own confirmation', pg_temp.count_as(stuA, pub) = '1', pg_temp.count_as(stuA, pub));
  PERFORM pg_temp.ok('admin sees it (overview)', pg_temp.count_as(admA, pub) = '1', pg_temp.count_as(admA, pub));
  PERFORM pg_temp.ok('leerlingenbegeleiding sees it', pg_temp.count_as(lbA, pub) = '1', pg_temp.count_as(lbA, pub));
  PERFORM pg_temp.ok('teacher does not see it', pg_temp.count_as(tchA, pub) = '0', pg_temp.count_as(tchA, pub));
  PERFORM pg_temp.ok('classmate does not see it', pg_temp.count_as(other, pub) = '0', pg_temp.count_as(other, pub));
  PERFORM pg_temp.ok('admin of another school does not see it', pg_temp.count_as(pg_temp.who('B', 'admin'), pub) = '0');
  res := bench.try(stuA, format('UPDATE public.rapport_card_seen SET seen_at = now() - interval ''30 days'' WHERE rapport_card_id = %L', pub));
  PERFORM pg_temp.ok('pupil cannot change the date of a confirmation', res IN ('0') OR res LIKE 'E%', res);
  res := bench.try(admA, format('DELETE FROM public.rapport_card_seen WHERE rapport_card_id = %L', pub));
  PERFORM pg_temp.ok('admin cannot delete a confirmation', res IN ('0') OR res LIKE 'E%', res);
  res := bench.try(stuA, format('DELETE FROM public.rapport_card_seen WHERE rapport_card_id = %L', pub));
  PERFORM pg_temp.ok('pupil cannot delete their confirmation', res IN ('0') OR res LIKE 'E%', res);

  -- a correction: taken back and published again asks again
  UPDATE rapport_cards SET published_at = ts + interval '2 days' WHERE id = pub;
  res := pg_temp.seen(stuA, pub, ts + interval '2 days', tA);
  PERFORM pg_temp.ok('after republishing the pupil confirms the new publication', res = '1', res);
  UPDATE rapport_cards SET published_at = ts WHERE id = pub;
END $$;

-- The checks can see the hole: without the card check, a pupil confirms a
-- classmate's rapport.
DO $$
DECLARE res text;
BEGIN
  DROP POLICY rapport_card_seen_insert ON public.rapport_card_seen;
  CREATE POLICY rapport_card_seen_insert ON public.rapport_card_seen FOR INSERT TO authenticated
    WITH CHECK (tenant_id = (SELECT get_my_tenant_id()));
  res := pg_temp.seen((SELECT v FROM ids WHERE k = 'stuA'), (SELECT v FROM ids WHERE k = 'othersCard'),
                      (SELECT ts FROM ids WHERE k = 'othersCard'), (SELECT v FROM ids WHERE k = 'tA'));
  PERFORM pg_temp.ok('[no card check] the test sees the hole: a classmate''s rapport is confirmed', res = '1', res);
END $$;

SELECT line FROM out ORDER BY n;
ROLLBACK;
