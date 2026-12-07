-- Rapport dagelijks werk / lesdoelen checks (migration 58).
-- One transaction, rolled back at the end. Prints PASS/FAIL lines.
-- The last block drops 58's publish and "afronden" guards inside this
-- transaction and repeats those attacks, to prove the checks can see the bug.
SET client_min_messages = warning;
BEGIN;
CREATE TEMP TABLE out (n serial, line text);
GRANT ALL ON out, out_n_seq TO authenticated, anon;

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

-- Ids shared by both blocks.
CREATE TEMP TABLE ids (k text PRIMARY KEY, v uuid);
GRANT ALL ON ids TO authenticated;

DO $$
DECLARE
  admA uuid := pg_temp.who('A', 'admin');   admB uuid := pg_temp.who('B', 'admin');
  tchA uuid := pg_temp.who('A', 'teacher'); stuA uuid := pg_temp.who('A', 'student');
  lbA  uuid := pg_temp.who('A', 'leerlingenbegeleiding');
  tA uuid := pg_temp.seeded('tenants', 'A'); tB uuid := pg_temp.seeded('tenants', 'B');
  cA uuid := pg_temp.seeded('classes', 'A'); yA uuid := pg_temp.seeded('school_years', 'A');
  gA uuid := pg_temp.seeded('rapport_goals', 'A');
  lnCijfer uuid := pg_temp.seeded('rapport_lines', 'A');
  stu2A uuid;
  c2 uuid; g2 uuid; g3 uuid; dc uuid; dl uuid; dc2 uuid; dl2 uuid; m uuid;
  res text; v text; n int;
BEGIN
  SELECT id INTO stu2A FROM bench.people WHERE school = 'A' AND role = 'student' AND id <> stuA LIMIT 1;
  IF stu2A IS NULL THEN SELECT student_id INTO stu2A FROM class_students WHERE class_id = cA AND student_id <> stuA LIMIT 1; END IF;

  -- A class in A without a teacher (the bench teacher does not teach it).
  INSERT INTO classes (tenant_id, school_year_id, name) VALUES (tA, yA, 'Koran G1') RETURNING id INTO c2;
  INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (tA, c2, 1, 1, 'Leest Al-Fatiha') RETURNING id INTO g2;

  -- ── goals ──────────────────────────────────────────────────────────────────
  res := bench.try(tchA, format($q$INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (%L, %L, 1, 2, 'Schrijft op de lijn')$q$, tA, cA));
  PERFORM pg_temp.ok('teacher adds a goal to own class', res = '1', res);
  res := bench.try(admA, format($q$INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (%L, %L, 1, 2, 'Leest vlot')$q$, tA, c2));
  PERFORM pg_temp.ok('admin adds a goal to any class of the school', res = '1', res);
  res := bench.try(tchA, format($q$INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (%L, %L, 1, 2, 'x')$q$, tA, c2));
  PERFORM pg_temp.ok('teacher cannot add a goal to a class they do not teach', res = 'E42501', res);
  res := bench.try(stuA, format($q$INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (%L, %L, 1, 2, 'x')$q$, tA, cA));
  PERFORM pg_temp.ok('pupil cannot add a goal', res = 'E42501', res);
  res := bench.try(lbA, format($q$INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (%L, %L, 1, 2, 'x')$q$, tA, cA));
  PERFORM pg_temp.ok('begeleiding cannot add a goal', res = 'E42501', res);
  res := bench.try(admB, format($q$INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (%L, %L, 1, 2, 'x')$q$, tB, cA));
  PERFORM pg_temp.ok('other school''s admin cannot put a goal on our class (own tenant_id)', res LIKE 'E%', res);
  res := bench.try(admB, format($q$INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (%L, %L, 1, 2, 'x')$q$, tA, cA));
  PERFORM pg_temp.ok('other school''s admin cannot put a goal on our class (our tenant_id)', res LIKE 'E%', res);
  res := bench.try(tchA, format($q$INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (%L, %L, 1, 2, '   ')$q$, tA, cA));
  PERFORM pg_temp.ok('an empty goal is refused', res = 'E23514', res);
  res := bench.try(stuA, format($q$SELECT 1 FROM rapport_goals WHERE id = %L$q$, gA));
  PERFORM pg_temp.ok('pupil cannot read the goal list', res = '0', res);
  res := bench.try(lbA, format($q$SELECT 1 FROM rapport_goals WHERE id = %L$q$, gA));
  PERFORM pg_temp.ok('begeleiding reads the goal list', res = '1', res);
  res := bench.try(admB, format($q$SELECT 1 FROM rapport_goals WHERE id = %L$q$, gA));
  PERFORM pg_temp.ok('other school cannot read our goals', res = '0', res);
  res := bench.try(tchA, format($q$UPDATE rapport_goals SET text = 'Kent alle letters' WHERE id = %L$q$, g2));
  PERFORM pg_temp.ok('teacher cannot edit a goal of a class they do not teach', res = '0', res);

  -- ── a fresh dagelijks werk card for pupil A (draft) ────────────────────────
  SELECT c.id INTO dc FROM rapport_cards c WHERE c.tenant_id = tA AND c.kind = 'doelen' LIMIT 1;
  SELECT l.id INTO dl FROM rapport_lines l WHERE l.rapport_card_id = dc LIMIT 1;
  INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (tA, cA, 1, 2, 'Schrijft een woord na dictee') RETURNING id INTO g3;
  INSERT INTO ids VALUES ('dc', dc), ('dl', dl), ('g3', g3), ('gA', gA);

  -- ── marks ──────────────────────────────────────────────────────────────────
  res := bench.try(tchA, format($q$INSERT INTO rapport_goal_marks (rapport_line_id, goal_id, mark) VALUES (%L, %L, 'goed')$q$, lnCijfer, gA));
  PERFORM pg_temp.ok('a goal mark cannot go on a score rapport', res = 'E23514', res);
  res := bench.try(admA, format($q$INSERT INTO rapport_goal_marks (rapport_line_id, goal_id, mark) VALUES (%L, %L, 'goed')$q$, dl, g2));
  PERFORM pg_temp.ok('a goal of another class cannot be marked on this subject', res = 'E23514', res);
  res := bench.try(tchA, format($q$INSERT INTO rapport_goal_marks (rapport_line_id, goal_id, mark) VALUES (%L, %L, 'slecht')$q$, dl, g3));
  PERFORM pg_temp.ok('unknown mark refused', res = 'E23514', res);
  res := bench.try(stuA, format($q$INSERT INTO rapport_goal_marks (rapport_line_id, goal_id, mark) VALUES (%L, %L, 'uitstekend')$q$, dl, g3));
  PERFORM pg_temp.ok('pupil cannot mark their own goal', res = 'E42501', res);
  res := bench.try(admB, format($q$INSERT INTO rapport_goal_marks (rapport_line_id, goal_id, mark) VALUES (%L, %L, 'goed')$q$, dl, g3));
  PERFORM pg_temp.ok('other school''s admin cannot mark our pupil', res LIKE 'E%', res);

  PERFORM bench.become(tchA);
  INSERT INTO rapport_goal_marks (tenant_id, rapport_line_id, goal_id, mark, goal_text, updated_by)
    VALUES (tB, dl, g3, 'onvoldoende', 'iets anders', admA) RETURNING id INTO m;
  PERFORM bench.unbecome();
  SELECT tenant_id::text || '|' || goal_text || '|' || updated_by::text INTO v FROM rapport_goal_marks WHERE id = m;
  PERFORM pg_temp.ok('school, goal text and author come from the database, not the browser',
                     v = tA::text || '|Schrijft een woord na dictee|' || tchA::text, v);
  res := bench.try(stuA, format($q$SELECT 1 FROM rapport_goal_marks WHERE id = %L$q$, m));
  PERFORM pg_temp.ok('pupil cannot read a mark on a draft', res = '0', res);
  res := bench.try(admB, format($q$SELECT 1 FROM rapport_goal_marks WHERE id = %L$q$, m));
  PERFORM pg_temp.ok('other school cannot read our marks', res = '0', res);

  -- ── afronden ───────────────────────────────────────────────────────────────
  UPDATE rapport_lines SET comment = 'Goed bezig.' WHERE id = dl;
  res := bench.try(tchA, format($q$UPDATE rapport_lines SET done_at = now() WHERE id = %L$q$, dl));
  PERFORM pg_temp.ok('cannot close a subject with Onvoldoende without a comment', res = 'E23514', res);
  UPDATE rapport_goal_marks SET comment = 'Meer oefenen.' WHERE id = m;
  DELETE FROM rapport_goal_marks WHERE rapport_line_id = dl AND goal_id = gA;
  res := bench.try(tchA, format($q$UPDATE rapport_lines SET done_at = now() WHERE id = %L$q$, dl));
  PERFORM pg_temp.ok('cannot close a subject with a goal without a mark', res = 'E23514', res);
  INSERT INTO rapport_goal_marks (rapport_line_id, goal_id, mark) VALUES (dl, gA, 'goed');
  res := bench.try(tchA, format($q$UPDATE rapport_lines SET done_at = now(), comment = '' WHERE id = %L$q$, dl));
  PERFORM pg_temp.ok('cannot close a subject without a general comment', res = 'E23514', res);
  res := bench.try(tchA, format($q$UPDATE rapport_lines SET done_at = now() WHERE id = %L$q$, dl));
  PERFORM pg_temp.ok('teacher closes a complete subject', res = '1', res);

  -- ── publishing ─────────────────────────────────────────────────────────────
  UPDATE rapport_goal_marks SET comment = '' WHERE id = m;
  res := bench.try(admA, format($q$UPDATE rapport_cards SET status = 'published' WHERE id = %L$q$, dc));
  PERFORM pg_temp.ok('admin cannot publish while an Onvoldoende lacks a comment', res = 'E23514', res);
  UPDATE rapport_goal_marks SET comment = 'Meer oefenen.' WHERE id = m;
  UPDATE rapport_lines SET comment = NULL, done_at = NULL WHERE id = dl;
  res := bench.try(admA, format($q$UPDATE rapport_cards SET status = 'published' WHERE id = %L$q$, dc));
  PERFORM pg_temp.ok('admin cannot publish while a subject lacks its general comment', res = 'E23514', res);
  UPDATE rapport_lines SET comment = 'Goed bezig.' WHERE id = dl;

  -- 53's marks setting must not reach a dagelijks werk card.
  PERFORM bench.become(admA);
  PERFORM public.set_rapport_mode('mark');
  PERFORM bench.unbecome();
  SELECT mode INTO v FROM rapport_cards WHERE id = dc;
  PERFORM pg_temp.ok('switching the school to marks leaves a dagelijks werk card alone', v = 'score', v);
  res := bench.try(admA, format($q$UPDATE rapport_cards SET status = 'published' WHERE id = %L$q$, dc));
  PERFORM pg_temp.ok('admin publishes a complete card (school on marks, no subject mark needed)', res = '1', res);
  UPDATE rapport_cards SET status = 'published' WHERE id = dc;

  res := bench.try(stuA, format($q$SELECT 1 FROM rapport_goal_marks WHERE id = %L$q$, m));
  PERFORM pg_temp.ok('pupil reads own mark once published', res = '1', res);
  res := bench.try(tchA, format($q$UPDATE rapport_goal_marks SET mark = 'goed' WHERE id = %L$q$, m));
  PERFORM pg_temp.ok('teacher cannot change a mark after publishing', res = '0', res);
  res := bench.try(admA, format($q$UPDATE rapport_cards SET kind = 'cijfer' WHERE id = %L$q$, dc));
  PERFORM pg_temp.ok('a card cannot change kind', res = 'E23514', res);
  res := bench.try(admA, format($q$INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, kind) VALUES (%L, %L, %L, 1, 'cijfer')$q$, tA, stuA, yA));
  PERFORM pg_temp.ok('one score and one dagelijks werk card per semester (second kind refused only as a duplicate)', res = 'E23505', res);

  -- ── editing goals after publishing ─────────────────────────────────────────
  INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, kind) VALUES (tA, stu2A, yA, 1, 'doelen') RETURNING id INTO dc2;
  INSERT INTO rapport_lines (rapport_card_id, class_id) VALUES (dc2, cA) RETURNING id INTO dl2;
  INSERT INTO rapport_goal_marks (rapport_line_id, goal_id, mark) VALUES (dl2, g3, 'goed');
  PERFORM bench.become(tchA);
  UPDATE rapport_goals SET text = 'Schrijft twee woorden na dictee' WHERE id = g3;
  PERFORM bench.unbecome();
  SELECT goal_text INTO v FROM rapport_goal_marks WHERE id = m;
  PERFORM pg_temp.ok('a published rapport keeps the goal as it was', v = 'Schrijft een woord na dictee', v);
  SELECT goal_text INTO v FROM rapport_goal_marks WHERE rapport_line_id = dl2 AND goal_id = g3;
  PERFORM pg_temp.ok('a draft follows the edited goal', v = 'Schrijft twee woorden na dictee', v);

  PERFORM bench.become(tchA);
  DELETE FROM rapport_goals WHERE id = g3;
  PERFORM bench.unbecome();
  SELECT count(*) INTO n FROM rapport_goal_marks WHERE rapport_line_id = dl2;
  PERFORM pg_temp.ok('deleting a goal removes its marks from drafts', n = 0, n::text);
  SELECT coalesce(goal_text, '') || '|' || (goal_id IS NULL)::text INTO v FROM rapport_goal_marks WHERE id = m;
  PERFORM pg_temp.ok('deleting a goal keeps it on a published rapport', v = 'Schrijft een woord na dictee|true', coalesce(v, 'gone'));
END $$;

-- The checks can see the rule being broken: without 58's guards the same
-- attacks succeed.
DROP TRIGGER rapport_card_doelen_publish_guard ON rapport_cards;
DROP TRIGGER rapport_line_doelen_done_guard ON rapport_lines;
DO $$
DECLARE res text; dc uuid; dl uuid;
  tA uuid := pg_temp.seeded('tenants', 'A'); cA uuid := pg_temp.seeded('classes', 'A'); yA uuid := pg_temp.seeded('school_years', 'A');
BEGIN
  INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, kind)
    VALUES (tA, pg_temp.who('A', 'student'), yA, 2, 'doelen') RETURNING id INTO dc;
  INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (tA, cA, 2, 1, 'Leest een zin');
  INSERT INTO rapport_lines (rapport_card_id, class_id) VALUES (dc, cA) RETURNING id INTO dl;
  res := bench.try(pg_temp.who('A', 'teacher'), format($q$UPDATE rapport_lines SET done_at = now() WHERE id = %L$q$, dl));
  PERFORM pg_temp.ok('[no guard] the test sees the bug: subject closed with an unmarked goal', res = '1', res);
  res := bench.try(pg_temp.who('A', 'admin'), format($q$UPDATE rapport_cards SET status = 'published' WHERE id = %L$q$, dc));
  PERFORM pg_temp.ok('[no guard] the test sees the bug: unfinished dagelijks werk card published', res = '1', res);
END $$;

SELECT line FROM out ORDER BY n;
ROLLBACK;
