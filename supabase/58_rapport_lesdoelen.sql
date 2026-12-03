-- 58: Rapport dagelijks werk (lesdoelen). Asked by De Kroon 2026-12-03.
--
-- A second kind of rapport next to the score rapport. A class can have a list
-- of lesdoelen per semester (the same for every pupil of that class). On a
-- "dagelijks werk" rapport the teacher gives each goal one of the four marks,
-- writes a comment with every Onvoldoende, and one general comment per subject.
-- The score rapport (January / June) is unchanged.
--
--  1. rapport_cards.kind: 'cijfer' (every existing card) or 'doelen'. One card
--     per pupil, year, semester AND kind. A card never changes kind.
--  2. rapport_goals: the goals of one class in one semester. Staff read them;
--     the school's admin or a teacher of that class writes them.
--  3. rapport_goal_marks: one mark per goal on one rapport line. Same rights as
--     the line: admin any time, the class's teacher while the card is a draft;
--     a pupil reads only their own, published. The goal's text is copied onto
--     the mark, so a printed rapport never changes when a goal is edited later.
--  4. Rules in the database: a dagelijks werk card can't be published (and a
--     subject can't be closed) while a goal has no mark, an Onvoldoende has no
--     comment, or the subject has no general comment.
--  5. Migration 53's marks setting and publish rule never apply to a
--     dagelijks werk card (its mode stays 'score').
--
-- Idempotent. RUN IN: Supabase SQL editor, as one transaction.
-- Undo: 58_rollback.sql (deletes every dagelijks werk rapport and all goals).

BEGIN;

-- ── 1. kind ─────────────────────────────────────────────────────────────────
ALTER TABLE public.rapport_cards ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'cijfer';
ALTER TABLE public.rapport_cards DROP CONSTRAINT IF EXISTS rapport_cards_kind_check;
ALTER TABLE public.rapport_cards ADD  CONSTRAINT rapport_cards_kind_check CHECK (kind IN ('cijfer', 'doelen'));
ALTER TABLE public.rapport_cards DROP CONSTRAINT IF EXISTS rapport_cards_unique;
ALTER TABLE public.rapport_cards ADD  CONSTRAINT rapport_cards_unique UNIQUE (student_id, school_year_id, semester, kind);

-- ── 2. rapport_goals ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.rapport_goals (
  id          uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  class_id    uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  semester    int  NOT NULL CHECK (semester IN (1, 2)),
  position    int  NOT NULL DEFAULT 0,
  text        text NOT NULL CHECK (length(btrim(text)) BETWEEN 1 AND 300),
  created_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rapport_goals_class  ON public.rapport_goals(class_id, semester);
CREATE INDEX IF NOT EXISTS idx_rapport_goals_tenant ON public.rapport_goals(tenant_id);
ALTER TABLE public.rapport_goals ENABLE ROW LEVEL SECURITY;

-- ── 3. rapport_goal_marks ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.rapport_goal_marks (
  id               uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id        uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rapport_line_id  uuid NOT NULL REFERENCES public.rapport_lines(id) ON DELETE CASCADE,
  -- SET NULL: a goal deleted after publishing stays on the published rapport.
  goal_id          uuid REFERENCES public.rapport_goals(id) ON DELETE SET NULL,
  goal_text        text NOT NULL,
  goal_position    int  NOT NULL DEFAULT 0,
  mark             text CHECK (mark IS NULL OR mark IN ('uitstekend', 'goed', 'voldoende', 'onvoldoende')),
  comment          text,
  updated_by       uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rapport_goal_marks_unique UNIQUE (rapport_line_id, goal_id)
);
CREATE INDEX IF NOT EXISTS idx_rapport_goal_marks_line   ON public.rapport_goal_marks(rapport_line_id);
CREATE INDEX IF NOT EXISTS idx_rapport_goal_marks_goal   ON public.rapport_goal_marks(goal_id);
CREATE INDEX IF NOT EXISTS idx_rapport_goal_marks_tenant ON public.rapport_goal_marks(tenant_id);
ALTER TABLE public.rapport_goal_marks ENABLE ROW LEVEL SECURITY;

-- ── helpers (SECURITY DEFINER: no planning bomb, see migrations 33/36) ──────
-- The school of a class. Own helper: 46_rollback drops tenant_of_class().
CREATE OR REPLACE FUNCTION public.rapport_class_tenant(p_class uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT tenant_id FROM public.classes WHERE id = p_class;
$fn$;

-- Mirrors rapport_lines_select.
CREATE OR REPLACE FUNCTION public.rapport_line_can_read(p_line uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM public.rapport_lines l JOIN public.rapport_cards c ON c.id = l.rapport_card_id
     WHERE l.id = p_line AND (
       (SELECT public.is_super_admin())
       OR (c.tenant_id = (SELECT public.get_my_tenant_id()) AND (
            (SELECT public.get_my_role())::text IN ('admin', 'teacher', 'leerlingenbegeleiding')
            OR (c.student_id = (SELECT auth.uid()) AND c.status = 'published')))));
$fn$;

-- Mirrors rapport_lines_update, and only on a dagelijks werk card.
CREATE OR REPLACE FUNCTION public.rapport_line_can_write_goals(p_line uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM public.rapport_lines l JOIN public.rapport_cards c ON c.id = l.rapport_card_id
     WHERE l.id = p_line AND c.kind = 'doelen'
       AND c.tenant_id = (SELECT public.get_my_tenant_id())
       AND ((SELECT public.get_my_role())::text = 'admin'
            OR (public.am_i_teacher_of_class(l.class_id) AND c.status = 'draft')));
$fn$;

-- Goals of this line's class without a mark, plus Onvoldoende without a comment.
-- (The subject's general comment is checked by the callers: the done guard
-- must look at the NEW comment.)
CREATE OR REPLACE FUNCTION public.rapport_goal_problems(p_line uuid)
RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT ((
    SELECT count(*) FROM public.rapport_goals g
     WHERE g.class_id = l.class_id AND g.semester = c.semester
       AND NOT EXISTS (SELECT 1 FROM public.rapport_goal_marks m
                        WHERE m.rapport_line_id = l.id AND m.goal_id = g.id AND m.mark IS NOT NULL))
  + (SELECT count(*) FROM public.rapport_goal_marks m
      WHERE m.rapport_line_id = l.id AND m.goal_id IS NOT NULL AND m.mark = 'onvoldoende'
        AND length(btrim(coalesce(m.comment, ''))) = 0)
  )::int
  FROM public.rapport_lines l JOIN public.rapport_cards c ON c.id = l.rapport_card_id
  WHERE l.id = p_line;
$fn$;

-- ── RLS: rapport_goals ──────────────────────────────────────────────────────
DROP POLICY IF EXISTS rapport_goals_select ON public.rapport_goals;
CREATE POLICY rapport_goals_select ON public.rapport_goals
  FOR SELECT TO authenticated
  USING ((SELECT is_super_admin())
         OR (tenant_id = (SELECT get_my_tenant_id())
             AND (SELECT get_my_role())::text IN ('admin', 'teacher', 'leerlingenbegeleiding')));

DROP POLICY IF EXISTS rapport_goals_insert ON public.rapport_goals;
CREATE POLICY rapport_goals_insert ON public.rapport_goals
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id = (SELECT get_my_tenant_id()) AND public.rapport_class_tenant(class_id) = tenant_id
              AND ((SELECT get_my_role())::text = 'admin' OR public.am_i_teacher_of_class(class_id)));

DROP POLICY IF EXISTS rapport_goals_update ON public.rapport_goals;
CREATE POLICY rapport_goals_update ON public.rapport_goals
  FOR UPDATE TO authenticated
  USING      (tenant_id = (SELECT get_my_tenant_id())
              AND ((SELECT get_my_role())::text = 'admin' OR public.am_i_teacher_of_class(class_id)))
  WITH CHECK (tenant_id = (SELECT get_my_tenant_id()) AND public.rapport_class_tenant(class_id) = tenant_id
              AND ((SELECT get_my_role())::text = 'admin' OR public.am_i_teacher_of_class(class_id)));

DROP POLICY IF EXISTS rapport_goals_delete ON public.rapport_goals;
CREATE POLICY rapport_goals_delete ON public.rapport_goals
  FOR DELETE TO authenticated
  USING (tenant_id = (SELECT get_my_tenant_id())
         AND ((SELECT get_my_role())::text = 'admin' OR public.am_i_teacher_of_class(class_id)));

DROP POLICY IF EXISTS tenant_wall ON public.rapport_goals;
CREATE POLICY tenant_wall ON public.rapport_goals AS RESTRICTIVE
  FOR ALL TO authenticated
  USING      (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()))
  WITH CHECK (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()));

-- ── RLS: rapport_goal_marks ─────────────────────────────────────────────────
DROP POLICY IF EXISTS rapport_goal_marks_select ON public.rapport_goal_marks;
CREATE POLICY rapport_goal_marks_select ON public.rapport_goal_marks
  FOR SELECT TO authenticated USING (public.rapport_line_can_read(rapport_line_id));

DROP POLICY IF EXISTS rapport_goal_marks_insert ON public.rapport_goal_marks;
CREATE POLICY rapport_goal_marks_insert ON public.rapport_goal_marks
  FOR INSERT TO authenticated WITH CHECK (public.rapport_line_can_write_goals(rapport_line_id));

DROP POLICY IF EXISTS rapport_goal_marks_update ON public.rapport_goal_marks;
CREATE POLICY rapport_goal_marks_update ON public.rapport_goal_marks
  FOR UPDATE TO authenticated
  USING (public.rapport_line_can_write_goals(rapport_line_id))
  WITH CHECK (public.rapport_line_can_write_goals(rapport_line_id));

DROP POLICY IF EXISTS rapport_goal_marks_delete ON public.rapport_goal_marks;
CREATE POLICY rapport_goal_marks_delete ON public.rapport_goal_marks
  FOR DELETE TO authenticated USING (public.rapport_line_can_write_goals(rapport_line_id));

DROP POLICY IF EXISTS tenant_wall ON public.rapport_goal_marks;
CREATE POLICY tenant_wall ON public.rapport_goal_marks AS RESTRICTIVE
  FOR ALL TO authenticated
  USING      (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()))
  WITH CHECK (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()));

-- ── triggers: rapport_goals ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rapport_goal_stamp()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $fn$
BEGIN
  NEW.text := btrim(NEW.text);
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := (SELECT auth.uid());
  ELSE
    NEW.created_by := OLD.created_by;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS rapport_goal_stamp ON public.rapport_goals;
CREATE TRIGGER rapport_goal_stamp BEFORE INSERT OR UPDATE ON public.rapport_goals
  FOR EACH ROW EXECUTE FUNCTION public.rapport_goal_stamp();

-- An edited goal: the drafts follow; published rapports keep their copy.
CREATE OR REPLACE FUNCTION public.rapport_goal_sync_drafts()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.rapport_goal_marks m
     USING public.rapport_lines l, public.rapport_cards c
     WHERE m.goal_id = OLD.id AND l.id = m.rapport_line_id AND c.id = l.rapport_card_id AND c.status = 'draft';
    RETURN OLD;
  END IF;
  IF NEW.text IS DISTINCT FROM OLD.text OR NEW.position IS DISTINCT FROM OLD.position THEN
    UPDATE public.rapport_goal_marks m SET goal_text = NEW.text, goal_position = NEW.position
      FROM public.rapport_lines l, public.rapport_cards c
     WHERE m.goal_id = NEW.id AND l.id = m.rapport_line_id AND c.id = l.rapport_card_id AND c.status = 'draft';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS rapport_goal_sync_drafts ON public.rapport_goals;
CREATE TRIGGER rapport_goal_sync_drafts AFTER UPDATE ON public.rapport_goals
  FOR EACH ROW EXECUTE FUNCTION public.rapport_goal_sync_drafts();
DROP TRIGGER IF EXISTS rapport_goal_delete_drafts ON public.rapport_goals;
CREATE TRIGGER rapport_goal_delete_drafts BEFORE DELETE ON public.rapport_goals
  FOR EACH ROW EXECUTE FUNCTION public.rapport_goal_sync_drafts();

-- ── triggers: rapport_goal_marks ────────────────────────────────────────────
-- School, goal text and author come from the database, never from the browser.
-- A mark only fits a goal of the line's own class and semester, on a
-- dagelijks werk card.
CREATE OR REPLACE FUNCTION public.rapport_goal_mark_fill()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE c_tenant uuid; c_kind text; c_sem int; c_status text; l_class uuid; g record;
BEGIN
  SELECT c.tenant_id, c.kind, c.semester, c.status, l.class_id INTO c_tenant, c_kind, c_sem, c_status, l_class
    FROM public.rapport_lines l JOIN public.rapport_cards c ON c.id = l.rapport_card_id
   WHERE l.id = NEW.rapport_line_id;
  IF c_kind IS DISTINCT FROM 'doelen' THEN
    RAISE EXCEPTION 'lesdoelen horen alleen op een rapport dagelijks werk' USING ERRCODE = 'check_violation';
  END IF;
  NEW.tenant_id := c_tenant;
  IF TG_OP = 'UPDATE' AND NEW.goal_id IS NULL AND OLD.goal_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.rapport_goals gg WHERE gg.id = OLD.goal_id) THEN
    -- The goal was deleted (FK ON DELETE SET NULL): a published rapport keeps its copy.
    NEW.goal_text := OLD.goal_text;
    NEW.goal_position := OLD.goal_position;
  ELSIF TG_OP = 'INSERT' OR NEW.goal_id IS DISTINCT FROM OLD.goal_id OR NEW.rapport_line_id IS DISTINCT FROM OLD.rapport_line_id THEN
    SELECT gg.text, gg.position, gg.class_id, gg.semester INTO g FROM public.rapport_goals gg WHERE gg.id = NEW.goal_id;
    IF NOT FOUND OR g.class_id IS DISTINCT FROM l_class OR g.semester IS DISTINCT FROM c_sem THEN
      RAISE EXCEPTION 'dit lesdoel hoort niet bij dit vak' USING ERRCODE = 'check_violation';
    END IF;
    NEW.goal_text := g.text;
    NEW.goal_position := g.position;
  ELSIF c_status = 'draft' AND NEW.goal_id IS NOT NULL THEN
    -- A draft always shows the goal as it is now (this is also how an edited
    -- goal reaches the drafts, via rapport_goal_sync_drafts).
    SELECT gg.text, gg.position INTO g FROM public.rapport_goals gg WHERE gg.id = NEW.goal_id;
    NEW.goal_text := coalesce(g.text, OLD.goal_text);
    NEW.goal_position := coalesce(g.position, OLD.goal_position);
  ELSE
    NEW.goal_text := OLD.goal_text;
    NEW.goal_position := OLD.goal_position;
  END IF;
  NEW.updated_by := (SELECT auth.uid());
  NEW.updated_at := now();
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS rapport_goal_mark_fill ON public.rapport_goal_marks;
CREATE TRIGGER rapport_goal_mark_fill BEFORE INSERT OR UPDATE ON public.rapport_goal_marks
  FOR EACH ROW EXECUTE FUNCTION public.rapport_goal_mark_fill();

-- ── triggers: rapport_cards ─────────────────────────────────────────────────
-- 53's setting never reaches a dagelijks werk card (53's take_mode runs on
-- INSERT before this one, its publish guard on UPDATE after it: triggers fire
-- in name order). A card never changes kind.
CREATE OR REPLACE FUNCTION public.rapport_card_doelen_mode()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'een rapport kan niet van soort veranderen' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.kind = 'doelen' THEN NEW.mode := 'score'; END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS rapport_card_zz_doelen_mode ON public.rapport_cards;
CREATE TRIGGER rapport_card_zz_doelen_mode BEFORE INSERT ON public.rapport_cards
  FOR EACH ROW EXECUTE FUNCTION public.rapport_card_doelen_mode();
DROP TRIGGER IF EXISTS rapport_card_a_doelen_mode ON public.rapport_cards;
CREATE TRIGGER rapport_card_a_doelen_mode BEFORE UPDATE ON public.rapport_cards
  FOR EACH ROW EXECUTE FUNCTION public.rapport_card_doelen_mode();

CREATE OR REPLACE FUNCTION public.rapport_card_doelen_publish_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE n_goals int; n_comment int;
BEGIN
  IF NEW.kind = 'doelen' AND NEW.status = 'published' AND OLD.status IS DISTINCT FROM 'published' THEN
    SELECT coalesce(sum(public.rapport_goal_problems(l.id)), 0),
           count(*) FILTER (WHERE length(btrim(coalesce(l.comment, ''))) = 0)
      INTO n_goals, n_comment
      FROM public.rapport_lines l WHERE l.rapport_card_id = NEW.id;
    IF n_goals > 0 OR n_comment > 0 THEN
      RAISE EXCEPTION 'rapport niet klaar: % lesdoel(en) zonder beoordeling of verplicht commentaar, % vak(ken) zonder algemeen commentaar', n_goals, n_comment
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS rapport_card_doelen_publish_guard ON public.rapport_cards;
CREATE TRIGGER rapport_card_doelen_publish_guard BEFORE UPDATE ON public.rapport_cards
  FOR EACH ROW EXECUTE FUNCTION public.rapport_card_doelen_publish_guard();

-- ── trigger: rapport_lines ("Afronden" on a dagelijks werk card) ────────────
CREATE OR REPLACE FUNCTION public.rapport_line_doelen_done_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  -- Score lines first: they never reach the done_at test below.
  IF NOT EXISTS (SELECT 1 FROM public.rapport_cards c WHERE c.id = NEW.rapport_card_id AND c.kind = 'doelen') THEN
    RETURN NEW;
  END IF;
  IF NEW.done_at IS NOT NULL AND OLD.done_at IS NULL
     AND (public.rapport_goal_problems(NEW.id) > 0 OR length(btrim(coalesce(NEW.comment, ''))) = 0) THEN
    RAISE EXCEPTION 'lesdoelen niet klaar: elk lesdoel een beoordeling, commentaar bij Onvoldoende en een algemeen commentaar'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS rapport_line_doelen_done_guard ON public.rapport_lines;
CREATE TRIGGER rapport_line_doelen_done_guard BEFORE UPDATE ON public.rapport_lines
  FOR EACH ROW EXECUTE FUNCTION public.rapport_line_doelen_done_guard();

-- ── grants ──────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.rapport_class_tenant(uuid)         FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rapport_class_tenant(uuid)      TO authenticated;
REVOKE ALL ON FUNCTION public.rapport_line_can_read(uuid)        FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rapport_line_can_read(uuid)     TO authenticated;
REVOKE ALL ON FUNCTION public.rapport_line_can_write_goals(uuid)    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rapport_line_can_write_goals(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.rapport_goal_problems(uuid)        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rapport_goal_stamp()               FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rapport_goal_sync_drafts()         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rapport_goal_mark_fill()           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rapport_card_doelen_mode()         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rapport_card_doelen_publish_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rapport_line_doelen_done_guard()   FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rapport_goals, public.rapport_goal_marks TO authenticated;

COMMIT;
