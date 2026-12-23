// Saving the puntenverdeling of one or more classes. A part keeps its row (and
// so its beoordelingen in category_scores, which go when the row goes) as long
// as it is the same part: the same id, or the same name. Only parts that are
// really gone are deleted, and the caller hears first how many scores go along.

import { getSupabase } from '@/lib/supabase/singleton'
import type { GradeSource } from '@/lib/grading'

export interface SplitRow { id?: string; name: string; source: GradeSource; weight: number }
interface Existing { id: string; class_id: string; name: string }

/** Which existing row each new part continues in one class. Pure: tested on its own. */
export function matchParts(rows: SplitRow[], existing: { id: string; name: string }[]) {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  const free = new Map(existing.map(e => [e.id, e]))
  const ids: (string | null)[] = rows.map(r => (r.id && free.delete(r.id) ? r.id : null))
  rows.forEach((r, i) => {
    if (ids[i]) return
    const hit = Array.from(free.values()).find(e => same(e.name, r.name))
    if (hit) { ids[i] = hit.id; free.delete(hit.id) }
  })
  return { ids, removed: Array.from(free.values()) }
}

/** How many beoordelingen hang on these parts. */
export async function countScores(categoryIds: string[]): Promise<number> {
  if (!categoryIds.length) return 0
  const { count, error } = await getSupabase().from('category_scores')
    .select('id', { count: 'exact', head: true }).in('category_id', categoryIds)
  if (error) throw new Error(error.message)
  return count ?? 0
}

/**
 * Give these classes this split. `confirmLoss` is asked when beoordelingen would
 * be deleted; false = nothing is changed. Returns whether it was saved.
 */
export async function saveSplit(
  tenantId: string, classIds: string[], rows: SplitRow[], confirmLoss: (scores: number) => Promise<boolean>,
): Promise<boolean> {
  const supabase = getSupabase()
  const { data, error } = await supabase.from('grade_categories').select('id, class_id, name').in('class_id', classIds)
  if (error) throw new Error(error.message)
  const existing = (data ?? []) as Existing[]

  const removed: Existing[] = []
  const payload = classIds.flatMap(classId => {
    const here = existing.filter(e => e.class_id === classId)
    const match = matchParts(rows, here)
    removed.push(...match.removed as Existing[])
    return rows.map((r, i) => ({
      id: match.ids[i] ?? crypto.randomUUID(), tenant_id: tenantId, class_id: classId,
      name: r.name.trim(), source: r.source, weight: r.weight, sort_order: i,
    }))
  })
  const gone = removed.map(r => r.id)
  const scores = await countScores(gone)
  if (scores && !await confirmLoss(scores)) return false

  const drop = async () => {
    if (!gone.length) return
    const { data: done, error } = await supabase.from('grade_categories').delete().in('id', gone).select('id')
    if (error) throw new Error(error.message)
    // RLS refuses with fewer rows, not an error.
    if ((done?.length ?? 0) < gone.length) throw new Error('niet toegestaan')
  }
  // One statement, so all or nothing. Deleting comes last: when something fails
  // no score is lost. Only a name that moves to another part has to be free first.
  const nameMoves = removed.some(r => payload.some(p => p.class_id === r.class_id && p.name === r.name))
  if (nameMoves) await drop()
  const { error: upErr } = await supabase.from('grade_categories').upsert(payload, { onConflict: 'id' })
  if (upErr) throw new Error(upErr.message)
  if (!nameMoves) await drop()
  return true
}
