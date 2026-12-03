-- Oudercontact checks (migration 57). One transaction, rolled back at the end.
-- The last block drops 57's capacity trigger and repeats the double booking, to
-- prove the check can see the bug.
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

-- Fixtures (as postgres): a fresh free slot of the teacher, a slot of the admin
-- (not the pupils' teacher), and a pupil in school A who is in no class.
CREATE TEMP TABLE fx (k text PRIMARY KEY, v uuid);
GRANT ALL ON fx TO authenticated;
DO $$
DECLARE t uuid := (SELECT tenant_id FROM profiles WHERE id = pg_temp.who('A','teacher')); v uuid;
BEGIN
  INSERT INTO oudercontact_slots (tenant_id, teacher_id, starts_at, ends_at, capacity)
    VALUES (t, pg_temp.who('A','teacher'), now() + interval '2 days', now() + interval '2 days 10 minutes', 1) RETURNING id INTO v;
  INSERT INTO fx VALUES ('free', v);
  INSERT INTO oudercontact_slots (tenant_id, teacher_id, starts_at, ends_at, capacity)
    VALUES (t, pg_temp.who('A','teacher'), now() + interval '2 days 10 minutes', now() + interval '2 days 20 minutes', 1) RETURNING id INTO v;
  INSERT INTO fx VALUES ('free2', v);
  INSERT INTO oudercontact_slots (tenant_id, teacher_id, starts_at, ends_at, capacity)
    VALUES (t, pg_temp.who('A','admin'), now() + interval '3 days', now() + interval '3 days 10 minutes', 1) RETURNING id INTO v;
  INSERT INTO fx VALUES ('other', v);
  v := gen_random_uuid();
  INSERT INTO auth.users (id, email) VALUES (v, 'lonely.a@bench.test');
  INSERT INTO profiles (id, tenant_id, role, first_name, last_name, email) VALUES (v, t, 'student', 'Lonely', 'A', 'lonely.a@bench.test');
  INSERT INTO fx VALUES ('lonely', v);
END $$;

DO $$
DECLARE
  stu uuid := pg_temp.who('A','student'); stu2 uuid := pg_temp.who('A','student2');
  tch uuid := pg_temp.who('A','teacher'); admB uuid := pg_temp.who('B','admin');
  free uuid := (SELECT v FROM fx WHERE k='free'); free2 uuid := (SELECT v FROM fx WHERE k='free2');
  other uuid := (SELECT v FROM fx WHERE k='other'); lonely uuid := (SELECT v FROM fx WHERE k='lonely');
  res text; n bigint;
BEGIN
  -- the pupil's free-slot list
  PERFORM bench.become(stu);
  SELECT count(*) INTO n FROM public.get_free_oudercontact_slots() WHERE id IN (free, free2);
  PERFORM bench.unbecome();
  PERFORM pg_temp.ok('pupil sees the free slots of their own teacher', n = 2, n::text);
  PERFORM bench.become(stu);
  SELECT count(*) INTO n FROM public.get_free_oudercontact_slots() WHERE id = other;
  PERFORM bench.unbecome();
  PERFORM pg_temp.ok('…not a slot of someone who does not teach them', n = 0, n::text);

  -- booking rules
  res := bench.try(stu, format($q$INSERT INTO oudercontact_bookings (slot_id, student_id, booked_by) VALUES (%L, %L, %L)$q$, other, stu, stu));
  PERFORM pg_temp.ok('pupil cannot book with a teacher who does not teach them', res = 'E42501', res);
  INSERT INTO oudercontact_bookings (slot_id, student_id, booked_by) VALUES (free, stu, stu);   -- as postgres: stu took it
  res := bench.try(stu2, format($q$INSERT INTO oudercontact_bookings (slot_id, student_id, booked_by) VALUES (%L, %L, %L)$q$, free, stu2, stu2));
  PERFORM pg_temp.ok('a full slot refuses a second booking (capacity in the database)', res = 'E23514', res);
  PERFORM bench.become(stu2);
  SELECT count(*) INTO n FROM public.get_free_oudercontact_slots() WHERE id = free;
  PERFORM bench.unbecome();
  PERFORM pg_temp.ok('a full slot drops out of the free list', n = 0, n::text);
  res := bench.try(stu2, format($q$SELECT 1 FROM oudercontact_bookings WHERE slot_id = %L$q$, free));
  PERFORM pg_temp.ok('a pupil cannot read another pupil''s booking', res = '0', res);

  res := bench.try(tch, format($q$INSERT INTO oudercontact_bookings (slot_id, student_id, booked_by) VALUES (%L, %L, %L)$q$, free2, stu2, tch));
  PERFORM pg_temp.ok('teacher books for their own pupil on their own slot', res = '1', res);
  res := bench.try(tch, format($q$INSERT INTO oudercontact_bookings (slot_id, student_id, booked_by) VALUES (%L, %L, %L)$q$, free2, lonely, tch));
  PERFORM pg_temp.ok('teacher cannot book a pupil they do not teach', res = 'E42501', res);
  res := bench.try(tch, format($q$INSERT INTO oudercontact_bookings (slot_id, student_id, booked_by) VALUES (%L, %L, %L)$q$, other, stu2, tch));
  PERFORM pg_temp.ok('teacher cannot book on a colleague''s slot', res = 'E42501', res);
  res := bench.try(tch, format($q$DELETE FROM oudercontact_bookings WHERE slot_id = %L$q$, free));
  PERFORM pg_temp.ok('teacher can cancel a booking on their own slot', res = '1', res);
  res := bench.try(tch, format($q$SELECT 1 FROM oudercontact_bookings WHERE slot_id = %L$q$, free));
  PERFORM pg_temp.ok('control: teacher still reads bookings on their own slot', res = '1', res);

  -- niet nodig. Dates far from the seed's fixed '2026-12-05' mark for the same
  -- teacher and pupil: "current_date + 2" hit it exactly on 2026-12-03 (CI #131).
  res := bench.try(tch, format($q$INSERT INTO oudercontact_skips (tenant_id, teacher_id, student_id, on_date, created_by)
                                 SELECT tenant_id, %L, %L, current_date + 400, %L FROM profiles WHERE id = %L$q$, tch, stu2, tch, tch));
  PERFORM pg_temp.ok('teacher marks an own pupil "niet nodig"', res = '1', res);
  res := bench.try(tch, format($q$INSERT INTO oudercontact_skips (tenant_id, teacher_id, student_id, on_date, created_by)
                                 SELECT tenant_id, %L, %L, current_date + 400, %L FROM profiles WHERE id = %L$q$, tch, lonely, tch, tch));
  PERFORM pg_temp.ok('…not a pupil they do not teach', res = 'E42501', res);
  INSERT INTO oudercontact_skips (tenant_id, teacher_id, student_id, on_date, created_by)
    SELECT tenant_id, tch, stu2, current_date + 400, tch FROM profiles WHERE id = tch;
  res := bench.try(stu2, format($q$SELECT 1 FROM oudercontact_skips WHERE teacher_id = %L$q$, tch));
  PERFORM pg_temp.ok('pupils cannot read the "niet nodig" marks', res = '0', res);
  res := bench.try(admB, format($q$SELECT 1 FROM oudercontact_skips WHERE teacher_id = %L$q$, tch));
  PERFORM pg_temp.ok('another school cannot read them', res = '0', res);
  res := bench.try(pg_temp.who('A','admin'), format($q$SELECT 1 FROM oudercontact_skips WHERE teacher_id = %L$q$, tch));
  PERFORM pg_temp.ok('control: the school''s admin reads them', res ~ '^[1-9]', res);
END $$;

-- The check can see the bug: without the capacity trigger, a second pupil books the full slot.
DROP TRIGGER oudercontact_capacity_guard ON oudercontact_bookings;
DO $$
DECLARE res text := bench.try(pg_temp.who('A','student2'),
  format($q$INSERT INTO oudercontact_bookings (slot_id, student_id, booked_by) VALUES (%L, %L, %L)$q$,
         (SELECT v FROM fx WHERE k='free'), pg_temp.who('A','student2'), pg_temp.who('A','student2')));
BEGIN
  PERFORM pg_temp.ok('[no trigger] the test sees the bug: double booking goes through', res = '1', res);
END $$;

SELECT line FROM out ORDER BY n;
ROLLBACK;
