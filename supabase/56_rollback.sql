-- Undo 56: the structure of chart and lonen comes back, EMPTY. The data only
-- returns from the CSV export made before 56 ran.
-- Roll back the app first (the current Betalingen page knows only lidgeld).
-- No BEGIN/COMMIT: the bench runs this inside its own transaction.

ALTER TABLE public.fee_config ADD COLUMN IF NOT EXISTS chart_amount numeric NOT NULL DEFAULT 0 CHECK (chart_amount >= 0);
ALTER TABLE public.fee_config ADD COLUMN IF NOT EXISTS chart_due date;

ALTER TABLE public.fee_payments DROP CONSTRAINT IF EXISTS fee_payments_target_check;
ALTER TABLE public.fee_payments DROP CONSTRAINT IF EXISTS fee_payments_fee_type_check;
ALTER TABLE public.fee_payments ADD CONSTRAINT fee_payments_fee_type_check CHECK (fee_type IN ('membership', 'chart'));
ALTER TABLE public.fee_payments ADD CONSTRAINT fee_payments_target_check CHECK (
  (fee_type = 'membership' AND student_id IS NOT NULL AND family_id IS NULL)
  OR (fee_type = 'chart' AND family_id IS NOT NULL AND student_id IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fee_payments_chart
  ON public.fee_payments (school_year_id, family_id) WHERE fee_type = 'chart';

CREATE TABLE IF NOT EXISTS public.staff_pay (
  staff_id    uuid NOT NULL,
  tenant_id   uuid NOT NULL,
  hourly_rate numeric NOT NULL CHECK (hourly_rate >= 0),
  updated_at  timestamp with time zone DEFAULT now(),
  CONSTRAINT staff_pay_pkey PRIMARY KEY (staff_id),
  CONSTRAINT staff_pay_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.profiles(id) ON DELETE CASCADE,
  CONSTRAINT staff_pay_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.payroll_entries (
  id            uuid NOT NULL DEFAULT uuid_generate_v4(),
  tenant_id     uuid NOT NULL,
  staff_id      uuid NOT NULL,
  period_month  text NOT NULL CHECK (period_month ~ '^[0-9]{4}-[0-9]{2}$'),  -- YYYY-MM
  hours         numeric NOT NULL CHECK (hours >= 0),
  rate_snapshot numeric NOT NULL CHECK (rate_snapshot >= 0),
  amount        numeric NOT NULL CHECK (amount >= 0),  -- hours × rate_snapshot
  created_at    timestamp with time zone DEFAULT now(),
  CONSTRAINT payroll_entries_pkey PRIMARY KEY (id),
  CONSTRAINT payroll_entries_staff_month_key UNIQUE (staff_id, period_month),
  CONSTRAINT payroll_entries_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
  CONSTRAINT payroll_entries_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.profiles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_payroll_entries_tenant_month
  ON public.payroll_entries (tenant_id, period_month);

ALTER TABLE public.staff_pay       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_manage_staff_pay ON public.staff_pay;
CREATE POLICY admin_manage_staff_pay ON public.staff_pay
  FOR ALL TO authenticated
  USING (
    (SELECT is_super_admin())
    OR ((SELECT get_my_role())::text = 'admin' AND tenant_id = (SELECT get_my_tenant_id()))
  )
  WITH CHECK (
    (SELECT is_super_admin())
    OR (
      (SELECT get_my_role())::text = 'admin'
      AND tenant_id = (SELECT get_my_tenant_id())
      AND EXISTS (
        SELECT 1 FROM profiles p
        WHERE p.id = staff_pay.staff_id
          AND p.tenant_id = (SELECT get_my_tenant_id())
      )
    )
  );

DROP POLICY IF EXISTS admin_manage_payroll_entries ON public.payroll_entries;
CREATE POLICY admin_manage_payroll_entries ON public.payroll_entries
  FOR ALL TO authenticated
  USING (
    (SELECT is_super_admin())
    OR ((SELECT get_my_role())::text = 'admin' AND tenant_id = (SELECT get_my_tenant_id()))
  )
  WITH CHECK (
    (SELECT is_super_admin())
    OR (
      (SELECT get_my_role())::text = 'admin'
      AND tenant_id = (SELECT get_my_tenant_id())
      AND EXISTS (
        SELECT 1 FROM profiles p
        WHERE p.id = payroll_entries.staff_id
          AND p.tenant_id = (SELECT get_my_tenant_id())
      )
    )
  );

-- Tenant wall (migration 46)
DROP POLICY IF EXISTS tenant_wall ON public.staff_pay;
CREATE POLICY tenant_wall ON public.staff_pay AS RESTRICTIVE
  FOR ALL TO authenticated
  USING      (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()))
  WITH CHECK (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()));
DROP POLICY IF EXISTS tenant_wall ON public.payroll_entries;
CREATE POLICY tenant_wall ON public.payroll_entries AS RESTRICTIVE
  FOR ALL TO authenticated
  USING      (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()))
  WITH CHECK (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()));
