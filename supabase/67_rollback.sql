-- Undo 67: DELETES the log and the list of parents who want no more mails.
-- Deploy the older app version first (the card in Beheer reads weekly_mail).
BEGIN;
DROP FUNCTION IF EXISTS public.set_weekly_mail(boolean);
DROP FUNCTION IF EXISTS public.parent_mail_claim(uuid, date, timestamptz, timestamptz, int);
DROP FUNCTION IF EXISTS public.parent_mail_digest(uuid, timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.parent_mail_hash(uuid, text);
DROP TABLE IF EXISTS public.parent_mail_log;
DROP TABLE IF EXISTS public.parent_mail_optout;
ALTER TABLE public.tenants DROP COLUMN IF EXISTS weekly_mail;
DROP TRIGGER IF EXISTS assignment_published_at ON public.assignments;
DROP TRIGGER IF EXISTS note_shared_at ON public.student_notes;
DROP FUNCTION IF EXISTS public.assignment_published_at();
DROP FUNCTION IF EXISTS public.note_shared_at();
ALTER TABLE public.assignments   DROP COLUMN IF EXISTS published_at;
ALTER TABLE public.student_notes DROP COLUMN IF EXISTS shared_at;

COMMIT;
