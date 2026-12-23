// "Mijn lessen" on the teacher's dashboard: which lesson comes first now.
// Pure: no Supabase in here. Lesson times are Belgian wall-clock times, so
// everything compares local 'yyyy-MM-dd' and 'HH:mm' text, never UTC.

import { addDays, format } from 'date-fns'

const LOOK_AHEAD_DAYS = 120   // further than a summer holiday

export interface LessonTime { class_id: string; day_of_week: number; start_time: string; end_time: string; location: string | null }
export interface Closure { title: string; starts_on: string; ends_on: string; audience: string; group_id: string | null }
export interface Lesson { classId: string; date: string; start: string; end: string; location: string | null; done: boolean }

export interface MyLessons {
  /** now: going on; today: still to come; over: finished today without attendance; later: another day. */
  when: 'now' | 'today' | 'over' | 'later' | 'none'
  first: Lesson | null
  others: Lesson[]             // the rest of that same day
  closedToday: string | null   // title of the "Geen les" activity that cancels all of today's lessons
}

/** The "Geen les" activity that cancels this class on this day. A personnel-only one cancels nothing. */
export function closureFor(closures: Closure[], date: string, groupId: string | null | undefined): Closure | undefined {
  return closures.find(c => c.starts_on <= date && c.ends_on >= date
    && (c.audience === 'school' || (c.audience === 'group' && !!groupId && c.group_id === groupId)))
}

export function computeMyLessons(
  times: LessonTime[],
  groupOf: Record<string, string | null | undefined>,
  closures: Closure[],
  doneToday: Set<string>,
  now: Date,
): MyLessons {
  const today = format(now, 'yyyy-MM-dd')
  const clock = format(now, 'HH:mm')
  const closure = (date: string, classId: string) => closureFor(closures, date, groupOf[classId])

  const lessonsOn = (d: Date) => {
    const date = format(d, 'yyyy-MM-dd')
    const planned = times.filter(t => t.day_of_week === (d.getDay() + 6) % 7)   // 0 = Monday
    const lessons = planned.filter(t => !closure(date, t.class_id)).map((t): Lesson => ({
      classId: t.class_id, date, start: t.start_time.slice(0, 5), end: t.end_time.slice(0, 5),
      location: t.location, done: date === today && doneToday.has(t.class_id),
    })).sort((a, b) => a.start.localeCompare(b.start))
    return { planned, lessons }
  }

  const t = lessonsOn(now)
  const closedToday = t.planned.length && !t.lessons.length ? closure(today, t.planned[0].class_id)!.title : null
  const pick = (when: MyLessons['when'], first: Lesson, day: Lesson[]): MyLessons =>
    ({ when, first, others: day.filter(l => l !== first), closedToday })

  // Two lessons at the same hour: the one that still needs attendance first.
  const current = t.lessons.filter(l => l.start <= clock && clock < l.end)
  if (current.length) return pick('now', current.find(l => !l.done) ?? current[0], t.lessons)
  const next = t.lessons.filter(l => l.start > clock)
  if (next.length) return pick('today', next.find(l => !l.done && l.start === next[0].start) ?? next[0], t.lessons)
  const missed = t.lessons.filter(l => !l.done)
  if (missed.length) return pick('over', missed[missed.length - 1], t.lessons)

  for (let i = 1; i <= LOOK_AHEAD_DAYS; i++) {
    const { lessons } = lessonsOn(addDays(now, i))
    if (lessons.length) return pick('later', lessons[0], lessons)
  }
  return { when: 'none', first: null, others: [], closedToday }
}
