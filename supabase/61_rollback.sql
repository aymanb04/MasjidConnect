-- Undo 61: removes "Ik heb mijn rapport bekeken" (table + check function).
-- The confirmations recorded so far are deleted with the table.
-- RUN IN: Supabase SQL editor, as one transaction.

BEGIN;
DROP TABLE IF EXISTS public.rapport_card_seen;
DROP FUNCTION IF EXISTS public.rapport_card_seen_allowed(uuid, timestamptz, uuid);
COMMIT;
