'use client'

import { ask } from '@/lib/ask'
// The weekly lesson times (class_sessions). They used to have their own page,
// Rooster; since 2026-12-02 they live where they belong:
//   - ClassLessonTimes: on the class page; the admin adds and removes them here.
//   - LessonsOverview:  at the top of the Agenda, read-only, for everyone.
// The times also drive the "lessen zonder aanwezigheid" alerts on the
// dashboard, so they stay even for a school that never looks at them.

import { useEffect, useState } from 'react'
import { getSupabase } from '@/lib/supabase/singleton'
import { inActiveYear } from '@/lib/utils'
import { Clock, Plus, X, Loader2 } from 'lucide-react'

export const DAYS = ['Maandag', 'Dinsdag', 'Woensdag', 'Donderdag', 'Vrijdag', 'Zaterdag', 'Zondag']
const hhmm = (t: string) => t.slice(0, 5)

interface Session { id: string; class_id: string; day_of_week: number; start_time: string; end_time: string; location: string | null }

// ── On the class page ───────────────────────────────────────────────────────

export function ClassLessonTimes({ classId, tenantId, canEdit }: { classId: string; tenantId: string; canEdit: boolean }) {
  const [rows, setRows] = useState<Session[] | null>(null)
  const [err, setErr] = useState('')
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ day_of_week: '5', start_time: '09:00', end_time: '11:00', location: '' })

  async function load() {
    const { data, error } = await getSupabase().from('class_sessions')
      .select('id, class_id, day_of_week, start_time, end_time, location')
      .eq('class_id', classId).order('day_of_week').order('start_time')
    if (error) { console.error(error); setErr('Lesmomenten laden mislukt.'); return }
    setRows((data ?? []) as Session[])
  }
  useEffect(() => { load() }, [classId])   // eslint-disable-line react-hooks/exhaustive-deps -- reload per class

  async function add() {
    if (form.end_time <= form.start_time) { setErr('Het einduur moet na het beginuur liggen.'); return }
    setBusy(true); setErr('')
    const { error } = await getSupabase().from('class_sessions').insert({
      class_id: classId, tenant_id: tenantId, day_of_week: parseInt(form.day_of_week),
      start_time: form.start_time, end_time: form.end_time, location: form.location.trim() || null,
    })
    setBusy(false)
    if (error) { console.error(error); setErr('Toevoegen mislukt. Probeer het opnieuw.'); return }
    setAdding(false); setForm(f => ({ ...f, location: '' })); load()
  }

  async function remove(id: string) {
    if (!await ask('Dit lesmoment verwijderen?')) return
    const { error } = await getSupabase().from('class_sessions').delete().eq('id', id)
    if (error) { console.error(error); setErr('Verwijderen mislukt. Probeer het opnieuw.'); return }
    setRows(r => (r ?? []).filter(s => s.id !== id))
  }

  return (
    <div className="card p-6 h-fit">
      <div className="flex items-center gap-2 mb-4">
        <Clock size={18} className="text-primary-600" />
        <h2 className="font-semibold text-gray-900 flex-1">Lesmomenten</h2>
        {canEdit && !adding && (
          <button onClick={() => { setAdding(true); setErr('') }} className="btn-secondary text-xs py-1.5 px-3">
            <Plus size={13} /> Toevoegen
          </button>
        )}
      </div>

      {rows === null && !err && <Loader2 size={16} className="animate-spin text-gray-300 mx-auto" />}
      {rows && rows.length === 0 && !adding && (
        <p className="text-sm text-gray-500">{canEdit ? 'Nog geen lesmomenten. Voeg toe wanneer deze klas les heeft.' : 'Nog geen lesmomenten ingepland.'}</p>
      )}
      {rows && rows.length > 0 && (
        <ul className="space-y-1.5">
          {rows.map(s => (
            <li key={s.id} className="flex items-start gap-2 text-sm rounded-lg border border-border px-3 py-2">
              {/* The class page column is narrow: day and time on one line, room under it. */}
              <span className="min-w-0">
                <span className="font-medium text-gray-800">{DAYS[s.day_of_week]}</span>{' '}
                <span className="tabular-nums text-gray-600 whitespace-nowrap">{hhmm(s.start_time)}–{hhmm(s.end_time)}</span>
                {s.location && <span className="block text-xs text-gray-500 truncate">{s.location}</span>}
              </span>
              {canEdit && (
                <button onClick={() => remove(s.id)} className="ml-auto p-1 rounded text-gray-400 hover:text-red-500 hover:bg-red-50"
                  aria-label={`Lesmoment ${DAYS[s.day_of_week]} ${hhmm(s.start_time)} verwijderen`}>
                  <X size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {adding && (
        <div className="mt-3 space-y-3 rounded-xl border border-border bg-gray-50/60 p-3">
          <div>
            <label className="label" htmlFor="lt-day">Dag</label>
            <select id="lt-day" value={form.day_of_week} onChange={e => setForm(p => ({ ...p, day_of_week: e.target.value }))} className="input">
              {DAYS.map((d, i) => <option key={i} value={i}>{d}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="lt-start">Van</label>
              <input id="lt-start" type="time" value={form.start_time} onChange={e => setForm(p => ({ ...p, start_time: e.target.value }))} className="input" />
            </div>
            <div>
              <label className="label" htmlFor="lt-end">Tot</label>
              <input id="lt-end" type="time" value={form.end_time} onChange={e => setForm(p => ({ ...p, end_time: e.target.value }))} className="input" />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="lt-loc">Lokaal <span className="text-gray-400">(optioneel)</span></label>
            <input id="lt-loc" type="text" value={form.location} onChange={e => setForm(p => ({ ...p, location: e.target.value }))} placeholder="Bijv. Zaal 1" className="input" />
          </div>
          <div className="flex gap-2">
            <button onClick={add} disabled={busy} className="btn-primary text-sm">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Toevoegen
            </button>
            <button onClick={() => { setAdding(false); setErr('') }} className="btn-secondary text-sm">Annuleren</button>
          </div>
        </div>
      )}
      {err && <p role="alert" className="text-sm text-red-600 mt-2">{err}</p>}
    </div>
  )
}

// ── At the top of the Agenda ────────────────────────────────────────────────

interface OverviewRow { day: number; start: string; end: string; className: string; groupName: string; location: string | null }

/** Does the class name already begin with its group's name (then a separator or the end)? */
function startsWithGroup(name: string, group: string): boolean {
  return name.toLowerCase().startsWith(group.toLowerCase()) && !/^[\p{L}\p{N}]/u.test(name.slice(group.length))
}

export function LessonsOverview({ profile }: { profile: { id: string; role: string; tenant_id?: string | null } }) {
  const [rows, setRows] = useState<OverviewRow[] | null>(null)

  useEffect(() => {
    (async () => {
      const supabase = getSupabase()
      let classIds: string[] | null = null          // null = every class of the school (admin)
      if (profile.role === 'student' || profile.role === 'teacher') {
        const { data, error } = profile.role === 'student'
          ? await supabase.from('class_students').select('class_id').eq('student_id', profile.id)
          : await supabase.from('class_teachers').select('class_id').eq('teacher_id', profile.id)
        if (error) { console.error(error); setRows([]); return }
        classIds = (data ?? []).map((r: any) => r.class_id)
        if (!classIds.length) { setRows([]); return }
      } else if (!profile.tenant_id) { setRows([]); return }

      let cq = supabase.from('classes').select('id, name, group_id, school_years(is_active)').eq('is_archived', false)
      cq = classIds ? cq.in('id', classIds) : cq.eq('tenant_id', profile.tenant_id!)
      const { data: found, error: cErr } = await cq
      const classes = (found ?? []).filter(inActiveYear)
      if (cErr) { console.error(cErr); setRows([]); return }
      const ids = (classes ?? []).map((c: any) => c.id)
      if (!ids.length) { setRows([]); return }
      // Separate queries, no nested join: nested joins under RLS can fail silently.
      const groupIds = Array.from(new Set((classes ?? []).map((c: any) => c.group_id).filter(Boolean)))
      const [{ data: sessions, error: sErr }, { data: groups, error: gErr }] = await Promise.all([
        supabase.from('class_sessions').select('class_id, day_of_week, start_time, end_time, location').in('class_id', ids),
        groupIds.length ? supabase.from('groups').select('id, name').in('id', groupIds) : Promise.resolve({ data: [] as any[], error: null }),
      ])
      if (sErr || gErr) { console.error(sErr || gErr); setRows([]); return }
      const gName = Object.fromEntries((groups ?? []).map((g: any) => [g.id, g.name]))
      const cls = Object.fromEntries((classes ?? []).map((c: any) => [c.id, c]))
      setRows((sessions ?? []).map((s: any) => ({
        day: s.day_of_week, start: hhmm(s.start_time), end: hhmm(s.end_time), location: s.location,
        className: cls[s.class_id]?.name ?? '', groupName: cls[s.class_id]?.group_id ? gName[cls[s.class_id].group_id] ?? '' : '',
      })).sort((a, b) => a.day - b.day || a.start.localeCompare(b.start) || a.groupName.localeCompare(b.groupName, 'nl', { numeric: true })))
    })()
  }, [profile.id, profile.role, profile.tenant_id])

  if (!rows || rows.length === 0) return null
  const days = Array.from(new Set(rows.map(r => r.day)))
  const showGroup = new Set(rows.map(r => r.groupName)).size > 1

  return (
    <section className="card p-5 mb-6" aria-labelledby="lessen-title">
      <h2 id="lessen-title" className="font-semibold text-gray-900 flex items-center gap-2 mb-3">
        <Clock size={16} className="text-primary-600" /> Lessen
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {days.map(d => (
          <div key={d}>
            <div className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">{DAYS[d]}</div>
            <ul className="space-y-1">
              {rows.filter(r => r.day === d).map((r, i) => (
                <li key={i} className="text-sm flex gap-2">
                  <span className="tabular-nums text-gray-600 flex-shrink-0">{r.start}–{r.end}</span>
                  <span className="text-gray-800 min-w-0">
                    {/* Not when the class name already starts with it ("Groep 1 · Groep 1 Arabisch").
                        The school's own group name, as a whole word: "Niveau 10" is not "Niveau 1". */}
                    {showGroup && r.groupName && !startsWithGroup(r.className, r.groupName)
                      ? <span className="text-gray-500">{r.groupName} · </span> : null}
                    {r.className}{r.location ? <span className="text-gray-500"> · {r.location}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}
