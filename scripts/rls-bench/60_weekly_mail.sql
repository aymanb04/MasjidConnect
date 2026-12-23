-- The Monday mail (migration 67). One transaction, rolled back.
SET client_min_messages = warning;
BEGIN;
CREATE TEMP TABLE out (n serial, line text);
CREATE FUNCTION pg_temp.ok(name text, res text, want text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO out (line) VALUES (CASE WHEN res IS NOT DISTINCT FROM want THEN 'PASS  ' || name
    ELSE 'FAIL  ' || name || ' -- got ' || coalesce(res, 'nothing') || ', want ' || coalesce(want, 'nothing') END)
$$;
DO $$
DECLARE
  tA uuid := (SELECT key FROM bench.seeded WHERE tbl = 'tenants' AND school = 'A' LIMIT 1);
  tB uuid := (SELECT key FROM bench.seeded WHERE tbl = 'tenants' AND school = 'B' LIMIT 1);
  adm uuid := (SELECT id FROM bench.people WHERE school = 'A' AND role = 'admin');
  tch uuid := (SELECT id FROM bench.people WHERE school = 'A' AND role = 'teacher');
  stu uuid := (SELECT id FROM bench.people WHERE school = 'A' AND role = 'student');
  c uuid := (SELECT key FROM bench.seeded WHERE tbl = 'classes' AND school = 'A' LIMIT 1);
  stu2 uuid := (SELECT student_id FROM class_students WHERE class_id = c AND student_id <> stu LIMIT 1);
  f timestamptz := '2030-01-07 16:00Z'; u timestamptz := '2030-01-14 16:00Z'; w date := '2030-01-14';
  hw uuid; res text;
  claim text := format('SELECT 1 FROM public.parent_mail_claim(%L, %L, %L, %L, 100)', tA, w, f, u);
BEGIN
  INSERT INTO student_details (student_id, tenant_id, parent_email) VALUES (stu, tA, ' Ouder@X.be '), (stu2, tA, 'ouder@x.be')
    ON CONFLICT (student_id) DO UPDATE SET parent_email = excluded.parent_email;

  PERFORM pg_temp.ok('no news, no mail', (SELECT count(*)::text FROM parent_mail_digest(tA, f, u)), '0');
  INSERT INTO assignments (class_id, created_by, title, is_published, created_at) VALUES (c, tch, 'concept', false, f + interval '1 day');
  INSERT INTO student_notes (tenant_id, student_id, author_id, body, visible_to_student, created_at) VALUES (tA, stu, tch, 'intern', false, f + interval '1 day');
  INSERT INTO announcements (tenant_id, created_by, title, content, audience, is_published, published_at) VALUES (tA, adm, 'x', 'x', 'teachers', true, f + interval '1 day');
  PERFORM pg_temp.ok('a draft, an internal note and a message to teachers are no news', (SELECT count(*)::text FROM parent_mail_digest(tA, f, u)), '0');

  INSERT INTO assignments (class_id, created_by, title, is_published, created_at) VALUES (c, tch, 'taak', true, f + interval '1 day') RETURNING id INTO hw;
  INSERT INTO student_notes (tenant_id, student_id, author_id, body, visible_to_student, created_at) VALUES (tA, stu, tch, 'GEHEIM', true, f + interval '2 days');
  PERFORM pg_temp.ok('two children, one address: one mail with both kinds',
    (SELECT string_agg(email || ' ' || array_to_string(kinds, '+'), ',') FROM parent_mail_digest(tA, f, u)), 'ouder@x.be huiswerk+nota');
  PERFORM pg_temp.ok('the other school gets nothing of it', (SELECT count(*)::text FROM parent_mail_digest(tB, f, u)), '0');
  PERFORM pg_temp.ok('outside the week: nothing', (SELECT count(*)::text FROM parent_mail_digest(tA, u, u + interval '7 days')), '0');

  -- homework for one pupil only
  UPDATE student_details SET parent_email = 'twee@x.be' WHERE student_id = stu2;
  INSERT INTO assignment_students (assignment_id, student_id) VALUES (hw, stu);
  PERFORM pg_temp.ok('homework for one pupil: only that parent', (SELECT string_agg(email, ',') FROM parent_mail_digest(tA, f, u)), 'ouder@x.be');
  DELETE FROM assignment_students WHERE assignment_id = hw;

  PERFORM pg_temp.ok('switched off: nothing is handed out', (SELECT count(*)::text FROM parent_mail_claim(tA, w, f, u, 100)), '0');
  PERFORM pg_temp.ok('a teacher cannot switch it on', bench.try(tch, 'SELECT public.set_weekly_mail(true)'), 'E42501');
  PERFORM pg_temp.ok('a pupil cannot either', bench.try(stu, 'SELECT public.set_weekly_mail(true)'), 'E42501');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  PERFORM set_weekly_mail(true);
  PERFORM pg_temp.ok('the admin switches on the own school only', (SELECT string_agg(id::text, ',') FROM tenants WHERE weekly_mail), tA::text);
  PERFORM set_config('request.jwt.claims', '', true);

  PERFORM pg_temp.ok('at most as many as asked', (SELECT count(*)::text FROM parent_mail_claim(tA, w, f, u, 1)), '1');
  PERFORM pg_temp.ok('the next round gets the other one', (SELECT count(*)::text FROM parent_mail_claim(tA, w, f, u, 100)), '1');
  PERFORM pg_temp.ok('a second run sends nothing', (SELECT count(*)::text FROM parent_mail_claim(tA, w, f, u, 100)), '0');
  UPDATE parent_mail_log SET status = 'failed' WHERE tenant_id = tA AND week_start = w AND email_hash = parent_mail_hash(tA, 'twee@x.be');
  PERFORM pg_temp.ok('only a failed one is tried again', (SELECT string_agg(email, ',') FROM parent_mail_claim(tA, w, f, u, 100)), 'twee@x.be');
  PERFORM pg_temp.ok('no address in the log', (SELECT count(*)::text FROM parent_mail_log l WHERE l::text LIKE '%@%'), '0');

  UPDATE parent_mail_log SET status = 'refused' WHERE tenant_id = tA AND week_start = w;
  PERFORM pg_temp.ok('a refused address is not tried again', (SELECT count(*)::text FROM parent_mail_claim(tA, w, f, u, 100)), '0');
  UPDATE parent_mail_log SET status = 'failed', created_at = now() - interval '21 hours' WHERE tenant_id = tA AND week_start = w;
  PERFORM pg_temp.ok('nor a failed one the next day', (SELECT count(*)::text FROM parent_mail_claim(tA, w, f, u, 100)), '0');

  -- typed long ago, visible today
  INSERT INTO assignments (class_id, created_by, title, is_published, created_at) VALUES (c, tch, 'later', false, '2020-01-01') RETURNING id INTO hw;
  INSERT INTO assignment_students (assignment_id, student_id) VALUES (hw, stu);
  res := (SELECT count(*)::text FROM parent_mail_digest(tA, now(), now() + interval '1 second') WHERE email = 'ouder@x.be' AND 'huiswerk' = ANY (kinds));
  UPDATE assignments SET is_published = true WHERE id = hw;
  PERFORM pg_temp.ok('homework counts from the moment it is published', res || (SELECT count(*)::text FROM parent_mail_digest(tA, now(), now() + interval '1 second') WHERE email = 'ouder@x.be' AND 'huiswerk' = ANY (kinds)), '01');
  UPDATE assignments SET title = 'ander' WHERE id = hw;
  UPDATE student_notes SET visible_to_student = true WHERE student_id = stu AND body = 'intern';
  PERFORM pg_temp.ok('a note counts from the moment it is shared', (SELECT count(*)::text FROM parent_mail_digest(tA, now(), now() + interval '1 second') WHERE email = 'ouder@x.be' AND 'nota' = ANY (kinds)), '1');

  INSERT INTO parent_mail_optout (tenant_id, email_hash) VALUES (tA, parent_mail_hash(tA, 'TWEE@x.be'));
  PERFORM pg_temp.ok('no more mails after opting out', (SELECT string_agg(email, ',') FROM parent_mail_digest(tA, f, u)), 'ouder@x.be');
  UPDATE profiles SET is_active = false WHERE id = stu;
  PERFORM pg_temp.ok('a pupil who left: nothing', (SELECT count(*)::text FROM parent_mail_digest(tA, f, u)), '0');
  UPDATE profiles SET is_active = true WHERE id = stu;
  UPDATE student_details SET parent_email = 'ouder@x..be' WHERE student_id = stu;
  PERFORM pg_temp.ok('an address no mail server takes: skipped', (SELECT count(*)::text FROM parent_mail_digest(tA, f, u)), '0');
  UPDATE student_details SET parent_email = 'a@x.be; b@x.be' WHERE student_id = stu;
  PERFORM pg_temp.ok('two addresses in one field: skipped, not mailed wrongly', (SELECT count(*)::text FROM parent_mail_digest(tA, f, u)), '0');

  PERFORM pg_temp.ok('an admin cannot read addresses through the function', bench.try(adm, format('SELECT 1 FROM public.parent_mail_digest(%L, %L, %L)', tA, f, u)), 'E42501');
  PERFORM pg_temp.ok('nor hand them out', bench.try(adm, claim), 'E42501');
  PERFORM pg_temp.ok('a teacher does not see the log', bench.try(tch, 'SELECT 1 FROM public.parent_mail_log'), '0');
  PERFORM pg_temp.ok('an admin cannot change the log', bench.try(adm, 'DELETE FROM public.parent_mail_log'), 'E42501');
  PERFORM pg_temp.ok('an admin cannot undo an opt-out', bench.try(adm, 'DELETE FROM public.parent_mail_optout'), 'E42501');
END $$;
SELECT line FROM out ORDER BY n;
ROLLBACK;
