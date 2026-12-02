-- Undo 57. Roll back the app first (the new Oudercontact page uses the skips
-- table and get_free_oudercontact_slots). "Niet nodig" marks are lost.
-- No BEGIN/COMMIT: the bench runs this inside its own transaction.

DROP FUNCTION IF EXISTS public.get_free_oudercontact_slots();
DROP TABLE IF EXISTS public.oudercontact_skips;
DROP TRIGGER IF EXISTS oudercontact_capacity_guard ON public.oudercontact_bookings;
DROP FUNCTION IF EXISTS public.oudercontact_capacity_guard();

DROP POLICY IF EXISTS teacher_manage_slot_bookings ON public.oudercontact_bookings;
DROP POLICY IF EXISTS teacher_read_slot_bookings ON public.oudercontact_bookings;
CREATE POLICY teacher_read_slot_bookings ON public.oudercontact_bookings
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM oudercontact_slots s
      WHERE s.id = oudercontact_bookings.slot_id
        AND s.teacher_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS student_manage_own_booking ON public.oudercontact_bookings;
CREATE POLICY student_manage_own_booking ON public.oudercontact_bookings
  FOR ALL TO authenticated
  USING (student_id = (SELECT auth.uid()))
  WITH CHECK (
    student_id = (SELECT auth.uid())
    AND booked_by = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM oudercontact_slots s
      WHERE s.id = oudercontact_bookings.slot_id
        AND s.tenant_id = (SELECT get_my_tenant_id())
    )
  );

DROP FUNCTION IF EXISTS public.oudercontact_slot_teaches_me(uuid);
DROP FUNCTION IF EXISTS public.oudercontact_slot_is_mine(uuid);
DROP FUNCTION IF EXISTS public.oudercontact_in_my_school(uuid);
