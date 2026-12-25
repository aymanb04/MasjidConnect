// "Nakijken" on Rapporten: what is still missing per class BEFORE the rapporten
// of a semester are made. The same parts findMissingParts (lib/rapport) names on
// a finished draft, plus the one it cannot see: exam scores that will not count
// because the class has no Examen part in its puntenverdeling.

import { getSupabase } from '@/lib/supabase/singleton'
import { readAll, semester2Start } from '@/lib/rapport'
import { countsInSemester, homeworkDate } from '@/lib/semester'
import type { GradeSource } from '@/lib/grading'

export interface ReadyInput {
  classes: { id: string; name: string; group: string; teachers: string[] }[]
  pupils: { class_id: string; student_id: string }[]
  categories: { id: string; class_id: string; name: string; source: GradeSource; weight: number }[]
  exams: { class_id: string; student_id: string }[]            // of this semester
  manual: { category_id: string; student_id: string }[]        // of this semester
  /** Pupils with a score of this semester in a class they are no longer in. */
  left?: { class_id: string; name: string }[]
}
export interface ClassToCheck {
  id: string; name: string; group: string; teachers: string[]
  /** Exam scores that would be left out of the rapport. */
  ignoredExams: number
  /** Parts without a score, with the number of pupils. all = nobody has one. where = its block on the Puntenlijst. */
  missing: { part: string; pupils: number; all: boolean; where: string }[]
  /** Names: they left the class, so these scores are not on their rapport. */
  left: string[]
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
      return without ? [{ part: k.name, pupils: without, all: without === pupils.length, where: k.source === 'examen' ? 'Examenresultaten' : 'Beoordelingen' }] : []
    })
    const left = Array.from(new Set((d.left ?? []).filter(l => l.class_id === c.id).map(l => l.name))).sort()
    return { ...c, missing, left, ignoredExams: hasExam ? 0 : pupils.filter(p => exam.has(key(c.id, p))).length }
  }).filter(c => c.ignoredExams || c.missing.length || c.left.length)
    .sort((a, b) => Number(b.ignoredExams > 0) - Number(a.ignoredExams > 0))
}

export async function loadClassesToCheck(tenantId: string, yearId: string, semester: 1 | 2): Promise<{ checked: number; classes: ClassToCheck[] }> {
  const supabase = getSupabase()
  const rows = await readAll<any>([tenantId], (ids, a, b) => supabase.from('classes')
    .select('id, name, groups(name)').in('tenant_id', ids).eq('school_year_id', yearId).eq('is_archived', false).order('name').order('id').range(a, b))
  const ids = rows.map(c => c.id as string)
  const [enrolled, links, categories, exams, allTests, allHomework, s2] = await Promise.all([
    readAll<{ class_id: string; student_id: string }>(ids, (c, a, b) => supabase.from('class_students')
      .select('class_id, student_id').in('class_id', c).order('id').range(a, b)),
    readAll<{ class_id: string; teacher_id: string }>(ids, (c, a, b) => supabase.from('class_teachers')
      .select('class_id, teacher_id').in('class_id', c).order('id').range(a, b)),
    readAll<ReadyInput['categories'][number]>(ids, (c, a, b) => supabase.from('grade_categories')
      .select('id, class_id, name, source, weight').in('class_id', c).order('sort_order').order('id').range(a, b)),
    readAll<{ class_id: string; student_id: string }>(ids, (c, a, b) => supabase.from('exam_scores')
      .select('class_id, student_id').in('class_id', c).eq('semester', semester).order('id').range(a, b)),
    readAll<{ id: string; class_id: string; test_date: string | null }>(ids, (c, a, b) => supabase.from('class_tests')
      .select('id, class_id, test_date').in('class_id', c).order('id').range(a, b)),
    readAll<{ id: string; class_id: string; due_date: string | null; created_at: string }>(ids, (c, a, b) => supabase.from('assignments')
      .select('id, class_id, due_date, created_at').in('class_id', c).eq('is_published', true).order('id').range(a, b)),
    semester2Start(yearId),
  ])
  const classOf = new Map([
    ...allTests.filter(t => countsInSemester(t.test_date, semester, s2)),
    ...allHomework.filter(h => countsInSemester(homeworkDate(h), semester, s2)),
  ].map(x => [x.id, x.class_id]))
  const [testScores, graded] = await Promise.all([
    readAll<{ test_id: string; student_id: string }>(allTests.map(t => t.id).filter(t => classOf.has(t)), (c, a, b) => supabase.from('test_scores')
      .select('test_id, student_id').in('test_id', c).order('id').range(a, b)),
    readAll<{ assignment_id: string; student_id: string }>(allHomework.map(h => h.id).filter(h => classOf.has(h)), (c, a, b) => supabase.from('submissions')
      .select('assignment_id, student_id').in('assignment_id', c).eq('status', 'graded').order('id').range(a, b)),
  ])
  const own = categories.filter(c => c.source === 'handmatig').map(c => c.id)
  const people = Array.from(new Set([...enrolled, ...exams, ...testScores, ...graded].map(e => e.student_id).concat(links.map(l => l.teacher_id))))
  const [manual, active] = await Promise.all([
    readAll<{ category_id: string; student_id: string }>(own, (c, a, b) => supabase.from('category_scores')
      .select('category_id, student_id').in('category_id', c).eq('semester', semester).order('id').range(a, b)),
    readAll<{ id: string; first_name: string | null; last_name: string | null }>(people, (c, a, b) => supabase.from('profiles')
      .select('id, first_name, last_name').in('id', c).eq('is_active', true).order('id').range(a, b)),
  ])
  const nameOf = new Map(active.map(p => [p.id, `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim()]))
  const inClass = new Set(enrolled.map(e => `${e.class_id}|${e.student_id}`)), catClass = new Map(categories.map(c => [c.id, c.class_id]))
  const left = [
    ...exams,
    ...testScores.map(t => ({ class_id: classOf.get(t.test_id)!, student_id: t.student_id })),
    ...graded.map(g => ({ class_id: classOf.get(g.assignment_id)!, student_id: g.student_id })),
    ...manual.map(m => ({ class_id: catClass.get(m.category_id)!, student_id: m.student_id })),
  ].filter(x => nameOf.has(x.student_id) && !inClass.has(`${x.class_id}|${x.student_id}`))
    .map(x => ({ class_id: x.class_id, name: nameOf.get(x.student_id)! }))
  const withPupils = new Set(enrolled.filter(e => nameOf.has(e.student_id)).map(e => e.class_id))
  const classes = rows.filter(c => withPupils.has(c.id) || left.some(l => l.class_id === c.id)).map(c => ({
    id: c.id, name: c.name, group: c.groups?.name ?? '',
    teachers: links.filter(l => l.class_id === c.id && nameOf.has(l.teacher_id)).map(l => nameOf.get(l.teacher_id)!),
  })).sort((a, b) => a.group.localeCompare(b.group, 'nl', { numeric: true }) || a.name.localeCompare(b.name, 'nl', { numeric: true }))
  return {
    checked: classes.length,
    classes: classesToCheck({ classes, pupils: enrolled.filter(e => nameOf.has(e.student_id)), categories, exams, manual, left }),
  }
}
