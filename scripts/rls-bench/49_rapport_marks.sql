-- Rapport marks checks (migration 53).
-- One transaction, rolled back at the end. Prints PASS/FAIL lines.
-- The last block drops 53's CHECK and publish trigger inside this transaction and
-- repeats the two attacks, to prove these checks can see the rule being broken.
SET client_min_messages = warning;
BEGIN;
CREATE TEMP TABLE out (n serial, line text);
GRANT ALL ON out, out_n_seq TO authenticated, anon;

CREATE FUNCTION pg_temp.ok(name text, cond boolean, detail text DEFAULT '') RETURNS void LANGUAGE sql AS $$
  INSERT INTO out (line) VALUES (CASE WHEN cond THEN 'PASS  ' ELSE 'FAIL  ' END || name ||
    CASE WHEN cond OR detail = '' THEN '' ELSE ' -- ' || detail END)
$$;

CREATE FUNCTION pg_temp.line(s text) RETURNS uuid LANGUAGE sql AS $$
  SELECT key FROM bench.seeded WHERE tbl = 'rapport_lines' AND school = s LIMIT 1
$$;
CREATE FUNCTION pg_temp.card(s text) RETURNS uuid LANGUAGE sql AS $$
  SELECT key FROM bench.seeded WHERE tbl = 'rapport_cards' AND school = s LIMIT 1
$$;
CREATE FUNCTION pg_temp.who(s text, r text) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM bench.people WHERE school = s AND role = r
$$;

DO $$
DECLARE
  admA uuid := pg_temp.who('A', 'admin');   admB uuid := pg_temp.who('B', 'admin');
  tchA uuid := pg_temp.who('A', 'teacher'); stuA uuid := pg_temp.who('A', 'student');
  lnA uuid := pg_temp.line('A'); lnB uuid := pg_temp.line('B');
  cdA uuid := pg_temp.card('A'); cdB uuid := pg_temp.card('B');
  res text; v text; u uuid;
BEGIN
  -- ── the setting ────────────────────────────────────────────────────────────
  res := bench.try(tchA, $q$SELECT public.set_rapport_mode('mark')$q$);
  PERFORM pg_temp.ok('teacher cannot change the rapport setting', res = 'E42501', res);
  res := bench.try(stuA, $q$SELECT public.set_rapport_mode('mark')$q$);
  PERFORM pg_temp.ok('pupil cannot change the rapport setting', res = 'E42501', res);
  res := bench.try(admA, $q$SELECT public.set_rapport_mode('cijfers')$q$);
  PERFORM pg_temp.ok('unknown setting refused', res = 'E22023', res);
  res := bench.try(admA, format($q$UPDATE public.tenants SET rapport_mode = 'mark' WHERE id = %L$q$,
                                (SELECT tenant_id FROM rapport_cards WHERE id = cdA)));
  PERFORM pg_temp.ok('admin cannot write the tenants row directly (only via the function)', res = '0' OR res LIKE 'E%', res);

  PERFORM bench.become(admA);
  PERFORM public.set_rapport_mode('mark');
  PERFORM bench.unbecome();
  SELECT mode INTO v FROM rapport_cards WHERE id = cdA;
  PERFORM pg_temp.ok('admin switches own school to marks; its draft follows', v = 'mark', v);
  SELECT t.rapport_mode INTO v FROM tenants t JOIN rapport_cards c ON c.tenant_id = t.id WHERE c.id = cdB;
  PERFORM pg_temp.ok('the other school stays on scores', v = 'score', v);
  SELECT mode INTO v FROM rapport_cards WHERE id = cdB;
  PERFORM pg_temp.ok('the other school''s draft stays on scores', v = 'score', v);

  -- A new card takes the school's mode, whatever the browser sends.
  res := bench.try(admA, format($q$INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, mode)
                                 SELECT tenant_id, %L, school_year_id, 2, 'score' FROM rapport_cards WHERE id = %L$q$, stuA, cdA));
  PERFORM pg_temp.ok('control: admin can still make a card', res = '1', res);
  INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, mode)
    SELECT tenant_id, stuA, school_year_id, 2, 'score' FROM rapport_cards WHERE id = cdA RETURNING mode INTO v;
  PERFORM pg_temp.ok('a new card takes the school''s mode, not the one sent', v = 'mark', v);
  DELETE FROM rapport_cards WHERE student_id = stuA AND semester = 2;

  -- ── closing a line ─────────────────────────────────────────────────────────
  res := bench.try(tchA, format($q$UPDATE rapport_lines SET mark = 'onvoldoende', comment = '', done_at = now() WHERE id = %L$q$, lnA));
  PERFORM pg_temp.ok('teacher cannot close Onvoldoende without a comment', res = 'E23514', res);
  res := bench.try(tchA, format($q$UPDATE rapport_lines SET mark = 'voldoende', comment = '   ', done_at = now() WHERE id = %L$q$, lnA));
  PERFORM pg_temp.ok('teacher cannot close Voldoende with only spaces', res = 'E23514', res);
  res := bench.try(tchA, format($q$UPDATE rapport_lines SET mark = 'onvoldoende', comment = 'Meer oefenen.', done_at = now() WHERE id = %L$q$, lnA));
  PERFORM pg_temp.ok('teacher closes Onvoldoende with a comment', res = '1', res);
  res := bench.try(tchA, format($q$UPDATE rapport_lines SET mark = 'goed', comment = '', done_at = now() WHERE id = %L$q$, lnA));
  PERFORM pg_temp.ok('teacher closes Goed without a comment', res = '1', res);
  res := bench.try(tchA, format($q$UPDATE rapport_lines SET mark = 'onvoldoende', comment = '' WHERE id = %L$q$, lnA));
  PERFORM pg_temp.ok('an open line may hold Onvoldoende without a comment (work in progress)', res = '1', res);
  res := bench.try(tchA, format($q$UPDATE rapport_lines SET mark = 'slecht' WHERE id = %L$q$, lnA));
  PERFORM pg_temp.ok('unknown mark refused', res = 'E23514', res);
  res := bench.try(tchA, format($q$UPDATE rapport_lines SET mark = 'goed' WHERE id = %L$q$, lnB));
  PERFORM pg_temp.ok('teacher cannot mark another school''s line', res = '0' OR res LIKE 'E%', res);

  PERFORM bench.become(tchA);
  UPDATE rapport_lines SET mark = 'goed', done_at = now(), done_by = admA WHERE id = lnA;
  PERFORM bench.unbecome();
  SELECT done_by INTO u FROM rapport_lines WHERE id = lnA;
  PERFORM pg_temp.ok('done_by is who closed it, not what was sent', u = tchA, coalesce(u::text, 'null'));
  UPDATE rapport_lines SET mark = NULL, done_at = NULL WHERE id = lnA;

  -- ── publishing ─────────────────────────────────────────────────────────────
  res := bench.try(admA, format($q$UPDATE rapport_cards SET status = 'published' WHERE id = %L$q$, cdA));
  PERFORM pg_temp.ok('admin cannot publish a mark card with a subject without a mark', res = 'E23514', res);
  UPDATE rapport_lines SET mark = 'voldoende', comment = '' WHERE id = lnA;
  res := bench.try(admA, format($q$UPDATE rapport_cards SET status = 'published' WHERE id = %L$q$, cdA));
  PERFORM pg_temp.ok('admin cannot publish Voldoende without a comment', res = 'E23514', res);
  UPDATE rapport_lines SET comment = 'Goed bezig, tempo omhoog.' WHERE id = lnA;
  res := bench.try(admA, format($q$UPDATE rapport_cards SET status = 'published' WHERE id = %L$q$, cdA));
  PERFORM pg_temp.ok('admin publishes once every subject is complete', res = '1', res);
  res := bench.try(admB, format($q$UPDATE rapport_cards SET status = 'published' WHERE id = %L$q$, cdB));
  PERFORM pg_temp.ok('control: a score school publishes with no marks, as before', res = '1', res);
  res := bench.try(stuA, format($q$SELECT 1 FROM rapport_lines WHERE id = %L$q$, lnA));
  PERFORM pg_temp.ok('control: pupil still cannot read a draft line', res = '0', res);
END $$;

-- The checks can see the rule being broken: without 53's CHECK and trigger the
-- same two attacks succeed.
ALTER TABLE rapport_lines DROP CONSTRAINT rapport_lines_comment_required;
DROP TRIGGER rapport_card_publish_guard ON rapport_cards;
DO $$
DECLARE res text;
BEGIN
  UPDATE rapport_lines SET mark = NULL, comment = '' WHERE id = pg_temp.line('A');
  res := bench.try(pg_temp.who('A', 'teacher'), format($q$UPDATE rapport_lines SET mark = 'onvoldoende', comment = '', done_at = now() WHERE id = %L$q$, pg_temp.line('A')));
  PERFORM pg_temp.ok('[no CHECK] the test sees the bug: Onvoldoende closed without a comment', res = '1', res);
  res := bench.try(pg_temp.who('A', 'admin'), format($q$UPDATE rapport_cards SET status = 'published' WHERE id = %L$q$, pg_temp.card('A')));
  PERFORM pg_temp.ok('[no trigger] the test sees the bug: unfinished mark card published', res = '1', res);
END $$;

SELECT line FROM out ORDER BY n;
ROLLBACK;
