// "Ik heb mijn rapport bekeken" (migration 61).
//
// A confirmation belongs to one publication of a rapport: a rapport taken back
// and published again (a correction) asks again. Only the pupil's own click is
// recorded; opening the rapport records nothing.
import { getSupabase } from '@/lib/supabase/singleton'
import type { RapportKind } from '@/lib/rapport-goals'

export type PublishedCard = {
  id: string; tenant_id: string; student_id: string; semester: 1 | 2
  kind: RapportKind; published_at: string | null
}
export type SeenRow = { rapport_card_id: string; student_id: string; card_published_at: string; seen_at: string }

/** The confirmation that counts for this card as it is published now, if any. */
export function seenFor(card: Pick<PublishedCard, 'id' | 'published_at'>, rows: SeenRow[]): SeenRow | null {
  if (!card.published_at) return null
  const at = new Date(card.published_at).getTime()
  return rows.find(r => r.rapport_card_id === card.id && new Date(r.card_published_at).getTime() === at) ?? null
}

export function cardTitle(card: Pick<PublishedCard, 'kind' | 'semester'>): string {
  if (card.kind === 'eind') return 'Eindrapport'
  return card.kind === 'doelen' ? `Rapport dagelijks werk ${card.semester}` : `Rapport semester ${card.semester}`
}

/** The signed-in pupil's published rapports of the active school year they have not confirmed yet. */
export async function loadMyUnseen(pupilId: string, tenantId: string): Promise<PublishedCard[]> {
  const supabase = getSupabase()
  const { data: yr, error: yrErr } = await supabase.from('school_years')
    .select('id').eq('tenant_id', tenantId).eq('is_active', true).maybeSingle()
  if (yrErr) throw new Error(yrErr.message)
  if (!yr) return []
  // RLS gives a pupil only their own published cards.
  const { data: cards, error } = await supabase.from('rapport_cards')
    .select('id, tenant_id, student_id, semester, kind, published_at')
    .eq('student_id', pupilId).eq('school_year_id', yr.id).eq('status', 'published')
    .order('semester').order('kind')
  if (error) throw new Error(error.message)
  if (!cards?.length) return []
  const { data: seen, error: seenErr } = await supabase.from('rapport_card_seen')
    .select('rapport_card_id, student_id, card_published_at, seen_at')
    .in('rapport_card_id', cards.map(c => c.id))
  if (seenErr) throw new Error(seenErr.message)
  return (cards as PublishedCard[]).filter(c => c.published_at && !seenFor(c, seen ?? []))
}

/** Record the pupil's own confirmation for the card as published now. */
export async function confirmSeen(card: PublishedCard): Promise<void> {
  if (!card.published_at) throw new Error('dit rapport is niet gepubliceerd')
  const { error } = await getSupabase().from('rapport_card_seen').insert({
    tenant_id: card.tenant_id, rapport_card_id: card.id, student_id: card.student_id,
    card_published_at: card.published_at,
  })
  // Already confirmed (another tab, a double click): that is the outcome we want.
  if (error && error.code !== '23505') throw new Error(error.message)
}

// "Later" in the pop-up: quiet for the rest of this browser session, back at the next sign-in.
const LATER_KEY = 'rapport-seen-later'
export function laterKey(cards: PublishedCard[]): string {
  return cards.map(c => `${c.id}@${c.published_at}`).sort().join(',')
}
export function isPostponed(cards: PublishedCard[]): boolean {
  try { return sessionStorage.getItem(LATER_KEY) === laterKey(cards) } catch { return false }
}
export function postpone(cards: PublishedCard[]): void {
  try { sessionStorage.setItem(LATER_KEY, laterKey(cards)) } catch { /* private mode: it just asks again */ }
}
