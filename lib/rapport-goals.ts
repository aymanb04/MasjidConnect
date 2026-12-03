// Rapport dagelijks werk (migration 58): a class's lesdoelen per semester, and
// one of the four marks per goal on a pupil's rapport. The one place the rules
// live on the app side; the database holds the same rules (58): a goal without
// a mark, an Onvoldoende without a comment, or a subject without its general
// comment blocks "Afronden" and publishing.

import { getSupabase } from '@/lib/supabase/singleton'
import { readAll, pupilClassesAndLevel, SkipError } from '@/lib/rapport'
import type { MarkKey } from '@/lib/rapport-marks'

export type RapportKind = 'cijfer' | 'doelen'

export const KIND_LABEL: Record<RapportKind, string> = {
  cijfer: 'Cijferrapport',
  doelen: 'Dagelijks werk',
}

export interface Goal { id: string; class_id: string; semester: 1 | 2; position: number; text: string }
export interface GoalMark {
  id: string; rapport_line_id: string; goal_id: string | null
  goal_text: string; goal_position: number; mark: MarkKey | null; comment: string | null
}

/** Only Onvoldoende needs a comment per goal (De Kroon, 2026-12-03). */
export function goalNeedsComment(mark: string | null | undefined): boolean {
  return mark === 'onvoldoende'
}

const filled = (s: string | null | undefined) => (s ?? '').trim().length > 0

/**
 * Why this subject can't be closed or published yet, or null when it can.
 * `goals` are the class's goals for the semester; `marks` the line's marks.
 */
export function goalLineProblem(goals: Goal[], marks: GoalMark[], comment: string | null): string | null {
  const byGoal = new Map(marks.filter(m => m.goal_id).map(m => [m.goal_id as string, m]))
  const open = goals.filter(g => !byGoal.get(g.id)?.mark).length
  const noComment = goals.filter(g => {
    const m = byGoal.get(g.id)
    return m && goalNeedsComment(m.mark) && !filled(m.comment)
  }).length
  const parts: string[] = []
  if (open) parts.push(`${open} ${open === 1 ? 'lesdoel' : 'lesdoelen'} zonder beoordeling`)
  if (noComment) parts.push(`${noComment}× Onvoldoende zonder commentaar`)
  if (!filled(comment)) parts.push('geen algemeen commentaar')
  return parts.length ? parts.join(', ') : null
}

/** The goals of these classes for one semester, in order. */
export async function loadGoals(classIds: string[], semester: 1 | 2): Promise<Goal[]> {
  if (!classIds.length) return []
  const rows = await readAll<Goal>(classIds, (ids, from, to) => getSupabase().from('rapport_goals')
    .select('id, class_id, semester, position, text').in('class_id', ids).eq('semester', semester)
    .order('position').order('created_at').order('id').range(from, to))
  return rows.sort((a, b) => a.position - b.position)
}

/** Every mark on these rapport lines. */
export async function loadGoalMarks(lineIds: string[]): Promise<GoalMark[]> {
  if (!lineIds.length) return []
  return readAll<GoalMark>(lineIds, (ids, from, to) => getSupabase().from('rapport_goal_marks')
    .select('id, rapport_line_id, goal_id, goal_text, goal_position, mark, comment')
    .in('rapport_line_id', ids).order('id').range(from, to))
}

/**
 * What a rapport shows for one subject. A draft shows the class's goals as they
 * are now; a published rapport shows the copy taken when it was marked (a goal
 * edited or deleted later does not change it).
 */
export function goalsForLine(
  status: 'draft' | 'published', classGoals: Goal[], marks: GoalMark[],
): { text: string; mark: MarkKey | null; comment: string }[] {
  if (status === 'published') {
    return [...marks].sort((a, b) => a.goal_position - b.goal_position)
      .map(m => ({ text: m.goal_text, mark: m.mark, comment: m.comment ?? '' }))
  }
  const byGoal = new Map(marks.filter(m => m.goal_id).map(m => [m.goal_id as string, m]))
  return classGoals.map(g => {
    const m = byGoal.get(g.id)
    return { text: g.text, mark: m?.mark ?? null, comment: m?.comment ?? '' }
  })
}

/** Split pasted text into goals: one per line, list markers and numbers removed. */
export function parseGoalList(text: string): string[] {
  return text.split(/\r?\n/)
    .map(l => l.replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, '').trim())
    .filter(Boolean)
    .map(l => l.slice(0, 300))
}

/**
 * The subjects on a pupil's dagelijks werk rapport: their classes this year
 * that have lesdoelen in this semester. Throws SkipError when there are none.
 */
export async function computeDoelenLines(
  studentId: string, yearId: string, semester: 1 | 2,
): Promise<{ level: string; lines: { class_id: string; subject_snapshot: string; result: null }[] }> {
  const { level, classes } = await pupilClassesAndLevel(studentId, yearId)
  const goals = await loadGoals(classes.map(c => c.id), semester)
  const withGoals = new Set(goals.map(g => g.class_id))
  const lines = classes.filter(c => withGoals.has(c.id))
    .map(c => ({ class_id: c.id, subject_snapshot: c.name, result: null }))
  if (!lines.length) throw new SkipError('heeft geen vak met lesdoelen')
  return { level, lines }
}
