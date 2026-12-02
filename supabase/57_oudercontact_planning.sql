-- 57: oudercontact made easier (Ayman's decision 2026-12-02: the pupil still
-- books on the parent's behalf; the school plans in bulk and sees who hasn't).
--
--  1. Capacity in the database. It was only checked on screen, and a pupil
--     cannot read other pupils' bookings, so for a pupil every slot looked free:
--     two pupils could book the same 10 minutes. A BEFORE INSERT trigger now
--     refuses a booking on a full slot (it locks the slot row, so two inserts at
--     the same moment can't both slip through).
--  2. A teacher may book (and cancel) on their OWN slots for a pupil they teach:
--     "the mother phoned, put her down for 18:20". Before, only an admin could.
--  3. A pupil may only book slots of a teacher who teaches them (before: any
--     slot of the school).
--  4. oudercontact_skips: "niet nodig" per teacher, pupil and evening, so the
--     overview can tell "nog niet ingeschreven" from "geen gesprek nodig".
--  5. get_free_oudercontact_slots(): for a pupil, the future slots of their own
--     teachers that still have room. A pupil can't compute "free" themselves.
--
-- Idempotent. RUN IN: Supabase SQL editor. Undo: 57_rollback.sql.

BEGIN;

-- ── helper: does this slot's teacher teach me? ──────────────────────────────
CREATE OR REPLACE FUNCTION public.oudercontact_slot_teaches_me(p_slot uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT EXISTS (
    SELECT 1
      FROM public.oudercontact_slots s
      JOIN public.class_teachers ct ON ct.teacher_id = s.teacher_id
      JOIN public.class_students cs ON cs.class_id = ct.class_id
     WHERE s.id = p_slot AND cs.student_id = (SELECT auth.uid())
  );
$fn$;

-- Is this person in my school? Own helper, so 57 does not depend on any
-- function that an older migration's rollback removes.
CREATE OR REPLACE FUNCTION public.oudercontact_in_my_school(p_person uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_person AND p.tenant_id = (SELECT public.get_my_tenant_id()));
$fn$;

CREATE OR REPLACE FUNCTION public.oudercontact_slot_is_mine(p_slot uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT EXISTS (SELECT 1 FROM public.oudercontact_slots s WHERE s.id = p_slot AND s.teacher_id = (SELECT auth.uid()));
$fn$;

-- ── 3. pupil books only with own teachers ───────────────────────────────────
DROP POLICY IF EXISTS student_manage_own_booking ON public.oudercontact_bookings;
CREATE POLICY student_manage_own_booking ON public.oudercontact_bookings
  FOR ALL TO authenticated
  USING (student_id = (SELECT auth.uid()))
  WITH CHECK (
    student_id = (SELECT auth.uid())
    AND booked_by = (SELECT auth.uid())
    AND public.oudercontact_slot_teaches_me(slot_id)
  );

-- ── 2. teacher books on own slots for own pupils ────────────────────────────
DROP POLICY IF EXISTS teacher_read_slot_bookings ON public.oudercontact_bookings;
DROP POLICY IF EXISTS teacher_manage_slot_bookings ON public.oudercontact_bookings;
CREATE POLICY teacher_manage_slot_bookings ON public.oudercontact_bookings
  FOR ALL TO authenticated
  USING (public.oudercontact_slot_is_mine(slot_id))
  WITH CHECK (
    public.oudercontact_slot_is_mine(slot_id)
    AND booked_by = (SELECT auth.uid())
    AND public.storage_teaches_student(student_id)
  );

-- ── 1. capacity ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.oudercontact_capacity_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE cap int; n int;
BEGIN
  SELECT capacity INTO cap FROM public.oudercontact_slots WHERE id = NEW.slot_id FOR UPDATE;
  IF cap IS NULL THEN RETURN NEW; END IF;          -- FK reports the missing slot
  SELECT count(*) INTO n FROM public.oudercontact_bookings WHERE slot_id = NEW.slot_id;
  IF n >= cap THEN
    RAISE EXCEPTION 'oudercontact: dit moment is al volzet' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS oudercontact_capacity_guard ON public.oudercontact_bookings;
CREATE TRIGGER oudercontact_capacity_guard
  BEFORE INSERT ON public.oudercontact_bookings
  FOR EACH ROW EXECUTE FUNCTION public.oudercontact_capacity_guard();

-- ── 4. "niet nodig" ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.oudercontact_skips (
  id         uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES public.tenants(id)  ON DELETE CASCADE,
  teacher_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  on_date    date NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oudercontact_skips_pkey PRIMARY KEY (id),
  CONSTRAINT oudercontact_skips_unique UNIQUE (teacher_id, student_id, on_date)
);
CREATE INDEX IF NOT EXISTS idx_oudercontact_skips_tenant ON public.oudercontact_skips(tenant_id);
ALTER TABLE public.oudercontact_skips ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS teacher_manage_own_skips ON public.oudercontact_skips;
CREATE POLICY teacher_manage_own_skips ON public.oudercontact_skips
  FOR ALL TO authenticated
  USING (teacher_id = (SELECT auth.uid()) AND tenant_id = (SELECT get_my_tenant_id()))
  WITH CHECK (
    teacher_id = (SELECT auth.uid()) AND tenant_id = (SELECT get_my_tenant_id())
    AND created_by = (SELECT auth.uid())
    AND public.storage_teaches_student(student_id)
  );
DROP POLICY IF EXISTS admin_manage_skips ON public.oudercontact_skips;
CREATE POLICY admin_manage_skips ON public.oudercontact_skips
  FOR ALL TO authenticated
  USING ((SELECT is_super_admin()) OR ((SELECT get_my_role())::text = 'admin' AND tenant_id = (SELECT get_my_tenant_id())))
  WITH CHECK (
    (SELECT is_super_admin())
    OR ((SELECT get_my_role())::text = 'admin' AND tenant_id = (SELECT get_my_tenant_id())
        AND public.oudercontact_in_my_school(student_id)
        AND public.oudercontact_in_my_school(teacher_id))
  );
-- Tenant wall (migration 46); CI requires one on every table with tenant_id.
DROP POLICY IF EXISTS tenant_wall ON public.oudercontact_skips;
CREATE POLICY tenant_wall ON public.oudercontact_skips AS RESTRICTIVE
  FOR ALL TO authenticated
  USING      (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()))
  WITH CHECK (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()));

-- ── 5. free slots for a pupil ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_free_oudercontact_slots()
RETURNS TABLE (id uuid, teacher_id uuid, teacher_name text, class_id uuid, starts_at timestamptz, ends_at timestamptz, note text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT s.id, s.teacher_id, (p.first_name || ' ' || p.last_name)::text, s.class_id, s.starts_at, s.ends_at, s.note
    FROM public.oudercontact_slots s
    JOIN public.profiles p ON p.id = s.teacher_id
   WHERE s.tenant_id = (SELECT public.get_my_tenant_id())
     AND s.starts_at > now()
     AND EXISTS (SELECT 1 FROM public.class_teachers ct JOIN public.class_students cs ON cs.class_id = ct.class_id
                  WHERE ct.teacher_id = s.teacher_id AND cs.student_id = (SELECT auth.uid()))
     AND (SELECT count(*) FROM public.oudercontact_bookings b WHERE b.slot_id = s.id) < s.capacity
   ORDER BY s.starts_at;
$fn$;

REVOKE ALL ON FUNCTION public.get_free_oudercontact_slots()           FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_free_oudercontact_slots()        TO authenticated;
REVOKE ALL ON FUNCTION public.oudercontact_slot_teaches_me(uuid)      FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.oudercontact_slot_teaches_me(uuid)   TO authenticated;
REVOKE ALL ON FUNCTION public.oudercontact_in_my_school(uuid)         FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.oudercontact_in_my_school(uuid)      TO authenticated;
REVOKE ALL ON FUNCTION public.oudercontact_slot_is_mine(uuid)         FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.oudercontact_slot_is_mine(uuid)      TO authenticated;
REVOKE ALL ON FUNCTION public.oudercontact_capacity_guard()           FROM PUBLIC, anon, authenticated;

COMMIT;
