-- ============================================================
-- Migration 61 — "Ik heb mijn rapport bekeken"
-- ============================================================
-- Written 2026-12-20. De Kroon asked for a pop-up that asks a pupil to look at
-- their published rapport, and an overview for the bestuur of who has not, so
-- they can get in touch with the family.
--
-- WHAT THIS RECORDS, AND WHAT IT DOES NOT
-- One row = this pupil, signed in on their own account, clicked "Ik heb mijn
-- rapport bekeken" for this rapport, as published at that moment. It is NOT a
-- parent's signature: parents have no accounts (same reasoning as migration
-- 30's schooldocumenten). Nothing is recorded by merely opening the rapport --
-- no read tracking, no view counts, no times of day: only the pupil's click.
--
-- card_published_at: the confirmation belongs to ONE publication. A rapport
-- that is taken back and published again (a correction) asks again; the app
-- compares it with rapport_cards.published_at.
--
-- Who reads it: the pupil their own; admin and leerlingenbegeleiding of the
-- school (the overview). Not teachers: they do not need it.
-- No update or delete policy: a confirmation is a dated fact. Erasure removes
-- it via the service role (lib/personal-data-map.ts OWNED_TABLES).
--
-- Idempotent. RUN IN: Supabase SQL editor, as one transaction.
-- Undo: 61_rollback.sql (drops the table and its function; nothing else uses them).

BEGIN;

CREATE TABLE IF NOT EXISTS public.rapport_card_seen (
  id                uuid NOT NULL DEFAULT gen_random_uuid(),
  -- Denormalised on purpose: RLS that joins another RLS table fails silently.
  tenant_id         uuid NOT NULL,
  rapport_card_id   uuid NOT NULL,
  student_id        uuid NOT NULL,
  card_published_at timestamptz NOT NULL,
  seen_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rapport_card_seen_pkey PRIMARY KEY (id),
  CONSTRAINT rapport_card_seen_unique UNIQUE (rapport_card_id, card_published_at),
  CONSTRAINT rapport_card_seen_card_fkey FOREIGN KEY (rapport_card_id)
    REFERENCES public.rapport_cards(id) ON DELETE CASCADE,
  CONSTRAINT rapport_card_seen_student_fkey FOREIGN KEY (student_id)
    REFERENCES public.profiles(id) ON DELETE CASCADE,
  CONSTRAINT rapport_card_seen_tenant_fkey FOREIGN KEY (tenant_id)
    REFERENCES public.tenants(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_rapport_card_seen_card    ON public.rapport_card_seen(rapport_card_id);
CREATE INDEX IF NOT EXISTS idx_rapport_card_seen_student ON public.rapport_card_seen(student_id);
CREATE INDEX IF NOT EXISTS idx_rapport_card_seen_tenant  ON public.rapport_card_seen(tenant_id);

ALTER TABLE public.rapport_card_seen ENABLE ROW LEVEL SECURITY;

-- The caller's own card, published, with exactly this publication time and
-- this school. SECURITY DEFINER so the check does not depend on rapport_cards'
-- RLS (nested RLS joins fail silently, see PROJECT.md).
CREATE OR REPLACE FUNCTION public.rapport_card_seen_allowed(p_card uuid, p_published timestamptz, p_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM public.rapport_cards c
     WHERE c.id = p_card
       AND c.student_id = (SELECT auth.uid())
       AND c.tenant_id = p_tenant
       AND c.status = 'published'
       AND c.published_at = p_published
  );
$fn$;
REVOKE ALL ON FUNCTION public.rapport_card_seen_allowed(uuid, timestamptz, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.rapport_card_seen_allowed(uuid, timestamptz, uuid) TO authenticated;

DROP POLICY IF EXISTS rapport_card_seen_insert ON public.rapport_card_seen;
CREATE POLICY rapport_card_seen_insert ON public.rapport_card_seen
  FOR INSERT TO authenticated
  WITH CHECK (
    student_id = (SELECT auth.uid())
    AND tenant_id = (SELECT get_my_tenant_id())
    AND public.rapport_card_seen_allowed(rapport_card_id, card_published_at, tenant_id)
  );

DROP POLICY IF EXISTS rapport_card_seen_select ON public.rapport_card_seen;
CREATE POLICY rapport_card_seen_select ON public.rapport_card_seen
  FOR SELECT TO authenticated
  USING (
    (SELECT is_super_admin())
    OR student_id = (SELECT auth.uid())
    OR (tenant_id = (SELECT get_my_tenant_id())
        AND (SELECT get_my_role())::text IN ('admin', 'leerlingenbegeleiding'))
  );

DROP POLICY IF EXISTS tenant_wall ON public.rapport_card_seen;
CREATE POLICY tenant_wall ON public.rapport_card_seen AS RESTRICTIVE
  FOR ALL TO authenticated
  USING      (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()))
  WITH CHECK (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()));

GRANT SELECT, INSERT ON public.rapport_card_seen TO authenticated;

COMMIT;
