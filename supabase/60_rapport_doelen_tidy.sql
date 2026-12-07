-- 60: The lesdoelen screen also tidies up. 2026-12-07.
--
-- rapport_doelen_ensure (59) only ever ADDED lines. A line could then be left
-- that nobody can fill in, and a dagelijks werk rapport with such a line
-- cannot be published:
--   - the pupil left the class (or was made inactive) after the line was made;
--   - every lesdoel of the class was deleted for that semester.
-- The function now first removes such a line when it is EMPTY: no mark, no
-- comment, not closed, on a DRAFT dagelijks werk card. A draft dagelijks werk
-- card left with no subject at all is removed as well. A line with any work on
-- it, a published card and a score rapport are never touched.
--
-- Same name, arguments, rights and return value as 59 (lines added). The
-- screens now also call it for a class that has no goals (any more).
--
-- Replaces one function, no table changes. Idempotent.
-- RUN IN: Supabase SQL editor, as one transaction. Undo: 60_rollback.sql
-- (puts 59's version back).

BEGIN;

CREATE OR REPLACE FUNCTION public.rapport_doelen_ensure(p_class uuid, p_semester int)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  v_me     uuid := auth.uid();
  v_tenant uuid := public.get_my_tenant_id();
  v_role   text := public.get_my_role();
  v_class  record;
  v_pupil  record;
  v_card   uuid;
  v_level  text;
  v_added  int := 0;
  v_has_goals boolean;
  v_emptied uuid[];
BEGIN
  IF v_me IS NULL OR v_tenant IS NULL THEN
    RAISE EXCEPTION 'niet aangemeld' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_semester NOT IN (1, 2) THEN
    RAISE EXCEPTION 'semester moet 1 of 2 zijn' USING ERRCODE = 'check_violation';
  END IF;

  SELECT c.id, c.name, c.tenant_id, c.school_year_id INTO v_class
    FROM public.classes c WHERE c.id = p_class AND NOT coalesce(c.is_archived, false);
  -- Another school's class looks the same as one that does not exist.
  IF v_class.id IS NULL OR v_class.tenant_id <> v_tenant THEN
    RAISE EXCEPTION 'klas niet gevonden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (v_role = 'admin'
          OR (v_role = 'teacher' AND EXISTS (SELECT 1 FROM public.class_teachers
                                              WHERE class_id = p_class AND teacher_id = v_me))) THEN
    RAISE EXCEPTION 'alleen het bestuur of een leerkracht van deze klas' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Two teachers opening the screen at once must not add a line twice.
  PERFORM pg_advisory_xact_lock(hashtextextended('rapport_doelen_ensure:' || p_class || ':' || p_semester, 0));

  v_has_goals := EXISTS (SELECT 1 FROM public.rapport_goals WHERE class_id = p_class AND semester = p_semester);

  -- 60: tidy first. An EMPTY line of this class (no mark, no comment, not
  -- closed) on a DRAFT dagelijks werk card goes away when the class has no
  -- goals this semester any more, or the pupil is no longer an active pupil
  -- of the class. Such a line could never be filled in and blocked publishing.
  -- A line with any work on it is never deleted.
  WITH gone AS (
    DELETE FROM public.rapport_lines l
     USING public.rapport_cards c
     WHERE c.id = l.rapport_card_id
       AND l.class_id = p_class
       AND c.tenant_id = v_tenant AND c.kind = 'doelen' AND c.status = 'draft'
       AND c.school_year_id = v_class.school_year_id AND c.semester = p_semester
       AND l.done_at IS NULL
       AND length(btrim(coalesce(l.comment, ''))) = 0
       AND NOT EXISTS (SELECT 1 FROM public.rapport_goal_marks m WHERE m.rapport_line_id = l.id)
       AND (NOT v_has_goals
            OR NOT EXISTS (SELECT 1 FROM public.class_students cs JOIN public.profiles p ON p.id = cs.student_id
                            WHERE cs.class_id = p_class AND cs.student_id = c.student_id
                              AND p.role = 'student' AND coalesce(p.is_active, true) AND NOT p.is_anonymized))
    RETURNING l.rapport_card_id
  )
  SELECT coalesce(array_agg(DISTINCT rapport_card_id), '{}') INTO v_emptied FROM gone;

  -- A draft dagelijks werk card left without any subject is removed too: it
  -- holds nothing else, and an empty rapport must not be published.
  DELETE FROM public.rapport_cards c
   WHERE c.id = ANY (v_emptied) AND c.status = 'draft' AND c.kind = 'doelen'
     AND NOT EXISTS (SELECT 1 FROM public.rapport_lines l WHERE l.rapport_card_id = c.id);

  IF NOT v_has_goals THEN
    RETURN 0;
  END IF;

  FOR v_pupil IN
    SELECT p.id FROM public.class_students cs JOIN public.profiles p ON p.id = cs.student_id
     WHERE cs.class_id = p_class AND p.role = 'student' AND p.tenant_id = v_tenant
       AND coalesce(p.is_active, true) AND NOT p.is_anonymized
  LOOP
    SELECT id INTO v_card FROM public.rapport_cards
     WHERE student_id = v_pupil.id AND school_year_id = v_class.school_year_id
       AND semester = p_semester AND kind = 'doelen';

    IF v_card IS NULL THEN
      -- The level as lib/rapport.ts prints it: every group the pupil has a
      -- class in this year, e.g. "Groep 1 / Groep 2".
      -- Numbers sort as numbers ("Groep 9" before "Groep 10"), like the app.
      SELECT string_agg(n, ' / ' ORDER BY lpad(coalesce(substring(n FROM '[0-9]+'), ''), 6, '0'), n) INTO v_level
        FROM (SELECT DISTINCT g.name::text AS n
                FROM public.class_students cs2
                JOIN public.classes c2 ON c2.id = cs2.class_id
                JOIN public.groups g   ON g.id = c2.group_id
               WHERE cs2.student_id = v_pupil.id AND c2.school_year_id = v_class.school_year_id
                 AND NOT coalesce(c2.is_archived, false)) grp;
      INSERT INTO public.rapport_cards (tenant_id, student_id, school_year_id, semester, kind, status, level_snapshot, generated_by)
      VALUES (v_tenant, v_pupil.id, v_class.school_year_id, p_semester, 'doelen', 'draft', coalesce(v_level, ''), v_me)
      ON CONFLICT ON CONSTRAINT rapport_cards_unique DO NOTHING
      RETURNING id INTO v_card;
      IF v_card IS NULL THEN   -- made by someone else a moment ago
        SELECT id INTO v_card FROM public.rapport_cards
         WHERE student_id = v_pupil.id AND school_year_id = v_class.school_year_id
           AND semester = p_semester AND kind = 'doelen';
      END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM public.rapport_cards WHERE id = v_card AND status = 'draft')
       AND NOT EXISTS (SELECT 1 FROM public.rapport_lines WHERE rapport_card_id = v_card AND class_id = p_class) THEN
      INSERT INTO public.rapport_lines (rapport_card_id, class_id, subject_snapshot, result, comment)
      VALUES (v_card, p_class, v_class.name, NULL, '');
      v_added := v_added + 1;
    END IF;
  END LOOP;

  RETURN v_added;
END $fn$;

REVOKE ALL ON FUNCTION public.rapport_doelen_ensure(uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rapport_doelen_ensure(uuid, int) TO authenticated;

COMMIT;

-- ── Verify (after COMMIT; schema only, reads no school data) ─────────────────
-- Expect: t | f | t
--   SELECT p.prosecdef, has_function_privilege('anon', p.oid, 'EXECUTE'),
--          position('v_emptied' in p.prosrc) > 0
--     FROM pg_proc p WHERE p.oid = 'public.rapport_doelen_ensure(uuid,int)'::regprocedure;
