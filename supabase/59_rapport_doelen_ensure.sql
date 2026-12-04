-- 59: Every pupil of a class appears on its lesdoelen screen. 2026-12-04.
--
-- With 58 a teacher could only mark the pupils for whom the admin had first
-- made a dagelijks werk rapport: a step teachers never see, so a class looked
-- like it had one pupil. Now the lesdoelen screen calls
-- rapport_doelen_ensure(class, semester), which makes what is missing:
--
--   - a draft dagelijks werk card for each pupil of the class who has none yet
--     (this school year, this semester);
--   - on a DRAFT card, a line for this class if it is not on it yet (goals
--     added later, a pupil who joined the class later).
--
-- Only when the class has lesdoelen for that semester. Never touches a
-- published card, a score rapport, or a pupil outside the class. Only the
-- school's admin or a teacher of the class may call it. Returns how many lines
-- it added (0 when nothing was missing; calling it again is harmless).
--
-- Additive: one function, no table changes. Idempotent.
-- RUN IN: Supabase SQL editor, as one transaction. Undo: 59_rollback.sql.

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

  IF NOT EXISTS (SELECT 1 FROM public.rapport_goals WHERE class_id = p_class AND semester = p_semester) THEN
    RETURN 0;
  END IF;

  -- Two teachers opening the screen at once must not add a line twice.
  PERFORM pg_advisory_xact_lock(hashtextextended('rapport_doelen_ensure:' || p_class || ':' || p_semester, 0));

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
-- Expect: t | f
--   SELECT p.prosecdef, has_function_privilege('anon', p.oid, 'EXECUTE')
--     FROM pg_proc p WHERE p.oid = 'public.rapport_doelen_ensure(uuid,int)'::regprocedure;
