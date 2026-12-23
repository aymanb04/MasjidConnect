'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase/singleton'
import { inActiveYear } from '@/lib/utils'
import { format, parseISO, subDays } from 'date-fns'
import { nl } from 'date-fns/locale'
import Link from 'next/link'
import { closureFor, type Closure } from '@/lib/my-lessons'
import { AlertTriangle, CalendarX, ChevronDown, ChevronRight } from 'lucide-react'

interface MissedItem {
  classId: string
  className: string
  groupName: string   // '' for a class without a group
  date: string // yyyy-MM-dd
}

interface StreakItem {
  classId: string
  className: string
  groupName: string
  studentName: string
}

// In-app attendance alerts for teachers/admins (feedback 2026-06-09):
// - rooster days in the past week without a marked attendance session
// - students absent in the last 2 sessions of a class
export function AttendanceAlertsCard({ profile }: { profile: any }) {
  const [missed,  setMissed]  = useState<MissedItem[]>([])
  const [streaks, setStreaks] = useState<StreakItem[]>([])
  const [loaded,  setLoaded]  = useState(false)
  const [open,    setOpen]    = useState(false)

  useEffect(() => {
    if (profile) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the profile changes
  }, [profile])

  async function load() {
    // 1. Which classes does this user oversee?
    let classIds: string[] = []
    if (profile.role === 'teacher') {
      const { data, error } = await supabase
        .from('class_teachers')
        .select('class_id')
        .eq('teacher_id', profile.id)
      if (error) { console.error(error); setLoaded(true); return }   // hide the card: half the data raises false alarms
      classIds = (data ?? []).map((r: any) => r.class_id)
    } else {
      const { data, error } = await supabase
        .from('classes')
        .select('id')
        .eq('tenant_id', profile.tenant_id)
        .eq('is_archived', false)
      if (error) { console.error(error); setLoaded(true); return }   // hide the card: half the data raises false alarms
      classIds = (data ?? []).map((r: any) => r.id)
    }
    if (classIds.length === 0) { setLoaded(true); return }

    const { data: allRows, error: classRowsErr } = await supabase
      .from('classes')
      .select('id, name, group_id, school_years(is_active)')
      .in('id', classIds)
      .eq('is_archived', false)
    const classRows = (allRows ?? []).filter(inActiveYear)
    if (classRowsErr) { console.error(classRowsErr); setLoaded(true); return }   // hide the card: half the data raises false alarms
    const classNames = Object.fromEntries((classRows ?? []).map((c: any) => [c.id, c.name]))
    classIds = (classRows ?? []).map((c: any) => c.id)
    // Class names repeat across groups ("Arabisch" in every group), so the group
    // is what tells them apart. Separate query: nested joins under RLS can fail silently.
    const groupIds = Array.from(new Set((classRows ?? []).map((c: any) => c.group_id).filter(Boolean)))
    const { data: groupRows, error: groupErr } = groupIds.length
      ? await supabase.from('groups').select('id, name').in('id', groupIds)
      : { data: [] as any[], error: null }
    if (groupErr) { console.error(groupErr); setLoaded(true); return }   // hide the card: half the data raises false alarms
    const groupName = Object.fromEntries((groupRows ?? []).map((g: any) => [g.id, g.name as string]))
    const classGroup = Object.fromEntries((classRows ?? []).map((c: any) => [c.id, c.group_id ? groupName[c.group_id] ?? '' : '']))
    if (classIds.length === 0) { setLoaded(true); return }

    // 2. Marked sessions in the recent window (covers both checks)
    const cutoff = format(subDays(new Date(), 60), 'yyyy-MM-dd')
    const { data: sessions, error: sessionsErr } = await supabase
      .from('attendance_sessions')
      .select('id, class_id, session_date, attendance_records!inner(id)')   // a list without marks is not taken
      .limit(1, { referencedTable: 'attendance_records' })
      .in('class_id', classIds)
      .gte('session_date', cutoff)
      .order('session_date', { ascending: false })
    if (sessionsErr) { console.error(sessionsErr); setLoaded(true); return }   // hide the card: half the data raises false alarms

    // 3. Missed rooster days, past 7 days (today only counts after the lesson ended)
    const { data: rooster, error: roosterErr } = await supabase
      .from('class_sessions')
      .select('class_id, day_of_week, end_time')
      .in('class_id', classIds)
    if (roosterErr) { console.error(roosterErr); setLoaded(true); return }   // hide the card: half the data raises false alarms

    // "Geen les" in the agenda: nothing was missed that day.
    const { data: closures, error: closuresErr } = await supabase
      .from('calendar_events')
      .select('title, starts_on, ends_on, audience, group_id')
      .eq('tenant_id', profile.tenant_id)
      .eq('is_closure', true)
      .gte('ends_on', format(subDays(new Date(), 7), 'yyyy-MM-dd'))
    if (closuresErr) { console.error(closuresErr); setLoaded(true); return }   // hide the card: half the data raises false alarms
    const groupOf = Object.fromEntries((classRows ?? []).map((c: any) => [c.id, c.group_id]))

    const marked = new Set((sessions ?? []).map((s: any) => `${s.class_id}|${s.session_date}`))
    const nowTime = format(new Date(), 'HH:mm:ss')
    const missedItems: MissedItem[] = []
    for (let offset = 0; offset <= 7; offset++) {
      const d = subDays(new Date(), offset)
      const dateStr = format(d, 'yyyy-MM-dd')
      const dow = (d.getDay() + 6) % 7 // JS sunday-first → rooster monday-first
      for (const r of (rooster ?? [])) {
        if (r.day_of_week !== dow) continue
        if (offset === 0 && nowTime < r.end_time) continue
        if (closureFor((closures ?? []) as Closure[], dateStr, groupOf[r.class_id])) continue
        if (!marked.has(`${r.class_id}|${dateStr}`)) {
          missedItems.push({ classId: r.class_id, className: classNames[r.class_id] ?? '—', groupName: classGroup[r.class_id] ?? '', date: dateStr })
        }
      }
    }
    missedItems.sort((a, b) => b.date.localeCompare(a.date))

    // 4. Absent in the last 2 sessions of a class
    const lastTwoByClass: Record<string, { id: string }[]> = {}
    for (const s of (sessions ?? [])) {
      if (!lastTwoByClass[s.class_id]) lastTwoByClass[s.class_id] = []
      if (lastTwoByClass[s.class_id].length < 2) lastTwoByClass[s.class_id].push({ id: s.id })
    }
    const pairs = Object.entries(lastTwoByClass).filter(([, v]) => v.length === 2)
    const streakItems: StreakItem[] = []
    if (pairs.length > 0) {
      const sessionIds = pairs.flatMap(([, v]) => v.map(s => s.id))
      const { data: absents, error: absentsErr } = await supabase
        .from('attendance_records')
        .select('session_id, student_id')
        .eq('status', 'absent')
        .in('session_id', sessionIds)
      if (absentsErr) { console.error(absentsErr); setLoaded(true); return }   // hide the card: half the data raises false alarms

      const absentSet = new Set((absents ?? []).map((r: any) => `${r.session_id}|${r.student_id}`))
      const flagged: { classId: string; studentId: string }[] = []
      for (const [classId, two] of pairs) {
        const studentsInLatest = (absents ?? [])
          .filter((r: any) => r.session_id === two[0].id)
          .map((r: any) => r.student_id)
        for (const studentId of studentsInLatest) {
          if (absentSet.has(`${two[1].id}|${studentId}`)) flagged.push({ classId, studentId })
        }
      }
      if (flagged.length > 0) {
        const studentIds = Array.from(new Set(flagged.map(f => f.studentId)))
        const { data: profiles, error: profilesErr } = await supabase
          .from('profiles')
          .select('id, first_name, last_name')
          .in('id', studentIds)
        if (profilesErr) { console.error(profilesErr); setLoaded(true); return }   // hide the card: half the data raises false alarms
        const nameMap = Object.fromEntries(
          (profiles ?? []).map((p: any) => [p.id, `${p.first_name} ${p.last_name}`])
        )
        for (const f of flagged) {
          streakItems.push({
            classId: f.classId,
            className: classNames[f.classId] ?? '—',
            groupName: classGroup[f.classId] ?? '',
            studentName: nameMap[f.studentId] ?? 'Onbekende leerling',
          })
        }
      }
    }

    setMissed(missedItems)
    setStreaks(streakItems)
    setLoaded(true)
  }

  if (!loaded || (missed.length === 0 && streaks.length === 0)) return null

  // Closed by default: an admin sees every class of the school, and one row per
  // class per missed day pushed the rest of the dashboard off the screen
  // (2026-12-01). The summary says how much; a click shows which.
  const missedClasses = new Set(missed.map(m => m.classId)).size
  // Per day, then per group: missing attendance is usually a whole group on one
  // day, and grouping by class alone was still one row per class (2026-12-01).
  const missedByDay = groupBy(missed, m => m.date).map(d => ({
    key: d.key,
    label: format(parseISO(d.key), 'EEEEEE d MMM', { locale: nl }),
    groups: groupBy(d.items, m => m.groupName).map(g => ({
      key: g.key, name: g.key, classes: g.items.map(m => m.className).sort((a, b) => a.localeCompare(b, 'nl')),
    })).sort((a, b) => a.name.localeCompare(b.name, 'nl', { numeric: true })),
  }))
  const streaksByClass = groupBy(streaks, s => s.classId)
  const pupils = new Set(streaks.map(s => `${s.classId}|${s.studentName}`)).size
  const classLabel = (x: { groupName: string; className: string }) => x.groupName ? `${x.groupName} · ${x.className}` : x.className

  return (
    <section className="card mb-6 border-amber-200 bg-amber-50/40 overflow-hidden">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="w-full flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-4 text-left">
        <span className="flex items-center gap-2 font-semibold text-gray-900 flex-1 min-w-[220px]">
          <AlertTriangle size={16} className="text-amber-500 flex-shrink-0" />
          Aanwezigheid — aandachtspunten
        </span>
        <span className="flex flex-wrap gap-2">
          {missed.length > 0 && (
            <span className="text-sm px-2.5 py-1 rounded-full bg-white border border-amber-200 text-amber-800">
              <b>{missed.length} {missed.length === 1 ? 'les' : 'lessen'}</b> zonder aanwezigheid · {missedClasses} {missedClasses === 1 ? 'klas' : 'klassen'}
            </span>
          )}
          {pupils > 0 && (
            <span className="text-sm px-2.5 py-1 rounded-full bg-white border border-red-200 text-red-800">
              <b>{pupils} {pupils === 1 ? 'leerling' : 'leerlingen'}</b> 2× na elkaar afwezig
            </span>
          )}
        </span>
        <span className="text-sm font-medium text-primary-600 flex items-center gap-1">
          {open ? 'Verbergen' : 'Details tonen'}
          <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {open && (
        <div className="border-t border-amber-200 px-5 pt-4 pb-5 grid gap-5 md:grid-cols-2">
          {missedByDay.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-800 mb-2">Lessen zonder aanwezigheid</h3>
              <div className="space-y-1.5">
                {missedByDay.map(d => (
                  <Link key={d.key} href="/aanwezigheid"
                    className="flex flex-col sm:flex-row gap-x-3 gap-y-0.5 text-sm rounded-lg px-3 py-2 bg-white border border-amber-100 hover:border-amber-300 transition-colors">
                    <span className="font-medium text-gray-800 flex items-center gap-2 whitespace-nowrap sm:w-[6.5rem] flex-shrink-0">
                      <CalendarX size={14} className="text-amber-500 flex-shrink-0" /> {d.label}
                    </span>
                    <span className="text-gray-600 min-w-0">
                      {d.groups.map((g, i) => (
                        <span key={g.key}>
                          {i > 0 && <span className="text-gray-300"> · </span>}
                          {g.name && <span className="font-medium text-gray-800">{g.name}: </span>}
                          {g.classes.join(', ')}
                        </span>
                      ))}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}
          {streaksByClass.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-red-800 mb-2">2× na elkaar afwezig</h3>
              <div className="space-y-1.5">
                {streaksByClass.map(g => (
                  <div key={g.key} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm rounded-lg px-3 py-2 bg-white border border-red-100">
                    <span className="font-medium text-gray-800">{classLabel(g.items[0])}</span>
                    <span className="text-gray-700">{g.items.map(s => s.studentName).join(' · ')}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <Link href="/aanwezigheid" className="text-sm text-primary-600 hover:text-primary-700 font-medium flex items-center gap-0.5 md:col-span-2">
            Naar aanwezigheid <ChevronRight size={14} />
          </Link>
        </div>
      )}
    </section>
  )
}

/** Groups in first-seen order (the lists arrive newest first). */
function groupBy<T>(items: T[], key: (t: T) => string): { key: string; items: T[] }[] {
  const out: { key: string; items: T[] }[] = []
  const at = new Map<string, number>()
  for (const it of items) {
    const k = key(it)
    if (!at.has(k)) { at.set(k, out.length); out.push({ key: k, items: [] }) }
    out[at.get(k)!].items.push(it)
  }
  return out
}
