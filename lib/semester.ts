// Which semester does a piece of work belong to? (migration 62)
//
// Homework and tests carry no semester, so the school sets the day semester 2
// starts (school_years.semester2_start). Work counts by its own date: a test by
// its test date, homework by its deadline, or the day it was given when it has
// none. Until the school sets the day, both semesters count all work, as before.
//
// Pure functions: no Supabase here, so the rule can be tested on its own.

const brussels = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Brussels' })

/** The Belgian calendar day of a timestamp, "2027-02-01". A plain date is returned as is. */
export function localDay(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : brussels.format(new Date(value))
}

/** Does work of this date count in this semester? The start day itself is semester 2. */
export function countsInSemester(date: string | null | undefined, semester: 1 | 2, semester2Start: string | null | undefined): boolean {
  if (!semester2Start || !date) return true
  return localDay(date) >= semester2Start ? semester === 2 : semester === 1
}

/**
 * The semester we are in, to open a screen on. Without a start day: February to
 * August is semester 2.
 */
export function currentSemester(semester2Start: string | null | undefined, now = new Date()): 1 | 2 {
  const today = brussels.format(now)
  if (semester2Start) return today >= semester2Start ? 2 : 1
  const month = Number(today.slice(5, 7))
  return month >= 2 && month <= 8 ? 2 : 1
}

/** The date that decides the semester of a homework item. */
export function homeworkDate(a: { due_date: string | null; created_at: string | null }): string | null {
  return a.due_date ?? a.created_at
}
