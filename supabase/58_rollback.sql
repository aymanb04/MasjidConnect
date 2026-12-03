-- Undo 58. Roll back the app first: the rapport screens read rapport_cards.kind
-- and the two goal tables. DELETES every dagelijks werk rapport, every lesdoel
-- and every mark given on one. Score rapports are untouched.
-- No BEGIN/COMMIT: the bench runs this inside its own transaction.
DROP TRIGGER IF EXISTS rapport_line_doelen_done_guard   ON public.rapport_lines;
DROP TRIGGER IF EXISTS rapport_card_doelen_publish_guard ON public.rapport_cards;
DROP TRIGGER IF EXISTS rapport_card_a_doelen_mode       ON public.rapport_cards;
DROP TRIGGER IF EXISTS rapport_card_zz_doelen_mode      ON public.rapport_cards;
DROP TABLE IF EXISTS public.rapport_goal_marks;
DROP TABLE IF EXISTS public.rapport_goals;
DROP FUNCTION IF EXISTS public.rapport_line_doelen_done_guard();
DROP FUNCTION IF EXISTS public.rapport_card_doelen_publish_guard();
DROP FUNCTION IF EXISTS public.rapport_card_doelen_mode();
DROP FUNCTION IF EXISTS public.rapport_goal_mark_fill();
DROP FUNCTION IF EXISTS public.rapport_goal_sync_drafts();
DROP FUNCTION IF EXISTS public.rapport_goal_stamp();
DROP FUNCTION IF EXISTS public.rapport_goal_problems(uuid);
DROP FUNCTION IF EXISTS public.rapport_line_can_write_goals(uuid);
DROP FUNCTION IF EXISTS public.rapport_line_can_read(uuid);
DROP FUNCTION IF EXISTS public.rapport_class_tenant(uuid);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'rapport_cards' AND column_name = 'kind') THEN
    DELETE FROM public.rapport_cards WHERE kind = 'doelen';
  END IF;
END $$;
ALTER TABLE public.rapport_cards DROP CONSTRAINT IF EXISTS rapport_cards_unique;
ALTER TABLE public.rapport_cards DROP CONSTRAINT IF EXISTS rapport_cards_kind_check;
ALTER TABLE public.rapport_cards DROP COLUMN IF EXISTS kind;
ALTER TABLE public.rapport_cards ADD CONSTRAINT rapport_cards_unique UNIQUE (student_id, school_year_id, semester);
