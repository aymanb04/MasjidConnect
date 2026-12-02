-- Undo 55: recreate the (empty) student_reports table with its policies, its
-- tenant wall, and the storage rules of the student-reports bucket, exactly as
-- they were (table + policies from schema.sql, storage rules from 33/26/12).
-- Roll back the app first only if you want the old export/erasure code back;
-- the current app does not read this table.
-- No BEGIN/COMMIT: the bench runs this inside its own transaction.

CREATE TABLE IF NOT EXISTS public.student_reports (
  id             uuid    NOT NULL DEFAULT uuid_generate_v4(),
  tenant_id      uuid    NOT NULL,
  student_id     uuid    NOT NULL,
  class_id       uuid    NOT NULL,
  school_year_id uuid    NOT NULL,
  uploaded_by    uuid    NOT NULL,
  semester       int     NOT NULL CHECK (semester IN (1, 2)),
  file_name      text    NOT NULL,
  file_url       text    NOT NULL,  -- storage path (not public URL)
  file_size      bigint,
  file_type      text,
  created_at     timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT student_reports_pkey PRIMARY KEY (id),
  CONSTRAINT student_reports_unique_slot UNIQUE (student_id, class_id, school_year_id, semester),
  CONSTRAINT student_reports_tenant_fkey   FOREIGN KEY (tenant_id)      REFERENCES public.tenants(id)      ON DELETE CASCADE,
  CONSTRAINT student_reports_student_fkey  FOREIGN KEY (student_id)     REFERENCES public.profiles(id)     ON DELETE CASCADE,
  CONSTRAINT student_reports_class_fkey    FOREIGN KEY (class_id)       REFERENCES public.classes(id)      ON DELETE CASCADE,
  CONSTRAINT student_reports_year_fkey     FOREIGN KEY (school_year_id) REFERENCES public.school_years(id) ON DELETE CASCADE,
  CONSTRAINT student_reports_uploader_fkey FOREIGN KEY (uploaded_by)    REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_student_reports_student ON public.student_reports(student_id);
CREATE INDEX IF NOT EXISTS idx_student_reports_class   ON public.student_reports(class_id);
ALTER TABLE public.student_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "student_view_own_reports"     ON public.student_reports;
DROP POLICY IF EXISTS "teacher_manage_class_reports" ON public.student_reports;
DROP POLICY IF EXISTS "admin_manage_reports"         ON public.student_reports;
DROP POLICY IF EXISTS "super_admin_all_reports"      ON public.student_reports;
CREATE POLICY "student_view_own_reports" ON public.student_reports
  FOR SELECT TO authenticated
  USING (student_id = (SELECT auth.uid()));

CREATE POLICY "teacher_manage_class_reports" ON public.student_reports
  FOR ALL TO authenticated
  USING (
    (SELECT get_my_role()) = 'teacher'
    AND tenant_id = (SELECT get_my_tenant_id())
    AND EXISTS (
      SELECT 1 FROM class_teachers
      WHERE class_teachers.class_id = student_reports.class_id
        AND class_teachers.teacher_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    (SELECT get_my_role()) = 'teacher'
    AND tenant_id = (SELECT get_my_tenant_id())
    AND uploaded_by = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM class_teachers
      WHERE class_teachers.class_id = student_reports.class_id
        AND class_teachers.teacher_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "admin_manage_reports" ON public.student_reports
  FOR ALL TO authenticated
  USING (
    (SELECT get_my_role()) IN ('admin', 'super_admin')
    AND tenant_id = (SELECT get_my_tenant_id())
  )
  WITH CHECK (
    (SELECT get_my_role()) IN ('admin', 'super_admin')
    AND tenant_id = (SELECT get_my_tenant_id())
  );

CREATE POLICY "super_admin_all_reports" ON public.student_reports
  FOR ALL TO authenticated
  USING ((SELECT is_super_admin()));

-- Tenant wall (migration 46)
DROP POLICY IF EXISTS tenant_wall ON public.student_reports;
CREATE POLICY tenant_wall ON public.student_reports AS RESTRICTIVE
  FOR ALL TO authenticated
  USING      (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()))
  WITH CHECK (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()));

-- Storage rules of the bucket
DROP POLICY IF EXISTS reports_staff_select       ON storage.objects;
DROP POLICY IF EXISTS reports_staff_insert       ON storage.objects;
DROP POLICY IF EXISTS reports_staff_update       ON storage.objects;
DROP POLICY IF EXISTS reports_staff_delete       ON storage.objects;
DROP POLICY IF EXISTS reports_student_select_own ON storage.objects;
CREATE POLICY reports_staff_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'student-reports'
    AND (
      (SELECT is_super_admin())
      OR (
        (storage.foldername(storage.objects.name))[1] = ((SELECT get_my_tenant_id()))::text
        AND (
          (SELECT get_my_role())::text = 'admin'
          OR (
            (SELECT get_my_role())::text = 'teacher'
            AND (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND public.storage_teaches_student(((storage.foldername(storage.objects.name))[2])::uuid)
          )
        )
      )
    )
  );
CREATE POLICY reports_staff_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'student-reports'
    AND (
      (SELECT is_super_admin())
      OR (
        (storage.foldername(storage.objects.name))[1] = (SELECT get_my_tenant_id())::text
        AND (
          (SELECT get_my_role())::text = 'admin'
          OR (
            (SELECT get_my_role())::text = 'teacher'
            AND (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND EXISTS (
              SELECT 1 FROM public.class_students cs
              JOIN public.class_teachers ct ON ct.class_id = cs.class_id
              WHERE cs.student_id = ((storage.foldername(storage.objects.name))[2])::uuid
                AND ct.teacher_id = (SELECT auth.uid())
            )
          )
        )
      )
    )
  );
CREATE POLICY reports_staff_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'student-reports'
    AND (
      (SELECT is_super_admin())
      OR (
        (storage.foldername(storage.objects.name))[1] = (SELECT get_my_tenant_id())::text
        AND (
          (SELECT get_my_role())::text = 'admin'
          OR (
            (SELECT get_my_role())::text = 'teacher'
            AND (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND EXISTS (
              SELECT 1 FROM public.class_students cs
              JOIN public.class_teachers ct ON ct.class_id = cs.class_id
              WHERE cs.student_id = ((storage.foldername(storage.objects.name))[2])::uuid
                AND ct.teacher_id = (SELECT auth.uid())
            )
          )
        )
      )
    )
  )
  WITH CHECK (
    bucket_id = 'student-reports'
    AND (
      (SELECT is_super_admin())
      OR (
        (storage.foldername(storage.objects.name))[1] = (SELECT get_my_tenant_id())::text
        AND (
          (SELECT get_my_role())::text = 'admin'
          OR (
            (SELECT get_my_role())::text = 'teacher'
            AND (storage.foldername(storage.objects.name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND EXISTS (
              SELECT 1 FROM public.class_students cs
              JOIN public.class_teachers ct ON ct.class_id = cs.class_id
              WHERE cs.student_id = ((storage.foldername(storage.objects.name))[2])::uuid
                AND ct.teacher_id = (SELECT auth.uid())
            )
          )
        )
      )
    )
  );
CREATE POLICY reports_staff_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'student-reports'
    AND (
      (SELECT is_super_admin())
      OR (
        (storage.foldername(storage.objects.name))[1] = (SELECT get_my_tenant_id())::text
        AND (SELECT get_my_role())::text = 'admin'
      )
    )
  );
CREATE POLICY reports_student_select_own ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'student-reports'
    AND (storage.foldername(name))[1] = (SELECT get_my_tenant_id())::text
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
  );
