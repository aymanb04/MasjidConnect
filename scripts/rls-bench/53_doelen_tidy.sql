-- rapport_doelen_ensure tidy-up checks (migration 60). One transaction, rolled
-- back. Prints PASS/FAIL lines. The last block removes the "no comment"
-- condition inside this transaction to prove the checks would see it.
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
-- Call the function as person p and KEEP what it did; the result or the SQLSTATE.
CREATE FUNCTION pg_temp.ens(p uuid, c uuid, s int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v int;
BEGIN
  BEGIN
    PERFORM bench.become(p);
    v := public.rapport_doelen_ensure(c, s);
    PERFORM bench.unbecome();
    RETURN v::text;
  EXCEPTION WHEN OTHERS THEN
    PERFORM bench.unbecome();
    RETURN 'E' || SQLSTATE;
  END;
END $$;
CREATE TEMP TABLE ids (k text PRIMARY KEY, v uuid);


-- Helpers for this file: the class's line on a pupil's card, and does it exist.
CREATE FUNCTION pg_temp.has_line(s uuid, c uuid, sem int, k text DEFAULT 'doelen') RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM rapport_lines l JOIN rapport_cards rc ON rc.id = l.rapport_card_id
                  WHERE rc.student_id = s AND l.class_id = c AND rc.semester = sem AND rc.kind = k)
$$;
CREATE FUNCTION pg_temp.has_card(s uuid, sem int) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM rapport_cards WHERE student_id = s AND semester = sem AND kind = 'doelen')
$$;

DO $$
DECLARE
  tA uuid := pg_temp.seeded('tenants', 'A'); yA uuid := pg_temp.seeded('school_years', 'A');
  admA uuid := pg_temp.who('A', 'admin'); tchA uuid := pg_temp.who('A', 'teacher');
  stuA uuid := pg_temp.who('A', 'student');
  pLeft uuid; pBoth uuid; pWork uuid; pMark uuid; pPub uuid; pInact uuid; pOld uuid;
  gX uuid; cX uuid; cY uuid; cOther uuid; goalX uuid; card uuid; ln uuid;
  res text; n int;
BEGIN
  pLeft  := bench.person('A', tA, 'student', 'Vertrokken');
  pBoth  := bench.person('A', tA, 'student', 'Tweevakken');
  pWork  := bench.person('A', tA, 'student', 'Commentaar');
  pMark  := bench.person('A', tA, 'student', 'Beoordeeld');
  pPub   := bench.person('A', tA, 'student', 'Gepubliceerd');
  pInact := bench.person('A', tA, 'student', 'Inactief');
  pOld   := bench.person('A', tA, 'student', 'AnderSemester');

  INSERT INTO groups (tenant_id, school_year_id, name) VALUES (tA, yA, 'Groep 8') RETURNING id INTO gX;
  INSERT INTO classes (tenant_id, school_year_id, group_id, name) VALUES (tA, yA, gX, 'Groep 8 Arabisch') RETURNING id INTO cX;
  INSERT INTO classes (tenant_id, school_year_id, group_id, name) VALUES (tA, yA, gX, 'Groep 8 Koran')    RETURNING id INTO cY;
  INSERT INTO classes (tenant_id, school_year_id, group_id, name) VALUES (tA, yA, gX, 'Groep 8 Ander')    RETURNING id INTO cOther;
  INSERT INTO class_teachers (class_id, teacher_id) VALUES (cX, tchA), (cOther, tchA);   -- not cY
  INSERT INTO class_students (class_id, student_id) VALUES
    (cX, stuA), (cX, pLeft), (cX, pBoth), (cX, pWork), (cX, pMark), (cX, pPub), (cX, pInact),
    (cY, pBoth), (cY, stuA);
  INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (tA, cX, 2, 1, 'Leest een zin') RETURNING id INTO goalX;
  INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES (tA, cY, 2, 1, 'Kent soera 1');
  INSERT INTO ids VALUES ('cX', cX), ('tchA', tchA), ('pWork', pWork);

  -- The screens have filled both classes (59 behaviour).
  res := pg_temp.ens(admA, cX, 2);
  res := pg_temp.ens(admA, cY, 2);
  PERFORM pg_temp.ok('setup: every pupil of both classes has a line', pg_temp.has_line(pLeft, cX, 2) AND pg_temp.has_line(pBoth, cY, 2) AND pg_temp.has_line(pInact, cX, 2));

  -- Work on some lines, one card published, plus lines 60 must never touch.
  UPDATE rapport_lines SET comment = 'Goed bezig' WHERE class_id = cX
     AND rapport_card_id = (SELECT id FROM rapport_cards WHERE student_id = pWork AND semester = 2 AND kind = 'doelen');
  SELECT l.id INTO ln FROM rapport_lines l JOIN rapport_cards rc ON rc.id = l.rapport_card_id
   WHERE rc.student_id = pMark AND rc.semester = 2 AND rc.kind = 'doelen' AND l.class_id = cX;
  INSERT INTO rapport_goal_marks (rapport_line_id, goal_id, goal_text, mark) VALUES (ln, goalX, '', 'goed');
  -- (Published only once complete; then emptied, so only the status protects it.)
  SELECT l.id INTO ln FROM rapport_lines l JOIN rapport_cards rc ON rc.id = l.rapport_card_id
   WHERE rc.student_id = pPub AND rc.semester = 2 AND rc.kind = 'doelen' AND l.class_id = cX;
  INSERT INTO rapport_goal_marks (rapport_line_id, goal_id, goal_text, mark) VALUES (ln, goalX, '', 'goed');
  UPDATE rapport_lines SET comment = 'Klaar' WHERE id = ln;
  UPDATE rapport_cards SET status = 'published' WHERE student_id = pPub AND semester = 2 AND kind = 'doelen';
  DELETE FROM rapport_goal_marks WHERE rapport_line_id = ln;
  UPDATE rapport_lines SET comment = '' WHERE id = ln;
  INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, kind) VALUES (tA, pOld, yA, 1, 'doelen') RETURNING id INTO card;
  INSERT INTO rapport_lines (rapport_card_id, class_id, comment) VALUES (card, cX, '');
  INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, kind) VALUES (tA, pLeft, yA, 2, 'cijfer') RETURNING id INTO card;
  INSERT INTO rapport_lines (rapport_card_id, class_id, comment) VALUES (card, cX, '');

  -- Everybody except stuA leaves Groep 8 Arabisch; pInact stays but is made inactive.
  DELETE FROM class_students WHERE class_id = cX AND student_id IN (pLeft, pBoth, pWork, pMark, pPub);
  UPDATE profiles SET is_active = false WHERE id = pInact;

  -- ── who may tidy ───────────────────────────────────────────────────────────
  res := pg_temp.ens(tchA, cY, 2);
  PERFORM pg_temp.ok('teacher of another class cannot tidy this class', res = 'E42501', res);
  PERFORM pg_temp.ok('a refused call removed nothing', pg_temp.has_line(pLeft, cX, 2) AND pg_temp.has_line(pBoth, cY, 2));

  -- ── pupils who left ────────────────────────────────────────────────────────
  res := pg_temp.ens(tchA, cX, 2);
  PERFORM pg_temp.ok('teacher opens the screen: nothing new to add', res = '0', res);
  PERFORM pg_temp.ok('empty line of a pupil who left is removed', NOT pg_temp.has_line(pLeft, cX, 2));
  PERFORM pg_temp.ok('their card, now without subjects, is removed', NOT pg_temp.has_card(pLeft, 2));
  PERFORM pg_temp.ok('pupil in two classes: the left class goes, the other stays', NOT pg_temp.has_line(pBoth, cX, 2) AND pg_temp.has_line(pBoth, cY, 2));
  PERFORM pg_temp.ok('inactive pupil: empty line removed', NOT pg_temp.has_line(pInact, cX, 2));
  PERFORM pg_temp.ok('a line with a comment is kept', pg_temp.has_line(pWork, cX, 2));
  PERFORM pg_temp.ok('a line with a mark is kept', pg_temp.has_line(pMark, cX, 2));
  PERFORM pg_temp.ok('a published rapport is left alone', pg_temp.has_line(pPub, cX, 2));
  PERFORM pg_temp.ok('the other semester is left alone', pg_temp.has_line(pOld, cX, 1));
  PERFORM pg_temp.ok('a score rapport is left alone', pg_temp.has_line(pLeft, cX, 2, 'cijfer'));
  PERFORM pg_temp.ok('the pupil still in the class keeps the line', pg_temp.has_line(stuA, cX, 2));

  -- ── a class whose goals were all deleted ───────────────────────────────────
  UPDATE rapport_lines SET comment = 'Al begonnen' WHERE class_id = cY
     AND rapport_card_id = (SELECT id FROM rapport_cards WHERE student_id = stuA AND semester = 2 AND kind = 'doelen');
  DELETE FROM rapport_goals WHERE class_id = cY;
  res := pg_temp.ens(admA, cY, 2);
  PERFORM pg_temp.ok('class without goals: nothing added', res = '0', res);
  PERFORM pg_temp.ok('class without goals: empty lines removed', NOT pg_temp.has_line(pBoth, cY, 2));
  PERFORM pg_temp.ok('pupil with no subjects left loses the draft card', NOT pg_temp.has_card(pBoth, 2));
  PERFORM pg_temp.ok('class without goals: a line with a comment is kept', pg_temp.has_line(stuA, cY, 2));
  PERFORM pg_temp.ok('the pupil keeps their card while a subject is on it', pg_temp.has_card(stuA, 2));

  res := pg_temp.ens(tchA, cOther, 2);
  PERFORM pg_temp.ok('a class that never had goals: still 0, nothing breaks', res = '0', res);
  res := pg_temp.ens(admA, cX, 2);
  PERFORM pg_temp.ok('calling it again changes nothing', res = '0' AND pg_temp.has_line(pWork, cX, 2) AND pg_temp.has_line(stuA, cX, 2));
END $$;

-- The check can see the bug: without the "no comment" condition a line with
-- a teacher's comment on it would be deleted.
DO $$
DECLARE def text; res text; gone boolean;
BEGIN
  def := pg_get_functiondef('public.rapport_doelen_ensure(uuid,int)'::regprocedure);
  def := replace(def, 'AND length(btrim(COALESCE(l.comment, ''''::text))) = 0', '');
  def := replace(def, 'AND length(btrim(coalesce(l.comment, ''''))) = 0', '');
  EXECUTE def;
  res := pg_temp.ens((SELECT ids.v FROM ids WHERE k = 'tchA'), (SELECT ids.v FROM ids WHERE k = 'cX'), 2);
  gone := NOT pg_temp.has_line((SELECT ids.v FROM ids WHERE k = 'pWork'), (SELECT ids.v FROM ids WHERE k = 'cX'), 2);
  PERFORM pg_temp.ok('[no guard] the test sees the bug: a line with a comment is deleted', gone, res);
END $$;

SELECT line FROM out ORDER BY n;
ROLLBACK;
