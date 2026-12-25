-- Undo 64: DELETES every Koran-beurt. Deploy an app version without
-- Koran-beurten FIRST: erasure and export read this table.
BEGIN;
DROP TABLE IF EXISTS public.koran_turns;
DROP FUNCTION IF EXISTS public.koran_turn_allowed(uuid, uuid);
ALTER TABLE public.classes DROP COLUMN IF EXISTS koran_turns;
COMMIT;
