-- 67: the Monday mail to parents, "er staat iets nieuws klaar".
--
-- Off for every school until its admin switches it on (tenants.weekly_mail).
-- The mail has no name, no score and no text of a note; the database only says
-- which address gets one and about which kinds of news.
--
--   * parent_mail_digest  who would get a mail for a period (service role only)
--   * parent_mail_claim   the same, and writes the log row FIRST: an address is
--                         handed out once per week, so a second run sends nothing
--   * published_at on homework and shared_at on notes: news counts from the moment
--                         the pupil can see it, not from when it was typed
--   * parent_mail_log     per school, week and address: sent or failed. No
--                         addresses, only a hash; the job deletes it after 8 weeks
--   * parent_mail_optout  addresses (hash) that want no more mails
--
-- Needs 40 and 48. Additive, idempotent. RUN IN: Supabase SQL editor.
-- Undo: 67_rollback.sql.

BEGIN;

ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS weekly_mail boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.parent_mail_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  week_start  date NOT NULL,
  email_hash  text NOT NULL,
  status      text NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'sent', 'failed', 'refused')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, week_start, email_hash)
);
CREATE TABLE IF NOT EXISTS public.parent_mail_optout (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  email_hash  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email_hash)
);

-- The admin may read both (how many were sent); only the server writes.
DO $do$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['parent_mail_log', 'parent_mail_optout'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS admin_read ON public.%I', t);
    EXECUTE format('CREATE POLICY admin_read ON public.%I FOR SELECT TO authenticated USING (
      tenant_id = (SELECT get_my_tenant_id()) AND (SELECT get_my_role())::text = ''admin'')', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_wall ON public.%I', t);
    EXECUTE format('CREATE POLICY tenant_wall ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
      USING      (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()))
      WITH CHECK (tenant_id = (SELECT get_my_tenant_id()) OR (SELECT is_super_admin()))', t);
  END LOOP;
END $do$;

-- When it became visible. Empty for what was visible before this migration.
ALTER TABLE public.assignments   ADD COLUMN IF NOT EXISTS published_at timestamptz;
ALTER TABLE public.student_notes ADD COLUMN IF NOT EXISTS shared_at    timestamptz;
CREATE OR REPLACE FUNCTION public.assignment_published_at() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $fn$
BEGIN
  IF NEW.is_published AND TG_OP = 'INSERT' THEN NEW.published_at := COALESCE(NEW.created_at, now());
  ELSIF NEW.is_published AND NOT COALESCE(OLD.is_published, false) THEN NEW.published_at := now(); END IF;
  RETURN NEW;
END $fn$;
CREATE OR REPLACE FUNCTION public.note_shared_at() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $fn$
BEGIN
  IF NEW.visible_to_student AND TG_OP = 'INSERT' THEN NEW.shared_at := COALESCE(NEW.created_at, now());
  ELSIF NEW.visible_to_student AND NOT COALESCE(OLD.visible_to_student, false) THEN NEW.shared_at := now(); END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS assignment_published_at ON public.assignments;
CREATE TRIGGER assignment_published_at BEFORE INSERT OR UPDATE OF is_published ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.assignment_published_at();
DROP TRIGGER IF EXISTS note_shared_at ON public.student_notes;
CREATE TRIGGER note_shared_at BEFORE INSERT OR UPDATE OF visible_to_student ON public.student_notes
  FOR EACH ROW EXECUTE FUNCTION public.note_shared_at();

-- The school is part of the hash: the same parent at two schools is two rows.
CREATE OR REPLACE FUNCTION public.parent_mail_hash(p_tenant uuid, p_email text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT encode(sha256(convert_to(p_tenant::text || ':' || lower(btrim(p_email)), 'UTF8')), 'hex');
$fn$;

CREATE OR REPLACE FUNCTION public.parent_mail_digest(p_tenant uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (email text, email_hash text, kinds text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  WITH pupils AS (
    SELECT p.id, lower(btrim(d.parent_email)) AS mail
      FROM public.profiles p JOIN public.student_details d ON d.student_id = p.id
     WHERE p.tenant_id = p_tenant AND p.role::text = 'student' AND p.is_active
       AND btrim(d.parent_email) ~* '^[^\s@,;<>".]+(\.[^\s@,;<>".]+)*@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$'
  ), enrolled AS (
    SELECT cs.student_id, c.id AS class_id, c.group_id
      FROM public.class_students cs JOIN public.classes c ON c.id = cs.class_id
     WHERE c.tenant_id = p_tenant AND NOT COALESCE(c.is_archived, false)
  ), news AS (
    SELECT e.student_id, 'huiswerk' AS kind
      FROM public.assignments a JOIN enrolled e ON e.class_id = a.class_id
     WHERE a.is_published AND COALESCE(a.published_at, a.created_at) >= p_from AND COALESCE(a.published_at, a.created_at) < p_to
       -- No rows in assignment_students = for the whole class.
       AND (NOT EXISTS (SELECT 1 FROM public.assignment_students x WHERE x.assignment_id = a.id)
            OR EXISTS (SELECT 1 FROM public.assignment_students x WHERE x.assignment_id = a.id AND x.student_id = e.student_id))
    UNION
    SELECT n.student_id, 'nota' FROM public.student_notes n
     WHERE n.tenant_id = p_tenant AND n.visible_to_student
       AND COALESCE(n.shared_at, n.created_at) >= p_from AND COALESCE(n.shared_at, n.created_at) < p_to
    UNION
    SELECT r.student_id, 'rapport' FROM public.rapport_cards r
     WHERE r.tenant_id = p_tenant AND r.status = 'published' AND r.published_at >= p_from AND r.published_at < p_to
    UNION
    SELECT p.id, 'aankondiging' FROM public.announcements n JOIN pupils p ON (
             n.audience = 'school'
          OR (n.audience = 'class' AND EXISTS (SELECT 1 FROM enrolled e WHERE e.student_id = p.id AND e.class_id = n.class_id))
          OR (n.audience = 'group' AND EXISTS (SELECT 1 FROM enrolled e WHERE e.student_id = p.id AND e.group_id = n.group_id)))
     WHERE n.tenant_id = p_tenant AND n.is_published
       AND COALESCE(n.published_at, n.created_at) >= p_from AND COALESCE(n.published_at, n.created_at) < p_to
  )
  -- Two children with one address: one mail.
  SELECT p.mail, public.parent_mail_hash(p_tenant, p.mail), array_agg(DISTINCT n.kind ORDER BY n.kind)
    FROM pupils p JOIN news n ON n.student_id = p.id
   WHERE NOT EXISTS (SELECT 1 FROM public.parent_mail_optout o
                      WHERE o.tenant_id = p_tenant AND o.email_hash = public.parent_mail_hash(p_tenant, p.mail))
   GROUP BY p.mail;
$fn$;

CREATE OR REPLACE FUNCTION public.parent_mail_claim(p_tenant uuid, p_week date, p_from timestamptz, p_to timestamptz, p_max int)
RETURNS TABLE (email text, email_hash text, kinds text[])
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $fn$
  WITH todo AS (
    SELECT d.* FROM public.parent_mail_digest(p_tenant, p_from, p_to) d
     WHERE EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = p_tenant AND t.weekly_mail AND t.is_active)
       -- A failed one may be tried again the same day, as long as Resend remembers
       -- the batch and will not send it twice (24 hours). 'claimed' may have been
       -- sent and 'refused' is an address Resend does not take: not again.
       AND NOT EXISTS (SELECT 1 FROM public.parent_mail_log l WHERE l.tenant_id = p_tenant AND l.week_start = p_week
                          AND l.email_hash = d.email_hash
                          AND NOT (l.status = 'failed' AND l.created_at > now() - interval '20 hours'))
     ORDER BY d.email_hash LIMIT p_max
  ), mine AS (
    -- The unique key decides when two runs overlap: only one gets the address.
    INSERT INTO public.parent_mail_log AS l (tenant_id, week_start, email_hash)
      SELECT p_tenant, p_week, todo.email_hash FROM todo
    ON CONFLICT (tenant_id, week_start, email_hash) DO UPDATE SET status = 'claimed' WHERE l.status = 'failed'
    RETURNING l.email_hash
  )
  SELECT todo.email, todo.email_hash, todo.kinds FROM todo JOIN mine ON mine.email_hash = todo.email_hash;
$fn$;

CREATE OR REPLACE FUNCTION public.set_weekly_mail(p_on boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE t uuid := (SELECT public.get_my_tenant_id());
BEGIN
  IF t IS NULL OR (SELECT public.get_my_role())::text IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'alleen het bestuur van de school kan dit instellen' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.tenants SET weekly_mail = COALESCE(p_on, false) WHERE id = t;
END $fn$;

REVOKE ALL ON FUNCTION public.parent_mail_hash(uuid, text)                                   FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.parent_mail_digest(uuid, timestamptz, timestamptz)             FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.parent_mail_claim(uuid, date, timestamptz, timestamptz, int)   FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_weekly_mail(boolean)                                       FROM public, anon;
GRANT EXECUTE ON FUNCTION public.parent_mail_hash(uuid, text)                                TO service_role;
GRANT EXECUTE ON FUNCTION public.parent_mail_digest(uuid, timestamptz, timestamptz)          TO service_role;
GRANT EXECUTE ON FUNCTION public.parent_mail_claim(uuid, date, timestamptz, timestamptz, int) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_weekly_mail(boolean)                                    TO authenticated;

COMMIT;
