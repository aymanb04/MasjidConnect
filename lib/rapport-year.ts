// Eindrapport (migration 63): one line per subject with the result of semester
// 1, of semester 2 and of the year.
//
// It is built from the two PUBLISHED semester rapports, not from the gradebook:
// the family can check the year result against the two rapports they received.
// The average itself is in lib/grading.ts (yearResult).

import { getSupabase } from '@/lib/supabase/singleton'
import { yearResult } from '@/lib/grading'
import { pupilClassesAndLevel, readAll, SkipError, type RapportLineDraft } from '@/lib/rapport'

export interface SemesterLine { class_id: string; subject: string; group: string; result: number | null; mark: string | null }
export interface YearLineDraft extends RapportLineDraft {
  s1_result: number | null; s2_result: number | null; s1_mark: string | null; s2_mark: string | null
}

/** "Niveau 1 Arabisch" in group "Niveau 1" and "Arabisch" in group "Niveau 2" are the same subject. */
function subjectKey(l: SemesterLine): string {
  const name = l.subject.trim().toLowerCase(), group = l.group.trim().toLowerCase()
  const rest = group && name.startsWith(group) ? name.slice(group.length) : name
  // Only cut the group off at a separator: group "A" is not the start of "Arabisch".
  return (rest === name || /^[\s·:–—-]/.test(rest) ? rest.replace(/^[\s·:–—-]+/, '') : name) || name
}

/**
 * Pair the lines of the two semester rapports. Same class first; what is left is
 * paired by subject, because a pupil who changed group halfway has another class
 * for the same subject. The line then belongs to the class of semester 2, whose
 * teacher writes the comment.
 */
export function pairSemesters(s1: SemesterLine[], s2: SemesterLine[]): YearLineDraft[] {
  const left = [...s1]
  const take = (test: (l: SemesterLine) => boolean) => {
    const i = left.findIndex(test)
    return i < 0 ? null : left.splice(i, 1)[0]
  }
  const same = new Map(s2.map(l => [l, take(x => x.class_id === l.class_id)]))
  const line = (a: SemesterLine | null, b: SemesterLine | null): YearLineDraft => ({
    class_id: (b ?? a)!.class_id, subject_snapshot: (b ?? a)!.subject,
    s1_result: a?.result ?? null, s2_result: b?.result ?? null, s1_mark: a?.mark ?? null, s2_mark: b?.mark ?? null,
    result: yearResult(a?.result ?? null, b?.result ?? null),
  })
  const paired = s2.map(l => line(same.get(l) ?? take(x => subjectKey(x) === subjectKey(l)), l))
  return [...paired, ...left.map(l => line(l, null))]
}

export async function computeYearLines(studentId: string, yearId: string): Promise<{ level: string; lines: YearLineDraft[] }> {
  const supabase = getSupabase()
  const { data: cards, error } = await supabase.from('rapport_cards').select('id, semester, status, mode')
    .eq('student_id', studentId).eq('school_year_id', yearId).eq('kind', 'cijfer')
  if (error) throw new Error(`semesterrapporten laden mislukt: ${error.message}`)
  const card = (s: 1 | 2) => (cards ?? []).find(c => c.semester === s)
  // A missing semester 1 is normal (joined in the second half); a missing
  // semester 2 means it is too early.
  if (!card(2)) throw new SkipError('heeft nog geen rapport van semester 2')
  const draft = ([1, 2] as const).find(s => card(s) && card(s)!.status !== 'published')
  if (draft) throw new SkipError(`rapport van semester ${draft} is nog niet gepubliceerd`)

  const { data: lines, error: lErr } = await supabase.from('rapport_lines')
    .select('rapport_card_id, class_id, subject_snapshot, result, mark').in('rapport_card_id', (cards ?? []).map(c => c.id))
  if (lErr) throw new Error(`vakken laden mislukt: ${lErr.message}`)
  const classIds = Array.from(new Set((lines ?? []).map(l => l.class_id)))
  const { data: classes, error: cErr } = classIds.length
    ? await supabase.from('classes').select('id, group_id').in('id', classIds)
    : { data: [] as any[], error: null }
  if (cErr) throw new Error(`klassen laden mislukt: ${cErr.message}`)
  const groupIds = Array.from(new Set((classes ?? []).map((c: any) => c.group_id).filter(Boolean)))
  const { data: groups, error: gErr } = groupIds.length
    ? await supabase.from('groups').select('id, name').in('id', groupIds)
    : { data: [] as any[], error: null }
  if (gErr) throw new Error(`groepen laden mislukt: ${gErr.message}`)
  const groupOf = new Map((classes ?? []).map((c: any) => [c.id, String((groups ?? []).find((g: any) => g.id === c.group_id)?.name ?? '')]))

  const of = (s: 1 | 2): SemesterLine[] => (lines ?? []).filter(l => l.rapport_card_id === card(s)?.id).map(l => ({
    class_id: l.class_id, subject: l.subject_snapshot ?? '', group: groupOf.get(l.class_id) ?? '',
    result: l.result === null ? null : Number(l.result),
    // A mark on a rapport with scores was never printed, so it is not taken over.
    mark: card(s)?.mode === 'mark' ? l.mark : null,
  }))
  const { level } = await pupilClassesAndLevel(studentId, yearId)
  return { level, lines: pairSemesters(of(1), of(2)) }
}

/**
 * What the admin should know before making eindrapporten for these pupils. None
 * of it blocks: a pupil can really have joined in semester 2.
 */
export async function yearWarnings(
  pupils: { id: string; name: string }[], year: { id: string; semester2_start?: string | null }, mode: 'score' | 'mark',
): Promise<string[]> {
  const cards = await readAll<{ student_id: string; semester: 1 | 2; mode: string }>(pupils.map(p => p.id), (ids, a, b) =>
    getSupabase().from('rapport_cards').select('student_id, semester, mode').in('student_id', ids)
      .eq('school_year_id', year.id).eq('kind', 'cijfer').eq('status', 'published').order('id').range(a, b))
  const has = (s: 1 | 2) => new Set(cards.filter(c => c.semester === s).map(c => c.student_id))
  const s1 = has(1), s2 = has(2)
  const only2 = pupils.filter(p => s2.has(p.id) && !s1.has(p.id)).map(p => p.name)
  const other = ([1, 2] as const).filter(s => cards.some(c => c.semester === s && c.mode !== mode && s2.has(c.student_id)))
  const was = mode === 'mark' ? 'scores' : 'beoordelingen', now = mode === 'mark' ? 'beoordelingen' : 'scores'
  return [
    ...(only2.length ? [`Geen gepubliceerd rapport van semester 1, dus alleen semester 2 telt: ${only2.slice(0, 10).join(', ')}${only2.length > 10 ? ` en nog ${only2.length - 10}` : ''}.`] : []),
    ...(year.semester2_start ? [] : ['De startdatum van semester 2 is niet ingevuld. Huiswerk en toetsen van semester 1 kunnen dan twee keer meetellen in het eindresultaat.']),
    ...(other.length ? [`Er zijn rapporten van semester ${other.join(' en ')} met ${was}, terwijl het eindrapport ${now} toont. ` +
      (mode === 'mark' ? 'Voor dat semester staat er dan geen beoordeling.' : 'Voor dat semester staat er dan een score die de ouders nog niet zagen.')] : []),
  ]
}

/**
 * Pupils whose eindrapport no longer matches their semester rapports: one was
 * corrected after the eindrapport was made, or is not published at the moment.
 * Reads in blocks, so it also works for a whole school.
 */
export async function outdatedYearCards(cards: { id: string; student_id: string }[], yearId: string): Promise<Set<string>> {
  const supabase = getSupabase()
  const semesters = await readAll<{ id: string; student_id: string; semester: 1 | 2; status: string; mode: string }>(cards.map(c => c.student_id), (ids, a, b) =>
    supabase.from('rapport_cards').select('id, student_id, semester, status, mode').in('student_id', ids)
      .eq('school_year_id', yearId).eq('kind', 'cijfer').order('id').range(a, b))
  type L = { rapport_card_id: string; result: number | null; mark: string | null; s1_result: number | null; s2_result: number | null; s1_mark: string | null; s2_mark: string | null }
  const lines = await readAll<L>([...cards, ...semesters].map(c => c.id), (ids, a, b) =>
    supabase.from('rapport_lines').select('rapport_card_id, result, mark, s1_result, s2_result, s1_mark, s2_mark').in('rapport_card_id', ids).order('id').range(a, b))
  const byCard = new Map<string, L[]>()
  for (const l of lines) byCard.set(l.rapport_card_id, [...(byCard.get(l.rapport_card_id) ?? []), l])
  // The values themselves, not per class: a subject can move to another class.
  const values = (rows: [number | null, string | null][]) => rows.filter(([r, m]) => r !== null || m)
    .map(([r, m]) => `${r === null ? '' : Number(r)}/${m ?? ''}`).sort().join(' ')
  return new Set(cards.filter(card => ([1, 2] as const).some(s => {
    const sem = semesters.find(x => x.student_id === card.student_id && x.semester === s)
    if (sem && sem.status !== 'published') return true
    const now = values((sem ? byCard.get(sem.id) ?? [] : []).map(l => [l.result, sem!.mode === 'mark' ? l.mark : null]))
    const copy = values((byCard.get(card.id) ?? []).map(l => s === 1 ? [l.s1_result, l.s1_mark] : [l.s2_result, l.s2_mark]))
    return now !== copy
  })).map(c => c.student_id))
}
