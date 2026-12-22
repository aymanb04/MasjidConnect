import type { SupabaseClient } from '@supabase/supabase-js'
import { format } from 'date-fns'
import { getRoleBadge } from '@/lib/utils'
import { readAll } from '@/lib/rapport'

// The Beheer → Gebruikers list, and its export (Excel/CSV + the print page
// /afdrukken/gebruikers). One filter for all three, so the file and the PDF hold
// exactly the people the admin sees on screen (asked by De Kroon 2026-12-22: the
// "Nooit ingelogd" list as Excel or PDF).

export interface ListUser { id: string; first_name: string; last_name: string; email: string | null; role: string }
/** id → last sign-in (null = never). Missing map = the status call failed or is still loading. */
export type SignIns = Record<string, string | null> | null

export const ROLE_FILTERS = [
  { key: 'all', label: 'Alle' },
  { key: 'student', label: 'Leerlingen' },
  { key: 'teacher', label: 'Leerkrachten' },
  { key: 'admin', label: 'Admins' },
  { key: 'leerlingenbegeleiding', label: 'Begeleiding' },
  { key: 'never', label: 'Nooit ingelogd' },
] as const

export const neverSignedIn = (u: { id: string }, s: SignIns) => !!s && u.id in s && s[u.id] === null

export function filterUsers<T extends ListUser>(users: T[], role: string, search: string, signIns: SignIns): T[] {
  const q = search.trim().toLowerCase()
  return users.filter(u => {
    if (role === 'never') { if (!neverSignedIn(u, signIns)) return false }
    else if (role !== 'all' && u.role !== role) return false
    if (!q) return true
    return `${u.first_name} ${u.last_name}`.toLowerCase().includes(q) || !!u.email?.toLowerCase().includes(q)
  })
}

/** Pupil id → the names of the groups they are in (active classes only), e.g. "Niveau 4". */
export async function loadGroupsByStudent(supabase: SupabaseClient, tenantId: string): Promise<Record<string, string>> {
  const { data: classes, error } = await supabase.from('classes')
    .select('id, groups(name)').eq('tenant_id', tenantId).eq('is_archived', false)
  if (error) throw new Error(error.message)
  const groupOf = Object.fromEntries((classes ?? []).map((c: any) => [c.id, c.groups?.name ?? '']))
  const members = await readAll<{ class_id: string; student_id: string }>(Object.keys(groupOf), (ids, from, to) =>
    supabase.from('class_students').select('class_id, student_id').in('class_id', ids).order('id').range(from, to))
  const sets: Record<string, Set<string>> = {}
  for (const m of members) {
    const g = groupOf[m.class_id]
    if (g) (sets[m.student_id] ??= new Set()).add(g)
  }
  return Object.fromEntries(Object.entries(sets).map(([id, s]) =>
    [id, Array.from(s).sort((a, b) => a.localeCompare(b, 'nl', { numeric: true })).join(', ')]))
}

/**
 * Pupil id → the parents' e-mail and phone from the leerlingendossier. Only these
 * two: the emergency contact is for emergencies, not for chasing a login
 * (purpose limitation; agreed with De Kroon 2026-12-22). Opt-in per export.
 */
export async function loadParentContacts(supabase: SupabaseClient, pupilIds: string[]): Promise<Record<string, ParentContact>> {
  const rows = await readAll<{ student_id: string; parent_email: string | null; parent_phone: string | null }>(pupilIds, (ids, from, to) =>
    supabase.from('student_details').select('student_id, parent_email, parent_phone').in('student_id', ids).order('student_id').range(from, to))
  return Object.fromEntries(rows.map(r => [r.student_id, { email: r.parent_email ?? '', phone: r.parent_phone ?? '' }]))
}
export interface ParentContact { email: string; phone: string }

export interface ExportRow {
  lastName: string; firstName: string; email: string; role: string; group: string; lastSignIn: string
  parentEmail: string; parentPhone: string
}

export function exportRows(users: ListUser[], signIns: SignIns, groups: Record<string, string>, parents: Record<string, ParentContact> = {}): ExportRow[] {
  return [...users]
    .sort((a, b) => `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`, 'nl'))
    .map(u => ({
      lastName: u.last_name ?? '',
      firstName: u.first_name ?? '',
      email: u.email ?? '',
      role: getRoleBadge(u.role).label,
      group: groups[u.id] ?? '',
      lastSignIn: !signIns || !(u.id in signIns) ? 'onbekend'
        : signIns[u.id] === null ? 'Nooit' : format(new Date(signIns[u.id]!), 'dd/MM/yyyy'),
      parentEmail: u.role === 'student' ? parents[u.id]?.email ?? '' : '',
      parentPhone: u.role === 'student' ? parents[u.id]?.phone ?? '' : '',
    }))
}

const BASE_HEADERS = ['Achternaam', 'Voornaam', 'E-mail', 'Rol', 'Groep', 'Laatst ingelogd']
export const exportHeaders = (withParents: boolean) => withParents ? [...BASE_HEADERS, 'E-mail ouder', 'Telefoon ouder'] : BASE_HEADERS
export const exportCells = (r: ExportRow, withParents: boolean) => {
  const base = [r.lastName, r.firstName, r.email, r.role, r.group, r.lastSignIn]
  return withParents ? [...base, r.parentEmail, r.parentPhone] : base
}

// A cell starting with = + - @ (or a tab/CR) is run as a formula by Excel; a
// leading apostrophe keeps it text. Names come from the school, but a pupil can
// edit nothing here, so this is belt and braces.
const cell = (v: string) => {
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Semicolons + a BOM: what Excel with Belgian/Dutch settings opens as columns, with é and ë intact. */
export function toCsv(rows: ExportRow[], withParents = false): string {
  const lines = [exportHeaders(withParents), ...rows.map(r => exportCells(r, withParents))]
  return '﻿' + lines.map(l => l.map(cell).join(';')).join('\r\n') + '\r\n'
}

export function exportFileName(role: string, ext: string, today = new Date()): string {
  const label = ROLE_FILTERS.find(f => f.key === role)?.label ?? 'Alle'
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  return `gebruikers-${slug}-${format(today, 'yyyy-MM-dd')}.${ext}`
}
