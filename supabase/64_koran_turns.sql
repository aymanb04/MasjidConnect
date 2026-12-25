-- 64: Koran-beurten, what a pupil recited to the teacher and how it went.
--
-- One row per turn: the day, soera, verses, new or repetition, and one of three
-- results. No free text on purpose. It does not count for any mark.
--
-- Off by default: an admin switches it on per class (classes.koran_turns), and
-- the database refuses turns for a class where it is off. Read: the pupil's own
-- turns, the teachers of the class, admin and leerlingenbegeleiding. Write: the
-- teachers of the class and admin. A turn is not edited but deleted and entered
-- again, so there is no UPDATE policy.
--
-- RUN THIS BEFORE THE APP VERSION THAT USES IT IS LIVE: without the column and
-- the table, editing a class, the jaarovergang, exports and erasure fail.
--
-- Needs 46 and 48. Additive, idempotent. RUN IN: Supabase SQL editor.
-- Undo: 64_rollback.sql.

BEGIN;

ALTER TABLE public.classes ADD COLUMN IF NOT EXISTS koran_turns boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.koran_turns (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES public.tenants(id)  ON DELETE CASCADE,
  class_id    uuid NOT NULL REFERENCES public.classes(id)  ON DELETE CASCADE,
  student_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  heard_on    date NOT NULL,
  surah       smallint NOT NULL CHECK (surah BETWEEN 1 AND 114),
  ayah_from   smallint NOT NULL CHECK (ayah_from >= 1),
  ayah_to     smallint NOT NULL CHECK (ayah_to <= 286),
  kind        text NOT NULL CHECK (kind IN ('nieuw', 'herhaling')),
  result      text NOT NULL CHECK (result IN ('vlot', 'oefenen', 'opnieuw')),
  recorded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT koran_turns_verses_check CHECK (ayah_to >= ayah_from)
);
CREATE INDEX IF NOT EXISTS idx_koran_turns_class   ON public.koran_turns (class_id, heard_on);
CREATE INDEX IF NOT EXISTS idx_koran_turns_student ON public.koran_turns (student_id, heard_on);
CREATE INDEX IF NOT EXISTS idx_koran_turns_tenant  ON public.koran_turns (tenant_id);

ALTER TABLE public.koran_turns ENABLE ROW LEVEL SECURITY;

-- Is this a class of the caller's school with the feature on, and is the pupil in it?
CREATE OR REPLACE FUNCTION public.koran_turn_allowed(p_class uuid, p_student uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM classes c
      JOIN class_students cs ON cs.class_id = c.id AND cs.student_id = p_student
     WHERE c.id = p_class AND c.koran_turns AND NOT COALESCE(c.is_archived, false)
       AND c.tenant_id = (SELECT get_my_tenant_id())
  );
$fn$;
REVOKE ALL ON FUNCTION public.koran_turn_allowed(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.koran_turn_allowed(uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS koran_turns_select ON public.koran_turns;
CREATE POLICY koran_turns_select ON public.koran_turns
  FOR SELECT TO authenticated
  USING (
    (SELECT is_super_admin())
    OR student_id = (SELECT auth.uid())
    OR (tenant_id = (SELECT get_my_tenant_id())
        AND ((SELECT get_my_role())::text IN ('admin', 'leerlingenbegeleiding')
             OR am_i_teacher_of_class(class_id)))
  );

DROP POLICY IF EXISTS koran_turns_insert ON public.koran_turns;
CREATE POLICY koran_turns_insert ON public.koran_turns
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = (SELECT get_my_tenant_id())
    AND recorded_by = (SELECT auth.uid())
    AND heard_on <= (now() AT TIME ZONE 'Europe/Brussels')::date
    AND ((SELECT get_my_role())::text = 'admin' OR am_i_teacher_of_class(class_id))
    AND koran_turn_allowed(class_id, student_id)
  );

DROP POLICY IF EXISTS koran_turns_delete ON public.koran_turns;
CREATE POLICY koran_turns_delete ON public.koran_turns
  FOR DELETE TO authenticated
  USING (
    tenant_id = (SELECT get_my_tenant_id())
    AND ((SELECT get_my_role())::text = 'admin' OR am_i_teacher_of_class(class_id))
  );

DROP POLICY IF EXISTS tenant_wall ON public.koran_turns;
CREATE POLICY tenant_wall ON public.koran_turns AS RESTRICTIVE
  FOR ALL TO authenticated
  USING      (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()))
  WITH CHECK (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()));

GRANT SELECT, INSERT, DELETE ON public.koran_turns TO authenticated;

COMMIT;
