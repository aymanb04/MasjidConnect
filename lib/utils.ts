import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { format, formatDistanceToNow, isPast, isToday, isTomorrow } from 'date-fns'
import { nl } from 'date-fns/locale'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatDate(date: string | Date): string {
  return format(new Date(date), 'd MMMM yyyy', { locale: nl })
}

export function formatDateTime(date: string | Date): string {
  return format(new Date(date), 'd MMM yyyy, HH:mm', { locale: nl })
}

export function formatRelative(date: string | Date): string {
  return formatDistanceToNow(new Date(date), { addSuffix: true, locale: nl })
}

/** Does the pupil hand this homework in through the app at all? Both flags off
 *  means paper or oral homework: the teacher checks it in class. */
export function isHandedInViaApp(a: { allow_text_submission?: boolean | null; allow_file_submission?: boolean | null }): boolean {
  return !!(a.allow_text_submission || a.allow_file_submission)
}

// `canBeLate`: only a pupil who still owes an upload is "te laat". It used to
// be every past deadline, so at De Kroon -- where homework is on paper -- every
// family saw red "Te laat" on homework their child had done.
export function getDeadlineLabel(dueDate: string | null | undefined, { canBeLate = false } = {}): {
  label: string
  color: string
} {
  if (!dueDate) return { label: 'Geen deadline', color: 'text-gray-400' }
  const d = new Date(dueDate)
  if (isPast(d))    return canBeLate
    ? { label: `Te laat — ${formatDate(d)}`, color: 'text-red-500' }
    : { label: `Deadline was ${formatDate(d)}`, color: 'text-gray-400' }
  if (isToday(d))   return { label: 'Vandaag',    color: 'text-amber-500' }
  if (isTomorrow(d)) return { label: 'Morgen',    color: 'text-amber-400' }
  return { label: formatDate(d), color: 'text-gray-500' }
}

/**
 * Where an open task goes on a pupil's list, and how far away it is in words a
 * child reads at a glance ("nog 3 dagen"). Days are calendar days in the
 * pupil's own time zone, so a deadline tomorrow at 09:00 is "morgen", not "0 dagen".
 */
export type DueBucket = 'late' | 'week' | 'later' | 'none'
export function dueInfo(dueDate: string | null | undefined, canBeLate: boolean, now = new Date()): { bucket: DueBucket; text: string } {
  if (!dueDate) return { bucket: 'none', text: '' }
  const d = new Date(dueDate)
  const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate())
  const days = Math.round((day(d) - day(now)) / 86_400_000)
  if (d.getTime() < now.getTime()) {
    const ago = -days
    return { bucket: canBeLate ? 'late' : 'week', text: ago <= 0 ? 'vandaag verlopen' : ago === 1 ? 'gisteren verlopen' : `${ago} dagen geleden` }
  }
  const text = days <= 0 ? 'vandaag' : days === 1 ? 'morgen' : `nog ${days} dagen`
  return { bucket: days <= 7 ? 'week' : 'later', text }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024)        return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function getInitials(firstName: string, lastName: string): string {
  return `${firstName[0] ?? ''}${lastName[0] ?? ''}`.toUpperCase()
}

export function getRoleBadge(role: string): { label: string; color: string } {
  const map: Record<string, { label: string; color: string }> = {
    super_admin: { label: 'Super Admin', color: 'bg-navy-100 text-navy-700' },
    admin:       { label: 'Beheerder',   color: 'bg-primary-100 text-primary-700' },
    teacher:     { label: 'Leerkracht',  color: 'bg-blue-100 text-blue-700' },
    student:     { label: 'Leerling',    color: 'bg-amber-100 text-amber-700' },
    leerlingenbegeleiding: { label: 'Begeleiding', color: 'bg-purple-100 text-purple-700' },
  }
  return map[role] ?? { label: role, color: 'bg-gray-100 text-gray-600' }
}

/** Text or at least one file. A row can be empty: the teacher scored it (migration 35), or an upload failed. */
export function handedInSomething(sub: any): boolean {
  if (!sub || sub.status === 'draft') return false
  return String(sub.text_content ?? '').trim() !== '' || (sub.submission_files?.length ?? 0) > 0
}

/** False for a hand-in that broke off halfway: 'draft' = its files are not linked yet. */
export function isHandedIn(sub: any): boolean {
  return !!sub && sub.status !== 'draft' && (sub.status !== 'submitted' || handedInSomething(sub))
}

/**
 * Where homework goes on a pupil's own list. Missed work stays 'missed' for as
 * long as it can still be handed in; paper homework cannot be handed in, so it
 * is over once its deadline has passed. Paper homework without a deadline counts
 * as open for a week, the same rule as the dashboard (migration 41).
 */
export type HomeworkSection = 'todo' | 'missed' | 'past'
export function homeworkSection(
  a: { due_date?: string | null; created_at: string; allow_text_submission?: boolean | null; allow_file_submission?: boolean | null },
  handedIn: boolean,
  now = new Date(),
): HomeworkSection {
  if (handedIn) return 'past'
  const viaApp = isHandedInViaApp(a)
  if (a.due_date) {
    if (new Date(a.due_date).getTime() >= now.getTime()) return 'todo'
    return viaApp ? 'missed' : 'past'
  }
  return viaApp || now.getTime() - new Date(a.created_at).getTime() < 7 * 86_400_000 ? 'todo' : 'past'
}

export function getSubmissionStatusBadge(status: string): { label: string; color: string } {
  const map: Record<string, { label: string; color: string }> = {
    draft:     { label: 'Concept',    color: 'bg-gray-100 text-gray-600' },
    submitted: { label: 'Ingediend', color: 'bg-blue-100 text-blue-700' },
    graded:    { label: 'Beoordeeld', color: 'bg-primary-100 text-primary-700' },
    returned:  { label: 'Teruggegeven', color: 'bg-amber-100 text-amber-700' },
  }
  return map[status] ?? { label: status, color: 'bg-gray-100 text-gray-600' }
}

export function getFileIcon(fileType: string | undefined): string {
  if (!fileType) return '📄'
  if (fileType.includes('pdf'))   return '📕'
  if (fileType.includes('word') || fileType.includes('document')) return '📘'
  if (fileType.includes('image')) return '🖼️'
  if (fileType.includes('excel') || fileType.includes('sheet'))   return '📗'
  return '📄'
}

/**
 * How to name a class in a list: "Koran — Groep 2 — 9 tot 11 jaar". A class is
 * one subject for one group, so the subject alone is ambiguous: a teacher of
 * Koran in three groups saw "Koran, Koran, Koran" when giving homework
 * (2026-11-01). Load the class with `groups(name)` to get the group.
 */
export function classLabel(c: { name: string; groups?: { name: string } | { name: string }[] | null }): string {
  const g = Array.isArray(c.groups) ? c.groups[0] : c.groups
  return g?.name ? `${c.name} — ${g.name}` : c.name
}

/** Sort classes by group, then subject — the order a school thinks in. */
export function byClassLabel(a: Parameters<typeof classLabel>[0], b: Parameters<typeof classLabel>[0]): number {
  const ga = (Array.isArray(a.groups) ? a.groups[0] : a.groups)?.name ?? ''
  const gb = (Array.isArray(b.groups) ? b.groups[0] : b.groups)?.name ?? ''
  return ga.localeCompare(gb, 'nl') || a.name.localeCompare(b.name, 'nl')
}
