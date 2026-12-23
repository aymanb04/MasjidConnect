// "Blijft weg" (admin): pupils who missed their last lesson days in a row.
// Pure: no Supabase in here. lib/staying-away-load.ts fetches the input.
// Nothing is stored; the list is worked out from the attendance each time.

/** From this many lesson days in a row a pupil is listed. */
export const STAYING_AWAY_DAYS = 3

export interface StayingAwayInput {
  /** Active pupils who are in a class now; anyone else is not listed. */
  pupils: { id: string; name: string; groups: string[] }[]
  /** Attendance lists of this school year. A record of another session is ignored. */
  sessions: { id: string; session_date: string }[]
  records: { session_id: string; student_id: string; status: string | null }[]
}

export interface StayingAway {
  studentId: string
  name: string
  groupLabel: string
  /** Lesson days in a row, up to the last one on which this pupil was marked. */
  days: number
  /** How many of those days were "verontschuldigd". */
  excusedDays: number
  /** yyyy-MM-dd; null = not present once this school year. */
  lastPresent: string | null
}

type DayStatus = 'present' | 'absent' | 'excused'

// A pupil has several subjects on one day, but misses that day once. Present
// (or late) in one subject = was there; absent without a reason in one subject
// = not a fully excused day.
const RANK: Record<DayStatus, number> = { excused: 0, absent: 1, present: 2 }

const dayStatus = (status: string | null): DayStatus | null =>
  status === 'present' || status === 'late' ? 'present'
    : status === 'absent' || status === 'excused' ? status : null

export function computeStayingAway(input: StayingAwayInput): StayingAway[] {
  const dateOf = new Map(input.sessions.map(s => [s.id, s.session_date]))
  const daysOf = new Map<string, Map<string, DayStatus>>(input.pupils.map(p => [p.id, new Map()]))
  for (const r of input.records) {
    const date = dateOf.get(r.session_id)
    const status = dayStatus(r.status)
    const days = daysOf.get(r.student_id)
    if (!date || !status || !days) continue
    const known = days.get(date)
    if (!known || RANK[status] > RANK[known]) days.set(date, status)
  }

  const out: StayingAway[] = []
  for (const p of input.pupils) {
    // Newest first. Days without a record are simply not in here.
    const days = Array.from(daysOf.get(p.id)!).sort((a, b) => b[0].localeCompare(a[0]))
    const last = days.findIndex(([, status]) => status === 'present')
    const missed = last === -1 ? days : days.slice(0, last)
    if (missed.length < STAYING_AWAY_DAYS) continue
    out.push({
      studentId: p.id, name: p.name,
      groupLabel: Array.from(new Set(p.groups)).sort((a, b) => a.localeCompare(b, 'nl', { numeric: true })).join(', '),
      days: missed.length,
      excusedDays: missed.filter(([, status]) => status === 'excused').length,
      lastPresent: last === -1 ? null : days[last][0],
    })
  }
  return out.sort((a, b) => b.days - a.days || a.name.localeCompare(b.name, 'nl'))
}
