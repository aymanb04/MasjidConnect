// Fetches what computeWeek() needs, as the signed-in admin (RLS applies).
// Throws on any error: half the data would raise false alarms.

import { addDays, subDays } from 'date-fns'
import { getSupabase } from '@/lib/supabase/singleton'
import { readAll } from '@/lib/rapport'
import { computeWeek, dayKey, previousSessions, type WeekInput, type WeekResult } from '@/lib/weekly-overview'

const LOOK_BACK_DAYS = 60   // how far back the lesson before this week may lie

type Person = { id: string; first_name: string | null; last_name: string | null }
const fullName = (p: Person) => `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim()

/** null = the school has no active school year. */
export async function loadWeek(tenantId: string, weekStart: Date): Promise<WeekResult | null> {
  const supabase = getSupabase()
  const from = dayKey(weekStart)
  const to = dayKey(addDays(weekStart, 6))
  // Timestamps: local midnight to local midnight.
  const fromTs = weekStart.toISOString()
  const toTs = addDays(weekStart, 7).toISOString()

  const { data: year, error: yearErr } = await supabase.from('school_years')
    .select('id').eq('tenant_id', tenantId).eq('is_active', true).maybeSingle()
  if (yearErr) throw yearErr
  if (!year) return null

  const classes = await readAll<WeekInput['classes'][number]>([tenantId], (ids, a, b) => supabase.from('classes')
    .select('id, name, group_id, created_at').in('tenant_id', ids).eq('school_year_id', year.id).eq('is_archived', false)
    .order('id').range(a, b))
  const classIds = classes.map(c => c.id)

  const [groups, classTeachers, classStudents, rooster, closures, sessions, homework, noteRows] = await Promise.all([
    readAll<{ id: string; name: string }>([tenantId], (ids, a, b) => supabase.from('groups')
      .select('id, name').in('tenant_id', ids).order('id').range(a, b)),
    readAll<{ class_id: string; teacher_id: string }>(classIds, (ids, a, b) => supabase.from('class_teachers')
      .select('class_id, teacher_id').in('class_id', ids).order('class_id').order('teacher_id').range(a, b)),
    readAll<{ class_id: string; student_id: string }>(classIds, (ids, a, b) => supabase.from('class_students')
      .select('class_id, student_id').in('class_id', ids).order('class_id').order('student_id').range(a, b)),
    readAll<WeekInput['rooster'][number]>(classIds, (ids, a, b) => supabase.from('class_sessions')
      .select('class_id, day_of_week, end_time').in('class_id', ids).order('id').range(a, b)),
    readAll<WeekInput['closures'][number]>([tenantId], (ids, a, b) => supabase.from('calendar_events')
      .select('starts_on, ends_on, audience, group_id').in('tenant_id', ids).eq('is_closure', true)
      .lte('starts_on', to).gte('ends_on', from).order('id').range(a, b)),
    readAll<WeekInput['sessions'][number]>(classIds, (ids, a, b) => supabase.from('attendance_sessions')
      .select('id, class_id, session_date, attendance_records!inner(id)').in('class_id', ids)   // a list without marks is not taken
      .limit(1, { referencedTable: 'attendance_records' })
      .gte('session_date', dayKey(subDays(weekStart, LOOK_BACK_DAYS))).lte('session_date', to).order('id').range(a, b)),
    readAll<{ class_id: string }>(classIds, (ids, a, b) => supabase.from('assignments')
      .select('class_id').in('class_id', ids).eq('is_published', true)
      .gte('created_at', fromTs).lt('created_at', toTs).order('id').range(a, b)),
    readAll<{ id: string; student_id: string; author_id: string; body: string; created_at: string; visible_to_student: boolean }>(
      [tenantId], (ids, a, b) => supabase.from('student_notes')
        .select('id, student_id, author_id, body, created_at, visible_to_student').in('tenant_id', ids)
        .gte('created_at', fromTs).lt('created_at', toTs).order('created_at', { ascending: false }).order('id').range(a, b)),
  ])

  // This week's lessons, and the lesson before each of them.
  const prev = previousSessions(sessions)
  const weekIds = sessions.filter(s => s.session_date >= from).map(s => s.id)
  const sessionIds = Array.from(new Set([...weekIds, ...weekIds.map(id => prev.get(id)).filter((x): x is string => !!x)]))
  const records = await readAll<WeekInput['records'][number]>(sessionIds, (ids, a, b) => supabase.from('attendance_records')
    .select('session_id, student_id, status').in('session_id', ids).order('id').range(a, b))

  const readPeople = (ids: string[], activeOnly: boolean) => readAll<Person>(Array.from(new Set(ids)), (chunk, a, b) => {
    const q = supabase.from('profiles').select('id, first_name, last_name').in('id', chunk)
    return (activeOnly ? q.eq('is_active', true) : q).order('id').range(a, b)
  })
  const [pupils, people] = await Promise.all([
    readPeople([...classStudents.map(r => r.student_id), ...records.filter(r => r.status === 'absent').map(r => r.student_id)], true),
    readPeople([...classTeachers.map(t => t.teacher_id), ...noteRows.flatMap(n => [n.student_id, n.author_id])], false),
  ])
  const pupilNames = new Map(pupils.map(p => [p.id, fullName(p)]))
  const names = new Map(people.map(p => [p.id, fullName(p)]))

  return computeWeek({
    classes, groups, rooster, closures, sessions, records, homework, pupilNames,
    teachers: classTeachers.map(t => ({ class_id: t.class_id, name: names.get(t.teacher_id) ?? '' })).filter(t => t.name),
    classesWithPupils: new Set(classStudents.filter(r => pupilNames.has(r.student_id)).map(r => r.class_id)),
    notes: noteRows.map(n => ({
      id: n.id, student_id: n.student_id, body: n.body, created_at: n.created_at, visible_to_student: n.visible_to_student,
      studentName: names.get(n.student_id) ?? 'Onbekende leerling', authorName: names.get(n.author_id) ?? 'Onbekend',
    })),
  }, weekStart)
}
