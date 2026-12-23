// Fetches what computeStayingAway() needs, as the signed-in admin (RLS applies).
// Throws on any error: a failed read must not look like "nobody stays away".

import { getSupabase } from '@/lib/supabase/singleton'
import { readAll } from '@/lib/rapport'
import { dayKey } from '@/lib/weekly-overview'
import { computeStayingAway, type StayingAway, type StayingAwayInput } from '@/lib/staying-away'

// Lesson dates of the whole school that are read for everybody. Only a speed
// choice: whoever was not present on any of them is read for the whole year.
const RECENT_DATES = 6

/** null = nothing to say: no active school year, or no attendance taken yet. */
export async function loadStayingAway(tenantId: string): Promise<StayingAway[] | null> {
  const supabase = getSupabase()
  const { data: year, error: yearErr } = await supabase.from('school_years')
    .select('id').eq('tenant_id', tenantId).eq('is_active', true).maybeSingle()
  if (yearErr) throw yearErr
  if (!year) return null

  // Archived classes too: a pupil who changed class this year was present there.
  const classes = await readAll<{ id: string; group_id: string | null; is_archived: boolean | null }>([tenantId], (ids, a, b) =>
    supabase.from('classes').select('id, group_id, is_archived').in('tenant_id', ids).eq('school_year_id', year.id).order('id').range(a, b))
  const current = classes.filter(c => !c.is_archived)

  const [groups, enrolled, sessions] = await Promise.all([
    readAll<{ id: string; name: string }>([tenantId], (ids, a, b) => supabase.from('groups')
      .select('id, name').in('tenant_id', ids).order('id').range(a, b)),
    readAll<{ class_id: string; student_id: string }>(current.map(c => c.id), (ids, a, b) => supabase.from('class_students')
      .select('class_id, student_id').in('class_id', ids).order('class_id').order('student_id').range(a, b)),
    readAll<StayingAwayInput['sessions'][number]>(classes.map(c => c.id), (ids, a, b) => supabase.from('attendance_sessions')
      .select('id, session_date').in('class_id', ids).lte('session_date', dayKey(new Date())).order('id').range(a, b)),
  ])
  if (!sessions.length) return null

  const people = await readAll<{ id: string; first_name: string | null; last_name: string | null }>(
    Array.from(new Set(enrolled.map(r => r.student_id))), (ids, a, b) => supabase.from('profiles')
      .select('id, first_name, last_name').in('id', ids).eq('is_active', true).order('id').range(a, b))

  type Rec = StayingAwayInput['records'][number]
  const dates = Array.from(new Set(sessions.map(s => s.session_date))).sort().reverse()
  const recentIds = sessions.filter(s => dates.indexOf(s.session_date) < RECENT_DATES).map(s => s.id)
  const recent = await readAll<Rec>(recentIds, (ids, a, b) => supabase.from('attendance_records')
    .select('session_id, student_id, status').in('session_id', ids).order('id').range(a, b))

  // Present recently = the streak ends there, nothing older matters.
  const seen = new Set(recent.filter(r => r.status === 'present' || r.status === 'late').map(r => r.student_id))
  const older = await readAll<Rec>(people.map(p => p.id).filter(id => !seen.has(id)), (ids, a, b) => supabase.from('attendance_records')
    .select('session_id, student_id, status').in('student_id', ids).order('id').range(a, b))

  const groupName = new Map(groups.map(g => [g.id, g.name]))
  const groupOfClass = new Map(current.map(c => [c.id, c.group_id ? groupName.get(c.group_id) ?? '' : '']))
  const groupsOf = new Map<string, string[]>()
  for (const r of enrolled) {
    const name = groupOfClass.get(r.class_id)
    if (name) groupsOf.set(r.student_id, [...(groupsOf.get(r.student_id) ?? []), name])
  }

  return computeStayingAway({
    pupils: people.map(p => ({
      id: p.id, name: `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim(), groups: groupsOf.get(p.id) ?? [],
    })),
    sessions,
    records: [...recent, ...older],
  })
}
