-- rapport_doelen_ensure checks (migration 59). One transaction, rolled back.
-- Prints PASS/FAIL lines. The last block removes the function's role check
-- inside this transaction and repeats the attack, to prove the check sees it.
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

DO $$
DECLARE
  tA uuid := pg_temp.seeded('tenants', 'A'); yA uuid := pg_temp.seeded('school_years', 'A');
  admA uuid := pg_temp.who('A', 'admin');   admB uuid := pg_temp.who('B', 'admin');
  tchA uuid := pg_temp.who('A', 'teacher'); stuA uuid := pg_temp.who('A', 'student');
  lbA  uuid := pg_temp.who('A', 'leerlingenbegeleiding');
  stu2A uuid; pIn uuid; pOut uuid; pPub uuid;
  gX uuid; cX uuid; cY uuid; cNo uuid; card uuid;
  res text; v text; n int;
BEGIN
  SELECT id INTO stu2A FROM bench.people WHERE school = 'A' AND role = 'student2';
  pIn  := bench.person('A', tA, 'student', 'Inactief');
  pOut := bench.person('A', tA, 'student', 'Buiten');
  pPub := bench.person('A', tA, 'student', 'Gepubliceerd');
  UPDATE profiles SET is_active = false WHERE id = pIn;

  INSERT INTO groups (tenant_id, school_year_id, name) VALUES (tA, yA, 'Groep 9') RETURNING id INTO gX;
  -- (the seed already puts stuA in a class of 'Groep 1')
  INSERT INTO classes (tenant_id, school_year_id, group_id, name) VALUES (tA, yA, gX, 'Groep 9 Arabisch') RETURNING id INTO cX;
  INSERT INTO classes (tenant_id, school_year_id, group_id, name) VALUES (tA, yA, gX, 'Groep 9 Koran')    RETURNING id INTO cY;
  INSERT INTO classes (tenant_id, school_year_id, group_id, name) VALUES (tA, yA, gX, 'Groep 9 Zonder')   RETURNING id INTO cNo;
  INSERT INTO class_teachers (class_id, teacher_id) VALUES (cX, tchA), (cNo, tchA);   -- not cY
  INSERT INTO class_students (class_id, student_id) VALUES
    (cX, stuA), (cX, stu2A), (cX, pIn), (cX, pPub), (cY, stuA), (cY, stu2A), (cNo, stuA), (cNo, stu2A);
  INSERT INTO rapport_goals (tenant_id, class_id, semester, position, text) VALUES
    (tA, cX, 2, 1, 'Leest een zin'), (tA, cY, 2, 1, 'Kent soera 1');
  -- stu2A already has a draft with only Koran on it; pPub a published one.
  INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, kind) VALUES (tA, stu2A, yA, 2, 'doelen') RETURNING id INTO card;
  INSERT INTO rapport_lines (rapport_card_id, class_id, comment) VALUES (card, cY, '');
  INSERT INTO ids VALUES ('stu2card', card);
  INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, kind, status) VALUES (tA, pPub, yA, 2, 'doelen', 'published') RETURNING id INTO card;
  INSERT INTO ids VALUES ('pubcard', card), ('cY', cY), ('tchA', tchA);

  -- ── who may call it ────────────────────────────────────────────────────────
  res := pg_temp.ens(stuA, cX, 2);  PERFORM pg_temp.ok('pupil cannot make rapports', res = 'E42501', res);
  res := pg_temp.ens(lbA, cX, 2);   PERFORM pg_temp.ok('begeleiding cannot make rapports', res = 'E42501', res);
  res := pg_temp.ens(tchA, cY, 2);  PERFORM pg_temp.ok('teacher cannot make rapports for a class they do not teach', res = 'E42501', res);
  res := pg_temp.ens(admB, cX, 2);  PERFORM pg_temp.ok('other school''s admin cannot make rapports for our class', res = 'E42501', res);
  res := pg_temp.ens(NULL, cX, 2);  PERFORM pg_temp.ok('no login, no rapports', res = 'E42501', res);
  res := pg_temp.ens(tchA, cX, 3);  PERFORM pg_temp.ok('semester 3 is refused', res = 'E23514', res);
  SELECT count(*) INTO n FROM rapport_cards WHERE tenant_id = tA AND semester = 2 AND kind = 'doelen';
  PERFORM pg_temp.ok('refused calls made nothing', n = 2, n::text);

  -- ── what it makes ──────────────────────────────────────────────────────────
  res := pg_temp.ens(tchA, cNo, 2); PERFORM pg_temp.ok('a class without lesdoelen gets no rapports', res = '0', res);
  res := pg_temp.ens(tchA, cX, 2);  PERFORM pg_temp.ok('teacher fills the class: 2 subjects added (new + existing draft)', res = '2', res);

  SELECT status || '|' || kind || '|' || level_snapshot || '|' || (generated_by = tchA)::text INTO v
    FROM rapport_cards WHERE student_id = stuA AND semester = 2 AND kind = 'doelen';
  PERFORM pg_temp.ok('new card: draft, dagelijks werk, level from the pupil''s groups, made by the teacher', v = 'draft|doelen|Groep 1 / Groep 9|true', coalesce(v, 'none'));
  SELECT count(*) INTO n FROM rapport_lines l JOIN rapport_cards c ON c.id = l.rapport_card_id
   WHERE c.student_id = stuA AND c.semester = 2 AND c.kind = 'doelen';
  PERFORM pg_temp.ok('new card has only this class on it', n = 1, n::text);
  SELECT string_agg(cl.name, ',' ORDER BY cl.name) INTO v FROM rapport_lines l JOIN classes cl ON cl.id = l.class_id
   WHERE l.rapport_card_id = (SELECT ids.v FROM ids WHERE k = 'stu2card');
  PERFORM pg_temp.ok('existing draft gets this class added', v = 'Groep 9 Arabisch,Groep 9 Koran', v);
  SELECT count(*) INTO n FROM rapport_lines WHERE rapport_card_id = (SELECT ids.v FROM ids WHERE k = 'pubcard');
  PERFORM pg_temp.ok('a published rapport is left alone', n = 0, n::text);
  SELECT count(*) INTO n FROM rapport_cards WHERE student_id IN (pIn, pOut) AND semester = 2;
  PERFORM pg_temp.ok('no rapport for an inactive pupil or a pupil outside the class', n = 0, n::text);
  SELECT count(*) INTO n FROM rapport_cards WHERE tenant_id = tA AND semester = 2 AND kind = 'cijfer';
  PERFORM pg_temp.ok('no score rapport is made', n = 0, n::text);

  res := pg_temp.ens(tchA, cX, 2);  PERFORM pg_temp.ok('calling it again adds nothing', res = '0', res);
  res := pg_temp.ens(admA, cY, 2);  PERFORM pg_temp.ok('admin fills any class of the school (1 subject missing)', res = '1', res);
  SELECT count(*) INTO n FROM rapport_cards WHERE student_id = stuA AND semester = 2 AND kind = 'doelen';
  PERFORM pg_temp.ok('still one dagelijks werk card per pupil', n = 1, n::text);
END $$;

-- The check can see the bug: without the role check, a teacher of another
-- class gets rapports made.
DO $$
DECLARE def text; res text;
BEGIN
  def := pg_get_functiondef('public.rapport_doelen_ensure(uuid,int)'::regprocedure);
  def := regexp_replace(def, 'IF NOT \(v_role = ''admin''.*?END IF;', '', 's');
  EXECUTE def;
  res := pg_temp.ens((SELECT ids.v FROM ids WHERE k = 'tchA'), (SELECT ids.v FROM ids WHERE k = 'cY'), 1);
  PERFORM pg_temp.ok('[no guard] the test sees the bug: teacher fills a class they do not teach', res ~ '^[0-9]+$', res);
END $$;

SELECT line FROM out ORDER BY n;
ROLLBACK;
