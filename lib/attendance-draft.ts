// Attendance marks that were tapped but not saved yet, kept in this browser so
// they survive a refresh, leaving the page or a closed phone.
//
// Shared family and school devices exist, so: the user id is in the key (a draft
// is only ever looked up for the person who made it), every draft goes at
// sign-out and after 2 days (useProfile), and it holds ids and statuses only,
// never a name.

import type { AttendanceStatus } from '@/lib/types'

const PREFIX = 'mc_att_draft_'
const MAX_AGE = 2 * 24 * 60 * 60 * 1000

export interface AttendanceDraft {
  date: string        // yyyy-MM-dd
  classIds: string[]  // the classes that were being marked together
  at: number          // last tap
  marks: Record<string, AttendanceStatus>   // pupil id -> status, only what was changed
  /** Per class what was SAVED when these marks were made (savedState). If that
   *  is different now, somebody saved since and the draft must not win. */
  base: Record<string, string>
}

/** What is saved for one class on one day, as comparable text. '' = not taken yet. */
export function savedState(taken: boolean, records: Record<string, AttendanceStatus> = {}): string {
  return taken ? '#' + Object.keys(records).sort().map(id => `${id}:${records[id]}`).join(',') : ''
}

/** Every usable draft in this browser. Removes the ones that are too old or unreadable. */
function readAllDrafts(): { key: string; userId: string; draft: AttendanceDraft }[] {
  const out: { key: string; userId: string; draft: AttendanceDraft }[] = []
  try {
    const keys = Object.keys(window.localStorage).filter(k => k.startsWith(PREFIX))
    for (const key of keys) {
      try {
        const [userId, date, ids] = key.slice(PREFIX.length).split('_')
        const v = JSON.parse(window.localStorage.getItem(key) ?? '')
        if (!ids || !v.marks || !v.base || !(Date.now() - v.at < MAX_AGE)) throw new Error('expired')
        out.push({ key, userId, draft: { date, classIds: ids.split(','), at: v.at, marks: v.marks, base: v.base } })
      } catch { window.localStorage.removeItem(key) }
    }
  } catch { /* private window: no drafts */ }
  return out
}

export const purgeOldDrafts = () => { readAllDrafts() }

/** This person's drafts, newest first. */
export function draftsOf(userId: string): AttendanceDraft[] {
  return readAllDrafts().filter(d => d.userId === userId).map(d => d.draft).sort((a, b) => b.at - a.at)
}

export function findDraft(userId: string, date: string, classId: string): AttendanceDraft | undefined {
  return draftsOf(userId).find(d => d.date === date && d.classIds.includes(classId))
}

export function dropDraft(userId: string, date: string, classId: string) {
  for (const { key, userId: u, draft } of readAllDrafts()) {
    if (u === userId && draft.date === date && draft.classIds.includes(classId)) {
      try { window.localStorage.removeItem(key) } catch {}
    }
  }
}

/** Replaces the draft for `classId` on that day; without marks there is nothing to keep. */
export function saveDraft(userId: string, classId: string, draft: AttendanceDraft) {
  dropDraft(userId, draft.date, classId)
  if (!Object.keys(draft.marks).length) return
  const key = PREFIX + [userId, draft.date, [...draft.classIds].sort().join(',')].join('_')
  try {
    window.localStorage.setItem(key, JSON.stringify({ at: draft.at, marks: draft.marks, base: draft.base }))
  } catch { /* private window or full: the marks just do not survive a refresh */ }
}

/** Sign-out: everybody's drafts, not only this person's. */
export function clearAllDrafts() {
  try {
    Object.keys(window.localStorage).filter(k => k.startsWith(PREFIX)).forEach(k => window.localStorage.removeItem(k))
  } catch {}
}
