// Weekoverzicht (admin): what needs attention in one week, Monday to Sunday.
// Pure: no Supabase in here. lib/weekly-overview-load.ts fetches the input; the
// dashboard card and /weekoverzicht both show the result of computeWeek().
//
// The school's rules (2026-12-08): attendance is taken at every lesson, and
// every subject (= class) gives homework at least once a week.

import { addDays, format, startOfWeek, subWeeks } from 'date-fns'

export const dayKey = (d: Date) => format(d, 'yyyy-MM-dd')
export const weekStartOf = (d: Date) => startOfWeek(d, { weekStartsOn: 1 })
/** The last finished week: on Monday that is the weekend just past. */
export const lastWeekStart = (now = new Date()) => subWeeks(weekStartOf(now), 1)

export interface WeekInput {
  classes: { id: string; name: string; group_id: string | null; created_at: string | null }[]
  groups: { id: string; name: string }[]
  teachers: { class_id: string; name: string }[]
  /** Classes with at least one pupil; an empty class is never flagged. */
  classesWithPupils: Set<string>
  /** Lesson times; day_of_week 0 = Monday. */
  rooster: { class_id: string; day_of_week: number; end_time: string }[]
  closures: { starts_on: string; ends_on: string; audience: string; group_id: string | null }[]
  /** Sessions of this week and the weeks before it (for "2x na elkaar"). */
  sessions: { id: string; class_id: string; session_date: string }[]
  /** Records of this week's sessions and of the session before each of them. */
  records: { session_id: string; student_id: string; status: string }[]
  /** Published homework made in this week. */
  homework: { class_id: string }[]
  notes: WeekNote[]
  pupilNames: Map<string, string>
}

export interface WeekNote {
  id: string
  student_id: string
  studentName: string
  authorName: string
  body: string
  created_at: string
  visible_to_student: boolean
}

export interface ClassWeek {
  id: string
  name: string
  groupName: string
  teachers: string[]
  /** Nothing expected: every lesson fell on a day the school was closed. */
  closed: boolean
  /** Lesson days without attendance. A class without lesson times has no days. */
  missedDays: string[]
  attendanceMissing: boolean
  present: number
  total: number
  sessionCount: number
  homeworkCount: number
  homeworkMissing: boolean
}

export interface Absence {
  studentId: string
  studentName: string
  classId: string
  classLabel: string
  dates: string[]
  /** Also absent at the lesson before: two in a row. */
  twiceInARow: boolean
}

export interface WeekResult {
  classes: ClassWeek[]
  absences: Absence[]
  notes: WeekNote[]
  /** Not one attendance list in the whole school: a holiday, most likely. */
  noLessons: boolean
  finished: boolean
  totals: { missedLessons: number; classesWithoutHomework: number; absentPupils: number; notes: number }
}

/** The session of the same class right before this one, if there is one. */
export function previousSessions(sessions: WeekInput['sessions']): Map<string, string> {
  const byClass = new Map<string, WeekInput['sessions']>()
  for (const s of sessions) byClass.set(s.class_id, [...(byClass.get(s.class_id) ?? []), s])
  const prev = new Map<string, string>()
  for (const list of Array.from(byClass.values())) {
    list.sort((a, b) => a.session_date.localeCompare(b.session_date))
    for (let i = 1; i < list.length; i++) prev.set(list[i].id, list[i - 1].id)
  }
  return prev
}

export function computeWeek(input: WeekInput, weekStart: Date, now = new Date()): WeekResult {
  const days = Array.from({ length: 7 }, (_, i) => dayKey(addDays(weekStart, i)))
  const today = dayKey(now)
  const nowTime = format(now, 'HH:mm:ss')
  const finished = today > days[6]
  const inWeek = input.sessions.filter(s => s.session_date >= days[0] && s.session_date <= days[6])
  const noLessons = inWeek.length === 0
  const quiet = noLessons && finished
  const groupName = new Map(input.groups.map(g => [g.id, g.name]))

  const closedOn = (day: string, groupId: string | null) => input.closures.some(c =>
    c.starts_on <= day && c.ends_on >= day
    && (c.audience === 'school' || (c.audience === 'group' && c.group_id === groupId)))

  const recordsOf = new Map<string, WeekInput['records']>()
  for (const r of input.records) {
    const list = recordsOf.get(r.session_id)
    if (list) list.push(r); else recordsOf.set(r.session_id, [r])
  }

  const classes: ClassWeek[] = input.classes
    .filter(c => input.classesWithPupils.has(c.id))
    .filter(c => !c.created_at || dayKey(new Date(c.created_at)) <= days[6])
    .map(c => {
      const mine = inWeek.filter(s => s.class_id === c.id)
      const marked = new Set(mine.map(s => s.session_date))
      const rooster = input.rooster.filter(r => r.class_id === c.id)
      const lessonDays = Array.from(new Set(rooster.map(r => days[r.day_of_week])))
      const openDays = lessonDays.filter(d => !closedOn(d, c.group_id))
      // Without lesson times we don't know the day: any closure excuses the week.
      const closed = mine.length === 0 && (rooster.length
        ? openDays.length === 0
        : days.some(d => closedOn(d, c.group_id)))
      // A lesson counts once it is over (two lessons on one day: the last one).
      const isOver = (d: string) => d < today || (d === today
        && rooster.filter(r => days[r.day_of_week] === d).every(r => r.end_time <= nowTime))
      const missedDays = openDays.filter(d => isOver(d) && !marked.has(d)).sort()
      const recs = mine.flatMap(s => recordsOf.get(s.id) ?? [])
      const homeworkCount = input.homework.filter(h => h.class_id === c.id).length
      return {
        id: c.id, name: c.name,
        groupName: c.group_id ? groupName.get(c.group_id) ?? '' : '',
        teachers: input.teachers.filter(t => t.class_id === c.id).map(t => t.name).sort((a, b) => a.localeCompare(b, 'nl')),
        closed, missedDays,
        attendanceMissing: !closed && (rooster.length ? missedDays.length > 0 : finished && mine.length === 0),
        present: recs.filter(r => r.status === 'present' || r.status === 'late').length,
        total: recs.length,
        sessionCount: mine.length,
        homeworkCount,
        // Only once the week is over: until Sunday the teacher still has time.
        homeworkMissing: !closed && finished && homeworkCount === 0,
      }
    })
    .sort((a, b) => a.groupName.localeCompare(b.groupName, 'nl', { numeric: true }) || a.name.localeCompare(b.name, 'nl', { numeric: true }))

  // Absent without a reason ("excused" is not a concern).
  const label = new Map(classes.map(c => [c.id, c.groupName ? `${c.groupName} · ${c.name}` : c.name]))
  const prev = previousSessions(input.sessions)
  const absences = new Map<string, Absence>()
  for (const s of inWeek) {
    if (!label.has(s.class_id)) continue
    const before = prev.get(s.id)
    const absentBefore = new Set((before ? recordsOf.get(before) ?? [] : []).filter(r => r.status === 'absent').map(r => r.student_id))
    for (const r of recordsOf.get(s.id) ?? []) {
      const studentName = input.pupilNames.get(r.student_id)
      if (r.status !== 'absent' || !studentName) continue   // no name = no longer active
      const key = `${r.student_id}|${s.class_id}`
      const a = absences.get(key) ?? {
        studentId: r.student_id, studentName, classId: s.class_id, classLabel: label.get(s.class_id)!, dates: [], twiceInARow: false,
      }
      a.dates.push(s.session_date)
      a.dates.sort()
      if (absentBefore.has(r.student_id)) a.twiceInARow = true
      absences.set(key, a)
    }
  }
  const absenceList = Array.from(absences.values()).sort((a, b) =>
    Number(b.twiceInARow) - Number(a.twiceInARow) || a.studentName.localeCompare(b.studentName, 'nl'))

  return {
    classes, absences: absenceList, notes: input.notes, noLessons, finished,
    totals: {
      // Without lesson times the class counts as one missed lesson.
      missedLessons: quiet ? 0 : classes.reduce((n, c) => n + (c.attendanceMissing ? Math.max(1, c.missedDays.length) : 0), 0),
      classesWithoutHomework: quiet ? 0 : classes.filter(c => c.homeworkMissing).length,
      absentPupils: new Set(absenceList.map(a => a.studentId)).size,
      notes: input.notes.length,
    },
  }
}
