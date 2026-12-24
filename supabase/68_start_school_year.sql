-- 68: the jaarovergang in one step.
--
-- The screen copied classes one by one from the browser: up to five requests per
-- class. A phone that locked halfway left a half new school year behind. This
-- function does all of it or nothing, and also takes along what stayed behind
-- until now: the lesson hours and the puntenverdeling.
--
-- Copied per class of the active year: the class, its group, teachers, lesson
-- hours, puntenverdeling, and the pupils that were chosen. Not copied: homework,
-- scores, attendance, lesdoelen. Nothing in the old year changes, and the new
-- year is not made active here.
--
-- SECURITY INVOKER: every existing policy still applies to the admin who runs it.
--
-- Additive, idempotent. RUN IN: Supabase SQL editor. Undo: 68_rollback.sql.

BEGIN;

CREATE OR REPLACE FUNCTION public.start_school_year(p_target uuid, p_pupils jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $fn$
DECLARE
  my_tenant uuid := public.get_my_tenant_id();
  tgt public.school_years; src public.school_years; c record;
  new_group uuid; new_class uuid; n integer := 0;
BEGIN
  IF public.get_my_role()::text IS DISTINCT FROM 'admin' OR my_tenant IS NULL THEN
    RAISE EXCEPTION 'jaarovergang: enkel het bestuur kan dit' USING ERRCODE = '42501';
  END IF;

  -- Locked, so two admins at the same moment cannot both get past the checks.
  SELECT * INTO tgt FROM public.school_years WHERE id = p_target AND tenant_id = my_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'jaarovergang: dit schooljaar bestaat niet' USING ERRCODE = 'P0002'; END IF;
  BEGIN
    SELECT * INTO STRICT src FROM public.school_years WHERE tenant_id = my_tenant AND is_active;
  EXCEPTION WHEN no_data_found OR too_many_rows THEN
    RAISE EXCEPTION 'jaarovergang: er moet precies één schooljaar actief zijn' USING ERRCODE = 'P0001';
  END;
  IF tgt.start_date <= src.start_date THEN
    RAISE EXCEPTION 'jaarovergang: klassen overzetten kan alleen naar een later schooljaar' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.classes WHERE school_year_id = tgt.id AND is_archived IS NOT TRUE) THEN
    RAISE EXCEPTION 'jaarovergang: in % staan al klassen', tgt.name USING ERRCODE = 'P0001';
  END IF;

  FOR c IN
    SELECT k.*, g.name AS group_name
      FROM public.classes k LEFT JOIN public.groups g ON g.id = k.group_id
     WHERE k.school_year_id = src.id AND k.tenant_id = my_tenant AND k.is_archived IS NOT TRUE
     ORDER BY g.created_at, k.created_at, k.id
  LOOP
    new_group := NULL;
    IF c.group_name IS NOT NULL THEN
      SELECT id INTO new_group FROM public.groups
       WHERE tenant_id = my_tenant AND school_year_id = tgt.id AND name = c.group_name;
      IF new_group IS NULL THEN
        -- clock_timestamp: screens list groups in the order they were made.
        INSERT INTO public.groups (tenant_id, school_year_id, name, created_at)
        VALUES (my_tenant, tgt.id, c.group_name, clock_timestamp()) RETURNING id INTO new_group;
      END IF;
    END IF;

    INSERT INTO public.classes (tenant_id, school_year_id, group_id, name, description, color, icon, is_archived, created_at)
    VALUES (my_tenant, tgt.id, new_group, c.name, c.description, c.color, c.icon, false, clock_timestamp())
    RETURNING id INTO new_class;

    INSERT INTO public.class_teachers (class_id, teacher_id)
    SELECT new_class, t.teacher_id FROM public.class_teachers t
      JOIN public.profiles p ON p.id = t.teacher_id AND p.is_active
     WHERE t.class_id = c.id;

    -- Only pupils who are in the old class and still at the school.
    INSERT INTO public.class_students (class_id, student_id)
    SELECT new_class, s.student_id FROM public.class_students s
      JOIN public.profiles p ON p.id = s.student_id AND p.is_active
     WHERE s.class_id = c.id
       AND coalesce(p_pupils -> c.id::text, '[]'::jsonb) ? s.student_id::text;

    INSERT INTO public.class_sessions (class_id, tenant_id, day_of_week, start_time, end_time, location)
    SELECT new_class, my_tenant, day_of_week, start_time, end_time, location
      FROM public.class_sessions WHERE class_id = c.id;

    INSERT INTO public.grade_categories (tenant_id, class_id, name, source, weight, sort_order)
    SELECT my_tenant, new_class, name, source, weight, sort_order
      FROM public.grade_categories WHERE class_id = c.id;

    n := n + 1;
  END LOOP;
  RETURN n;
END;
$fn$;

REVOKE ALL ON FUNCTION public.start_school_year(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_school_year(uuid, jsonb) TO authenticated;

COMMIT;
