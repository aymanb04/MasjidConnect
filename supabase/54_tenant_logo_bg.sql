-- 54: background behind a school's logo.
--
-- A white or light logo (made for a dark website header) was invisible in every
-- slot: sidebar, phone bar and rapport are all white. logo_bg says what the logo
-- sits on: 'light' (white, the old behaviour) or 'dark'.
--
-- Written by /api/tenant/logo (service role) together with logo_url and
-- logo_icon_url, which from now on point at files in our own tenant-logos bucket
-- instead of the school's website. No RLS change: admins still only read the
-- tenants row; the tenant wall (46) already covers it.
--
-- Additive, default 'light' = nothing changes until a logo is uploaded.
-- Idempotent. RUN IN: Supabase SQL editor. Undo: 54_rollback.sql.

BEGIN;

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS logo_bg text NOT NULL DEFAULT 'light';
ALTER TABLE public.tenants DROP CONSTRAINT IF EXISTS tenants_logo_bg_check;
ALTER TABLE public.tenants ADD  CONSTRAINT tenants_logo_bg_check CHECK (logo_bg IN ('light', 'dark'));

COMMIT;
