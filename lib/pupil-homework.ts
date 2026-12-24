import { getSupabase } from '@/lib/supabase/singleton'
import { homeworkSection, isHandedIn, type HomeworkSection } from '@/lib/utils'

/** A pupil's published homework, and their handed-in work by assignment id. */
export type PupilHomework = { assignments: any[]; submissions: Record<string, any> }

/** Only work that really arrived: a hand-in that broke off leaves the homework open. */
export function handedInByAssignment(subs: any[] | null | undefined): Record<string, any> {
  const map: Record<string, any> = {}
  subs?.forEach((s: any) => { if (isHandedIn(s)) map[s.assignment_id] = s })
  return map
}

/** The homework of all the pupil's classes. RLS leaves out drafts and tasks meant for other pupils. */
export async function loadPupilHomework(studentId: string): Promise<{ data: PupilHomework; error: unknown }> {
  const supabase = getSupabase()
  const empty: PupilHomework = { assignments: [], submissions: {} }
  const { data: enr, error: enrErr } = await supabase.from('class_students').select('class_id').eq('student_id', studentId)
  if (enrErr) return { data: empty, error: enrErr }
  if (!enr?.length) return { data: empty, error: null }

  const { data: assignments, error: aErr } = await supabase.from('assignments').select('*, classes(name, color, groups(name), school_years(name))').in('class_id', enr.map((e: any) => e.class_id)).eq('is_published', true).order('due_date', { ascending: true })
  if (aErr) return { data: empty, error: aErr }
  if (!assignments?.length) return { data: empty, error: null }

  const { data: subs, error: subsErr } = await supabase.from('submissions').select('*, submission_files(id)').eq('student_id', studentId).in('assignment_id', assignments.map((a: any) => a.id))
  if (subsErr) return { data: empty, error: subsErr }
  return { data: { assignments, submissions: handedInByAssignment(subs) }, error: null }
}

/** The one order for every pupil screen: what is due next first, then the latest missed and past work. */
export function groupPupilHomework({ assignments, submissions }: PupilHomework): Record<HomeworkSection, any[]> {
  const sections: Record<HomeworkSection, any[]> = { todo: [], missed: [], past: [] }
  assignments.forEach(a => sections[homeworkSection(a, !!submissions[a.id])].push(a))
  const time = (d: string) => new Date(d).getTime()
  const newestFirst = (x: any, y: any) => time(y.due_date ?? y.created_at) - time(x.due_date ?? x.created_at)
  sections.todo.sort((x, y) => x.due_date && y.due_date ? time(x.due_date) - time(y.due_date) : x.due_date ? -1 : y.due_date ? 1 : 0)
  sections.missed.sort(newestFirst)
  sections.past.sort(newestFirst)
  return sections
}
