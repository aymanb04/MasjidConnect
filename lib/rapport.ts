// What goes on a pupil's rapport: one line per class they are in this school
// year, each with its score worked out by lib/grading. Used both to generate a
// card and to recalculate a draft, so the two can never disagree.
//
// A card's scores are a snapshot. Before recalculation existed, a card made in
// September (De Kroon had two) kept its empty scores for good, and "genereer
// voor alle leerlingen zonder rapport" skipped it in January.

import { getSupabase } from '@/lib/supabase/singleton'
import { computeResult } from '@/lib/grading'
import { countsInSemester, homeworkDate } from '@/lib/semester'

// A pupil who simply has nothing to report on (no classes this year). Not an error.
export class SkipError extends Error {}

export interface RapportLineDraft {
  class_id: string
  subject_snapshot: string
  result: number | null
}

// Every read must succeed. A failed read used to come back as "no rows", so
// the card was saved with that subject's score missing and nobody was told.
const must = <T,>(r: { data: T | null; error: any }, what: string): T => {
  if (r.error) throw new Error(`${what} laden mislukt: ${r.error.message}`)
  return (r.data ?? []) as T
}

/**
 * The pupil's classes this school year and the level printed on the rapport.
 * Shared by the score rapport and the dagelijks werk rapport (lib/rapport-goals).
 */
export async function pupilClassesAndLevel(
  studentId: string, yearId: string,
): Promise<{ level: string; classes: { id: string; name: string; group_id: string | null }[] }> {
  const supabase = getSupabase()
  const cs = must<any[]>(await supabase.from('class_students').select('class_id').eq('student_id', studentId), 'klassen')
  const enrolled = cs.map((r: any) => r.class_id)
  if (!enrolled.length) throw new SkipError('zit in geen enkele klas')

  const classes = must<any[]>(await supabase.from('classes')
    .select('id, name, group_id').in('id', enrolled).eq('school_year_id', yearId).eq('is_archived', false), 'klassen')
  if (!classes.length) throw new SkipError('heeft geen klassen dit schooljaar')

  // Every group the pupil has a class in, e.g. "Groep 1 / Groep 2". Picking one
  // was a guess (the app records no "main" group) and printed a wrong level for
  // a pupil who takes a subject in another group.
  let level = ''
  const groupIds = Array.from(new Set(classes.map((c: any) => c.group_id).filter(Boolean)))
  if (groupIds.length) {
    const g = must<any[]>(await supabase.from('groups').select('id, name').in('id', groupIds as string[]), 'groep')
    level = g.map((x: any) => String(x.name ?? '')).filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'nl', { numeric: true })).join(' / ')
  }
  return { level, classes }
}

/** The day semester 2 starts in this school year, or null when the school has not set it. */
export async function semester2Start(yearId: string): Promise<string | null> {
  const { data, error } = await getSupabase().from('school_years').select('semester2_start').eq('id', yearId).maybeSingle()
  if (error) throw new Error(`schooljaar laden mislukt: ${error.message}`)
  return data?.semester2_start ?? null
}

export async function computeRapportLines(
  studentId: string, yearId: string, semester: 1 | 2,
): Promise<{ level: string; lines: RapportLineDraft[] }> {
  const supabase = getSupabase()
  const none = { data: [] as any[], error: null }
  const { level, classes } = await pupilClassesAndLevel(studentId, yearId)
  const classIds = classes.map(c => c.id)

  // Only the work of this semester, once the school has set when semester 2 starts.
  const s2 = await semester2Start(yearId)
  const assignList = must<any[]>(await supabase.from('assignments')
    .select('id, class_id, max_score, due_date, created_at').in('class_id', classIds).eq('is_published', true), 'huiswerk')
    .filter((a: any) => countsInSemester(homeworkDate(a), semester, s2))
  const subList = must<any[]>(assignList.length
    ? await supabase.from('submissions').select('id, assignment_id').eq('student_id', studentId).in('assignment_id', assignList.map((a: any) => a.id))
    : none, 'inzendingen')
  const fbList = must<any[]>(subList.length
    ? await supabase.from('submission_feedback').select('submission_id, score').in('submission_id', subList.map((s: any) => s.id))
    : none, 'huiswerkpunten')
  const testList = must<any[]>(await supabase.from('class_tests').select('id, class_id, max_score, test_date').in('class_id', classIds), 'toetsen')
    .filter((t: any) => countsInSemester(t.test_date, semester, s2))
  const tsList = must<any[]>(testList.length
    ? await supabase.from('test_scores').select('test_id, score').eq('student_id', studentId).in('test_id', testList.map((t: any) => t.id))
    : none, 'toetspunten')

  // Weighting, if this class has one. A class without categories keeps the
  // old pooled average -- see lib/grading.ts.
  const catList = must<any[]>(await supabase.from('grade_categories')
    .select('id, class_id, name, source, weight, sort_order').in('class_id', classIds).order('sort_order'), 'puntenverdeling')
  const csList = must<any[]>(catList.length
    ? await supabase.from('category_scores').select('category_id, score, max_score')
        .eq('student_id', studentId).eq('semester', semester).in('category_id', catList.map((c: any) => c.id))
    : none, 'punten per onderdeel')
  // Exams were never part of the old average; a weighted class can now count them.
  const examList = must<any[]>(await supabase.from('exam_scores')
    .select('class_id, score, max_score')
    .eq('student_id', studentId).eq('semester', semester).in('class_id', classIds), 'examens')

  function avgForClass(cid: string): number | null {
    let hwEarned = 0, hwMax = 0
    for (const a of assignList.filter((x: any) => x.class_id === cid)) {
      const sub = subList.find((s: any) => s.assignment_id === a.id)
      if (!sub || !a.max_score) continue
      const fb = fbList.find((f: any) => f.submission_id === sub.id)
      if (!fb || fb.score === null || fb.score === undefined) continue
      hwEarned += Number(fb.score); hwMax += Number(a.max_score)
    }
    let tEarned = 0, tMax = 0
    for (const t of testList.filter((x: any) => x.class_id === cid)) {
      const ts = tsList.find((x: any) => x.test_id === t.id)
      if (!ts || !t.max_score) continue
      tEarned += Number(ts.score); tMax += Number(t.max_score)
    }
    const ex = examList.find((e: any) => e.class_id === cid)
    const mine = catList.filter((c: any) => c.class_id === cid)

    return computeResult(mine, {
      huiswerk: hwMax > 0 ? { earned: hwEarned, max: hwMax } : null,
      toetsen:  tMax  > 0 ? { earned: tEarned,  max: tMax  } : null,
      examen:   ex ? { earned: Number(ex.score), max: Number(ex.max_score) } : null,
      handmatig: Object.fromEntries(mine.map((c: any) => {
        const cs = csList.find((x: any) => x.category_id === c.id)
        return [c.id, cs ? { earned: Number(cs.score), max: Number(cs.max_score) } : null]
      })),
    }).result
  }

  return {
    level,
    lines: classes.map((c: any) => ({ class_id: c.id, subject_snapshot: c.name, result: avgForClass(c.id) })),
  }
}

/**
 * Bring a DRAFT card up to date with the gradebook: every score is worked out
 * again, a class the pupil joined since gets a line, and a class they left loses
 * its line unless a teacher already wrote a comment on it or chose a mark. Comments are never
 * touched. A score typed in by hand IS overwritten -- callers must say so.
 * An eindrapport is worked out again from the two semester rapports.
 */
export async function recalculateCard(
  card: { id: string; student_id: string; school_year_id: string; semester: 1 | 2; status: string; kind?: string },
): Promise<{ updated: number; added: number; removed: number }> {
  // RLS lets an admin edit lines on a published card too; a family may already
  // have read it, so never change one behind their back.
  if (card.status !== 'draft') throw new Error('dit rapport is al gepubliceerd')
  const supabase = getSupabase()
  const { level, lines } = card.kind === 'eind'
    ? await (await import('@/lib/rapport-year')).computeYearLines(card.student_id, card.school_year_id)
    : await computeRapportLines(card.student_id, card.school_year_id, card.semester)

  // The caller's status can be old: someone else may have published it since.
  const { data: now, error: nowErr } = await supabase.from('rapport_cards').select('status').eq('id', card.id).maybeSingle()
  if (nowErr) throw new Error(`rapport nakijken mislukt: ${nowErr.message}`)
  if (now?.status !== 'draft') throw new Error(now ? 'dit rapport is al gepubliceerd' : 'dit rapport bestaat niet meer')

  const { data: existing, error: exErr } = await supabase.from('rapport_lines')
    .select('id, class_id, comment, mark').eq('rapport_card_id', card.id)
  if (exErr) throw new Error(`vakken laden mislukt: ${exErr.message}`)

  const have = new Map((existing ?? []).map((l: any) => [l.class_id, l]))
  const want = new Set(lines.map(l => l.class_id))
  let updated = 0, added = 0, removed = 0

  for (const l of lines) {
    const old = have.get(l.class_id)
    if (old) {
      const { class_id: _same, ...values } = l
      const { error } = await supabase.from('rapport_lines').update(values).eq('id', old.id)
      if (error) throw new Error(`score bijwerken mislukt: ${error.message}`)
      updated++
    } else {
      const { error } = await supabase.from('rapport_lines')
        .insert({ ...l, rapport_card_id: card.id, comment: '' })
      if (error) throw new Error(`vak toevoegen mislukt: ${error.message}`)
      added++
    }
  }
  for (const old of existing ?? []) {
    if (want.has(old.class_id) || old.mark || (old.comment ?? '').trim()) continue
    const { error } = await supabase.from('rapport_lines').delete().eq('id', old.id)
    if (error) throw new Error(`vak verwijderen mislukt: ${error.message}`)
    removed++
  }

  const { error: cErr } = await supabase.from('rapport_cards').update({ level_snapshot: level }).eq('id', card.id)
  if (cErr) throw new Error(`niveau bijwerken mislukt: ${cErr.message}`)
  return { updated, added, removed }
}

/**
 * After a class got another name or group: put the new subject name and level
 * on the DRAFT rapports (both kinds) of its pupils. Scores, marks and comments
 * are not touched, and a published rapport keeps what the family has read.
 */
export async function refreshDraftLabels(
  cls: { id: string; name: string; school_year_id: string },
): Promise<void> {
  const supabase = getSupabase()
  const check = (error: any, what: string) => { if (error) throw new Error(`${what} mislukt: ${error.message}`) }

  // Subject name: every draft with a line for this class, also of a pupil who left it.
  const lines = await readAll<{ id: string; rapport_card_id: string; subject_snapshot: string | null }>([cls.id],
    (ids, from, to) => supabase.from('rapport_lines').select('id, rapport_card_id, subject_snapshot')
      .in('class_id', ids).order('id').range(from, to))
  const lineCards = await readAll<{ id: string }>(Array.from(new Set(lines.map(l => l.rapport_card_id))),
    (ids, from, to) => supabase.from('rapport_cards').select('id').in('id', ids).eq('status', 'draft').order('id').range(from, to))
  const draft = new Set(lineCards.map(c => c.id))
  const stale = lines.filter(l => draft.has(l.rapport_card_id) && l.subject_snapshot !== cls.name).map(l => l.id)
  for (let i = 0; i < stale.length; i += CHUNK) {
    const { error } = await supabase.from('rapport_lines').update({ subject_snapshot: cls.name }).in('id', stale.slice(i, i + CHUNK))
    check(error, 'vaknaam bijwerken')
  }

  // Level: every draft this year of a pupil who is in the class now.
  const pupils = await readAll<{ student_id: string }>([cls.id], (ids, from, to) =>
    supabase.from('class_students').select('student_id').in('class_id', ids).order('student_id').range(from, to))
  const cards = await readAll<{ id: string; student_id: string; level_snapshot: string | null }>(
    pupils.map(p => p.student_id), (ids, from, to) => supabase.from('rapport_cards')
      .select('id, student_id, level_snapshot').in('student_id', ids)
      .eq('school_year_id', cls.school_year_id).eq('status', 'draft').order('id').range(from, to))
  for (const studentId of Array.from(new Set(cards.map(c => c.student_id)))) {
    const { level } = await pupilClassesAndLevel(studentId, cls.school_year_id)
    const ids = cards.filter(c => c.student_id === studentId && (c.level_snapshot ?? '') !== level).map(c => c.id)
    if (!ids.length) continue
    const { error } = await supabase.from('rapport_cards').update({ level_snapshot: level }).in('id', ids).eq('status', 'draft')
    check(error, 'niveau bijwerken')
  }
}

// ---- which parts of a weighted score are still missing ---------------------

/** `missing`: names of the puntenverdeling parts without data; `hasScore`: the line has a result. */
export interface MissingParts { missing: string[]; hasScore: boolean }

const CHUNK = 200     // ids per .in(): a few hundred still fits a URL, more may not
const PAGE = 1000     // PostgREST returns at most this many rows per request

export async function readAll<T>(
  ids: string[],
  q: (chunk: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK)
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await q(chunk, from, from + PAGE - 1)
      if (error) throw new Error(error.message)
      out.push(...(data ?? []))
      if (!data || data.length < PAGE) break
    }
  }
  return out
}

/**
 * For each card and subject: the parts of the class's puntenverdeling that have
 * no data yet for this pupil (e.g. ["Examen"]). A weighted score with a missing
 * part is worked out from the parts that ARE there (lib/grading computeWeighted),
 * so it looks final while it isn't. Classes without a puntenverdeling are left
 * out: their score is the plain average and has no parts.
 *
 * Mirrors computeRapportLines: homework counts once a published assignment with
 * a maximum has a score, a test once a test with a maximum has a score (both
 * only for work of the card's semester, see lib/semester), the exam and a handmatig part per semester, once the teacher filled them in.
 *
 * `onlyClasses`: restrict to these classes (a teacher may only read the scores of
 * classes they teach; anything else would show as "missing").
 */
export async function findMissingParts(
  cards: { id: string; student_id: string; school_year_id: string; semester: 1 | 2 }[],
  onlyClasses?: Set<string>,
): Promise<Map<string, Map<string, MissingParts>>> {
  const supabase = getSupabase()
  const result = new Map<string, Map<string, MissingParts>>()
  if (!cards.length) return result

  const lines = await readAll<any>(cards.map(c => c.id), (ids, from, to) =>
    supabase.from('rapport_lines').select('id, rapport_card_id, class_id, result').in('rapport_card_id', ids).order('id').range(from, to))
  const relevant = lines.filter(l => !onlyClasses || onlyClasses.has(l.class_id))
  const classIds = Array.from(new Set(relevant.map(l => l.class_id as string)))
  if (!classIds.length) return result

  const cats = (await readAll<any>(classIds, (ids, from, to) =>
    supabase.from('grade_categories').select('id, class_id, name, source, weight').in('class_id', ids).order('id').range(from, to)))
    .filter(c => Number(c.weight) > 0)
  if (!cats.length) return result
  const weighted = Array.from(new Set(cats.map(c => c.class_id as string)))
  const bySource = (s: string) => Array.from(new Set(cats.filter(c => c.source === s).map(c => c.class_id as string)))

  const have = new Set<string>()   // "source|student|class|semester" or "handmatig|student|category|semester"
  // Homework and tests count per semester too, once the school has set the start of semester 2.
  const s2 = new Map<string, string | null>()
  for (const y of Array.from(new Set(cards.map(c => c.school_year_id)))) s2.set(y, await semester2Start(y))
  // Cards on one screen are of one school year; with more, the class decides.
  const classYear = s2.size > 1
    ? new Map((await readAll<any>(classIds, (ids, from, to) =>
        supabase.from('classes').select('id, school_year_id').in('id', ids).order('id').range(from, to))).map(c => [c.id, c.school_year_id]))
    : null
  const startFor = (classId: string) => s2.get(classYear?.get(classId) ?? cards[0].school_year_id) ?? null
  const markHave = (source: string, studentId: string, classId: string, date: string | null) => {
    for (const sem of [1, 2] as const) {
      if (countsInSemester(date, sem, startFor(classId))) have.add(`${source}|${studentId}|${classId}|${sem}`)
    }
  }

  const hwClasses = bySource('huiswerk')
  if (hwClasses.length) {
    const asg = (await readAll<any>(hwClasses, (ids, from, to) =>
      supabase.from('assignments').select('id, class_id, max_score, due_date, created_at').in('class_id', ids).eq('is_published', true).order('id').range(from, to)))
      .filter(a => a.max_score)
    const asgById = new Map(asg.map(a => [a.id, a]))
    const subs = await readAll<any>(asg.map(a => a.id), (ids, from, to) =>
      supabase.from('submissions').select('id, assignment_id, student_id').in('assignment_id', ids).order('id').range(from, to))
    const subById = new Map(subs.map(s => [s.id, s]))
    const fb = await readAll<any>(subs.map(s => s.id), (ids, from, to) =>
      supabase.from('submission_feedback').select('submission_id, score').in('submission_id', ids).order('id').range(from, to))
    for (const f of fb) {
      if (f.score === null || f.score === undefined) continue
      const s = subById.get(f.submission_id)
      const a = s && asgById.get(s.assignment_id)
      if (a) markHave('huiswerk', s.student_id, a.class_id, homeworkDate(a))
    }
  }

  const testClasses = bySource('toetsen')
  if (testClasses.length) {
    const tests = (await readAll<any>(testClasses, (ids, from, to) =>
      supabase.from('class_tests').select('id, class_id, max_score, test_date').in('class_id', ids).order('id').range(from, to)))
      .filter(t => t.max_score)
    const testById = new Map(tests.map(t => [t.id, t]))
    const ts = await readAll<any>(tests.map(t => t.id), (ids, from, to) =>
      supabase.from('test_scores').select('test_id, student_id').in('test_id', ids).order('id').range(from, to))
    for (const t of ts) {
      const test = testById.get(t.test_id)
      if (test) markHave('toetsen', t.student_id, test.class_id, test.test_date)
    }
  }

  const examClasses = bySource('examen')
  if (examClasses.length) {
    const ex = await readAll<any>(examClasses, (ids, from, to) =>
      supabase.from('exam_scores').select('class_id, student_id, semester').in('class_id', ids).order('id').range(from, to))
    for (const e of ex) have.add(`examen|${e.student_id}|${e.class_id}|${e.semester}`)
  }

  const manual = cats.filter(c => c.source === 'handmatig')
  if (manual.length) {
    const cs = await readAll<any>(manual.map(c => c.id), (ids, from, to) =>
      supabase.from('category_scores').select('category_id, student_id, semester').in('category_id', ids).order('id').range(from, to))
    for (const x of cs) have.add(`handmatig|${x.student_id}|${x.category_id}|${x.semester}`)
  }

  const cardById = new Map(cards.map(c => [c.id, c]))
  for (const l of relevant) {
    if (!weighted.includes(l.class_id)) continue
    const card = cardById.get(l.rapport_card_id)
    if (!card) continue
    const missing = cats.filter(c => c.class_id === l.class_id).filter(c =>
      c.source === 'handmatig' ? !have.has(`handmatig|${card.student_id}|${c.id}|${card.semester}`)
      : !have.has(`${c.source}|${card.student_id}|${c.class_id}|${card.semester}`),
    ).map(c => String(c.name))
    if (!missing.length) continue
    if (!result.has(card.id)) result.set(card.id, new Map())
    result.get(card.id)!.set(l.class_id, { missing, hasScore: l.result !== null && l.result !== undefined })
  }
  return result
}

/** Cards that will print a score worked out without one of its parts. */
export function countIncompleteCards(found: Map<string, Map<string, MissingParts>>): number {
  let n = 0
  for (const perClass of Array.from(found.values())) if (Array.from(perClass.values()).some(p => p.hasScore)) n++
  return n
}

/**
 * Card id → subjects whose stored score is not what the gradebook gives now: a
 * score came in after "Scores bijwerken", or someone typed another score on the
 * rapport. Only callers who may read all these classes (an admin) can ask this.
 */
export async function outdatedScores(
  cards: { id: string; student_id: string; school_year_id: string; semester: 1 | 2 }[],
  onProgress?: (done: number) => void,
): Promise<Map<string, string[]>> {
  const lines = await readAll<{ rapport_card_id: string; class_id: string; result: number | null }>(cards.map(c => c.id), (ids, from, to) =>
    getSupabase().from('rapport_lines').select('rapport_card_id, class_id, result').in('rapport_card_id', ids).order('id').range(from, to))
  const found = new Map<string, string[]>()
  const todo = [...cards]
  let done = 0
  // One pupil is about ten small reads; five pupils at a time keeps a whole school short.
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let card = todo.shift(); card; card = todo.shift()) {
      let now: RapportLineDraft[] = []
      try { now = (await computeRapportLines(card.student_id, card.school_year_id, card.semester)).lines }
      catch (e) { if (!(e instanceof SkipError)) { todo.length = 0; throw e } }   // SkipError: no classes any more, nothing to compare with
      const id = card.id
      const other = now.filter(n => {
        const l = lines.find(x => x.rapport_card_id === id && x.class_id === n.class_id)
        const a = n.result === null ? null : Number(n.result), b = l?.result === null || l?.result === undefined ? null : Number(l.result)
        return a === null || b === null ? a !== b : Math.abs(a - b) > 0.051
      }).map(n => n.subject_snapshot)
      if (other.length) found.set(id, other)
      onProgress?.(++done)
    }
  }))
  return found
}
