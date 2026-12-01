-- 53: rapport with marks (Uitstekend / Goed / Voldoende / Onvoldoende) instead of a score.
--
-- A school chooses per rapport what goes in the result column: the score worked
-- out from the gradebook (default, unchanged) or one of four marks picked by the
-- subject's teacher. The score is still worked out in mark mode; it is a hint for
-- staff and is not printed.
--
-- Rules, held here so every path obeys them (card page, bulk publish, scripts):
--   * A teacher closes ("afronden") their subject by setting done_at. A closed
--     line with Voldoende or Onvoldoende must have a comment (CHECK).
--   * A mark-mode card can't be published while a line has no mark, or has
--     Voldoende/Onvoldoende without a comment (trigger).
--   * A card takes the school's mode when it is made (trigger), so changing the
--     setting never changes how a published rapport prints. Drafts follow the
--     setting (set_rapport_mode).
--   * done_by is whoever set done_at (trigger), not what the browser sends.
--
-- The school's admin changes the setting through set_rapport_mode(): admins can
-- only read their tenants row, and this function writes this one column only.
--
-- Additive; every school stays on 'score' until its admin switches.
-- Idempotent. RUN IN: Supabase SQL editor (one script = one transaction).
-- Undo: 53_rollback.sql.

BEGIN;

-- ── columns ─────────────────────────────────────────────────────────────────
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS rapport_mode text NOT NULL DEFAULT 'score';
ALTER TABLE public.rapport_cards
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'score';
ALTER TABLE public.rapport_lines
  ADD COLUMN IF NOT EXISTS mark    text,
  ADD COLUMN IF NOT EXISTS done_at timestamptz,
  ADD COLUMN IF NOT EXISTS done_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.tenants       DROP CONSTRAINT IF EXISTS tenants_rapport_mode_check;
ALTER TABLE public.tenants       ADD  CONSTRAINT tenants_rapport_mode_check CHECK (rapport_mode IN ('score', 'mark'));
ALTER TABLE public.rapport_cards DROP CONSTRAINT IF EXISTS rapport_cards_mode_check;
ALTER TABLE public.rapport_cards ADD  CONSTRAINT rapport_cards_mode_check CHECK (mode IN ('score', 'mark'));
ALTER TABLE public.rapport_lines DROP CONSTRAINT IF EXISTS rapport_lines_mark_check;
ALTER TABLE public.rapport_lines ADD  CONSTRAINT rapport_lines_mark_check
  CHECK (mark IS NULL OR mark IN ('uitstekend', 'goed', 'voldoende', 'onvoldoende'));
ALTER TABLE public.rapport_lines DROP CONSTRAINT IF EXISTS rapport_lines_comment_required;
ALTER TABLE public.rapport_lines ADD  CONSTRAINT rapport_lines_comment_required
  CHECK (done_at IS NULL OR mark IS NULL OR mark NOT IN ('voldoende', 'onvoldoende')
         OR length(btrim(coalesce(comment, ''))) > 0);

-- ── a new card takes the school's mode ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rapport_card_take_mode()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.mode := coalesce((SELECT t.rapport_mode FROM public.tenants t WHERE t.id = NEW.tenant_id), 'score');
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS rapport_card_take_mode ON public.rapport_cards;
CREATE TRIGGER rapport_card_take_mode
  BEFORE INSERT ON public.rapport_cards
  FOR EACH ROW EXECUTE FUNCTION public.rapport_card_take_mode();

-- ── no publishing an unfinished mark-mode card ──────────────────────────────
CREATE OR REPLACE FUNCTION public.rapport_card_publish_guard()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE n_nomark int; n_nocomment int;
BEGIN
  IF NEW.status = 'published' AND OLD.status IS DISTINCT FROM 'published' AND NEW.mode = 'mark' THEN
    SELECT count(*) FILTER (WHERE l.mark IS NULL),
           count(*) FILTER (WHERE l.mark IN ('voldoende', 'onvoldoende')
                              AND length(btrim(coalesce(l.comment, ''))) = 0)
      INTO n_nomark, n_nocomment
      FROM public.rapport_lines l WHERE l.rapport_card_id = NEW.id;
    IF n_nomark > 0 OR n_nocomment > 0 THEN
      RAISE EXCEPTION 'rapport niet klaar: % vak(ken) zonder beoordeling, % zonder verplicht commentaar', n_nomark, n_nocomment
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS rapport_card_publish_guard ON public.rapport_cards;
CREATE TRIGGER rapport_card_publish_guard
  BEFORE UPDATE ON public.rapport_cards
  FOR EACH ROW EXECUTE FUNCTION public.rapport_card_publish_guard();

-- ── done_by is the person who closed the line ───────────────────────────────
CREATE OR REPLACE FUNCTION public.rapport_line_done_by()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.done_at IS DISTINCT FROM OLD.done_at THEN
    IF NEW.done_at IS NULL THEN
      NEW.done_by := NULL;
    ELSE
      NEW.done_at := now();
      NEW.done_by := (SELECT auth.uid());
    END IF;
  ELSE
    NEW.done_by := OLD.done_by;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS rapport_line_done_by ON public.rapport_lines;
CREATE TRIGGER rapport_line_done_by
  BEFORE INSERT OR UPDATE ON public.rapport_lines
  FOR EACH ROW EXECUTE FUNCTION public.rapport_line_done_by();

-- ── the admin's switch ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_rapport_mode(p_mode text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE t uuid := (SELECT public.get_my_tenant_id());
BEGIN
  IF t IS NULL OR (SELECT public.get_my_role())::text <> 'admin' THEN
    RAISE EXCEPTION 'alleen het bestuur van de school kan dit instellen' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('score', 'mark') THEN
    RAISE EXCEPTION 'onbekende instelling: %', p_mode USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.tenants SET rapport_mode = p_mode WHERE id = t;
  -- Drafts follow; a published rapport keeps the mode it was published with.
  UPDATE public.rapport_cards SET mode = p_mode WHERE tenant_id = t AND status = 'draft' AND mode <> p_mode;
END $$;

REVOKE ALL ON FUNCTION public.set_rapport_mode(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_rapport_mode(text) TO authenticated;
REVOKE ALL ON FUNCTION public.rapport_card_take_mode()    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rapport_card_publish_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rapport_line_done_by()      FROM PUBLIC, anon, authenticated;

COMMIT;
