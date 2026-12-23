// "Nakijken" on Rapporten: what is still missing per class BEFORE the rapporten
// of a semester are made. The same parts findMissingParts (lib/rapport) names on
// a finished draft, plus the one it cannot see: exam scores that will not count
// because the class has no Examen part in its puntenverdeling.

import { getSupabase } from '@/lib/supabase/singleton'
import { readAll } from '@/lib/rapport'
import type { GradeSource } from '@/lib/grading'

export interface ReadyInput {
  classes: { id: string; name: string; group: string; teachers: string[] }[]
  pupils: { class_id: string; student_id: string }[]
  categories: { id: string; class_id: string; name: string; source: GradeSource; weight: number }[]
  exams: { class_id: string; student_id: string }[]            // of this semester
  manual: { category_id: string; student_id: string }[]        // of this semester
}
export interface ClassToCheck {
  id: string; name: string; group: string; teachers: string[]
  /** Exam scores that would be left out of the rapport. */
  ignoredExams: number
  /** Parts without a score, with the number of pupils. all = nobody has one. */
  missing: { part: string; pupils: number; all: boolean }[]
}

/** Classes that need a look, those with ignored exams first. Pure: tested on its own. */
export function classesToCheck(d: ReadyInput): ClassToCheck[] {
  const key = (a: string, b: string) => `${a}|${b}`
  const exam = new Set(d.exams.map(e => key(e.class_id, e.student_id)))
  const manual = new Set(d.manual.map(m => key(m.category_id, m.student_id)))
  return d.classes.map(c => {
    const pupils = Array.from(new Set(d.pupils.filter(p => p.class_id === c.id).map(p => p.student_id)))
    // A part of 0% is left out of every rapport, so it neither counts nor is missing.
    const cats = d.categories.filter(k => k.class_id === c.id && Number(k.weight) > 0)
    const hasExam = cats.some(k => k.source === 'examen')
    const missing = cats.flatMap(k => {
      if (k.source !== 'examen' && k.source !== 'handmatig') return []
      const without = pupils.filter(p => !(k.source === 'examen' ? exam.has(key(c.id, p)) : manual.has(key(k.id, p)))).length
      return without ? [{ part: k.name, pupils: without, all: without === pupils.length }] : []
    })
    return { ...c, missing, ignoredExams: hasExam ? 0 : pupils.filter(p => exam.has(key(c.id, p))).length }
  }).filter(c => c.ignoredExams || c.missing.length)
    .sort((a, b) => Number(b.ignoredExams > 0) - Number(a.ignoredExams > 0))
}

export async function loadClassesToCheck(tenantId: string, yearId: string, semester: 1 | 2): Promise<{ checked: number; classes: ClassToCheck[] }> {
  const supabase = getSupabase()
  const rows = await readAll<any>([tenantId], (ids, a, b) => supabase.from('classes')
    .select('id, name, groups(name)').in('tenant_id', ids).eq('school_year_id', yearId).eq('is_archived', false).order('name').order('id').range(a, b))
  const ids = rows.map(c => c.id as string)
  const [enrolled, links, categories, exams] = await Promise.all([
    readAll<{ class_id: string; student_id: string }>(ids, (c, a, b) => supabase.from('class_students')
      .select('class_id, student_id').in('class_id', c).order('id').range(a, b)),
    readAll<{ class_id: string; teacher_id: string }>(ids, (c, a, b) => supabase.from('class_teachers')
      .select('class_id, teacher_id').in('class_id', c).order('id').range(a, b)),
    readAll<ReadyInput['categories'][number]>(ids, (c, a, b) => supabase.from('grade_categories')
      .select('id, class_id, name, source, weight').in('class_id', c).order('sort_order').order('id').range(a, b)),
    readAll<{ class_id: string; student_id: string }>(ids, (c, a, b) => supabase.from('exam_scores')
      .select('class_id, student_id').in('class_id', c).eq('semester', semester).order('id').range(a, b)),
  ])
  const own = categories.filter(c => c.source === 'handmatig').map(c => c.id)
  const people = Array.from(new Set([...enrolled.map(e => e.student_id), ...links.map(l => l.teacher_id)]))
  const [manual, active] = await Promise.all([
    readAll<{ category_id: string; student_id: string }>(own, (c, a, b) => supabase.from('category_scores')
      .select('category_id, student_id').in('category_id', c).eq('semester', semester).order('id').range(a, b)),
    readAll<{ id: string; first_name: string | null; last_name: string | null }>(people, (c, a, b) => supabase.from('profiles')
      .select('id, first_name, last_name').in('id', c).eq('is_active', true).order('id').range(a, b)),
  ])
  const nameOf = new Map(active.map(p => [p.id, `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim()]))
  const withPupils = new Set(enrolled.filter(e => nameOf.has(e.student_id)).map(e => e.class_id))
  const classes = rows.filter(c => withPupils.has(c.id)).map(c => ({
    id: c.id, name: c.name, group: c.groups?.name ?? '',
    teachers: links.filter(l => l.class_id === c.id && nameOf.has(l.teacher_id)).map(l => nameOf.get(l.teacher_id)!),
  })).sort((a, b) => a.group.localeCompare(b.group, 'nl', { numeric: true }) || a.name.localeCompare(b.name, 'nl', { numeric: true }))
  return {
    checked: classes.length,
    classes: classesToCheck({ classes, pupils: enrolled.filter(e => nameOf.has(e.student_id)), categories, exams, manual }),
  }
}
