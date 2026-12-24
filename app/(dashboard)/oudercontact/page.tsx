'use client'

import { ask } from '@/lib/ask'
// Oudercontact, made easier (2026-12-02, migration 57).
//
// The pupil still books on the parent's behalf: the parent knows when they can
// come, and not every parent opens the app. What changed is everything around it:
//   - staff create an evening's moments in one go (18:00–20:00 every 10 min)
//     instead of one form per moment;
//   - per evening, the teacher sees every pupil of their classes: ingeschreven,
//     nog niet, or niet nodig, can book for a pupil (after a phone call) and print
//     the list;
//   - a pupil sees only their own teachers' moments that are still free
//     (get_free_oudercontact_slots: a pupil cannot see other pupils' bookings).
// The database refuses a booking on a full moment (capacity trigger).

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import { format, parseISO, addMinutes } from 'date-fns'
import { nl } from 'date-fns/locale'
import { CalendarClock, Plus, X, Loader2, Check, Trash2, Printer } from 'lucide-react'

const DUR = [5, 10, 15, 20, 30]
const hhmm = (iso: string) => format(new Date(iso), 'HH:mm')
const dayLabel = (d: string) => {
  const s = format(parseISO(d), 'EEEE d MMMM', { locale: nl })
  return s.charAt(0).toUpperCase() + s.slice(1)
}
const localDate = (iso: string) => format(new Date(iso), 'yyyy-MM-dd')

interface Slot { id: string; teacher_id: string; starts_at: string; ends_at: string; capacity: number; note: string | null }
interface Booking { id: string; slot_id: string; student_id: string }
interface Pupil { id: string; name: string; classes: string }

export default function OudercontactPage() {
  const { profile, loading: profileLoading } = useProfile()
  if (profileLoading || !profile) return <PageLoader />
  return profile.role === 'student' ? <PupilView profile={profile} /> : <StaffView profile={profile} />
}

// ── Pupil ────────────────────────────────────────────────────────────────────

function PupilView({ profile }: { profile: any }) {
  const [free, setFree] = useState<any[]>([])
  const [mine, setMine] = useState<{ id: string; slot: Slot; teacher: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState<unknown>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  async function load() {
    setLoading(true); setLoadErr(null)
    const [{ data: f, error: fErr }, { data: b, error: bErr }] = await Promise.all([
      supabase.rpc('get_free_oudercontact_slots'),
      supabase.from('oudercontact_bookings').select('id, slot_id').eq('student_id', profile.id),
    ])
    if (fErr || bErr) { console.error(fErr || bErr); setLoadErr(fErr || bErr); setLoading(false); return }
    const slotIds = (b ?? []).map((x: any) => x.slot_id)
    const { data: slots, error: sErr } = slotIds.length
      ? await supabase.from('oudercontact_slots').select('id, teacher_id, starts_at, ends_at, capacity, note').in('id', slotIds)
      : { data: [] as any[], error: null }
    if (sErr) { console.error(sErr); setLoadErr(sErr); setLoading(false); return }
    const tIds = Array.from(new Set((slots ?? []).map((s: any) => s.teacher_id)))
    const { data: teachers, error: tErr } = tIds.length
      ? await supabase.from('profiles').select('id, first_name, last_name').in('id', tIds)
      : { data: [] as any[], error: null }
    if (tErr) console.error(tErr)   // names only
    const tName = Object.fromEntries((teachers ?? []).map((t: any) => [t.id, `${t.first_name} ${t.last_name}`]))
    const now = Date.now()
    setMine((b ?? []).map((x: any) => {
      const slot = (slots ?? []).find((s: any) => s.id === x.slot_id)
      return slot ? { id: x.id, slot, teacher: tName[slot.teacher_id] ?? '' } : null
    }).filter((x: any) => x && new Date(x.slot.ends_at).getTime() >= now)
      .sort((a: any, z: any) => a.slot.starts_at.localeCompare(z.slot.starts_at)) as any)
    setFree(f ?? [])
    setLoading(false)
  }
  useEffect(() => { load() }, [])   // eslint-disable-line react-hooks/exhaustive-deps -- load once

  async function book(slotId: string) {
    setBusy(slotId); setMsg(null)
    const { error } = await supabase.from('oudercontact_bookings').insert({ slot_id: slotId, student_id: profile.id, booked_by: profile.id })
    setBusy(null)
    if (error) {
      setMsg({ kind: 'err', text: /volzet/.test(error.message) ? 'Dit moment is net door iemand anders gekozen. Kies een ander moment.' : 'Inschrijven mislukt. Probeer het opnieuw.' })
    } else setMsg({ kind: 'ok', text: 'Ingeschreven. Laat je ouders weten wanneer het gesprek is.' })
    load()
  }
  async function cancel(id: string) {
    if (!await ask('Dit gesprek annuleren?')) return
    setBusy(id); setMsg(null)
    const { error } = await supabase.from('oudercontact_bookings').delete().eq('id', id)
    setBusy(null)
    if (error) { console.error(error); setMsg({ kind: 'err', text: 'Annuleren mislukt.' }); return }
    load()
  }

  if (loading) return <PageLoader />
  if (loadErr) return <div className="max-w-3xl"><h1 className="page-title mb-4">Oudercontact</h1><LoadError error={loadErr} onRetry={load} retrying={loading} /></div>

  // One conversation per teacher: hide a teacher's moments once you have one with them.
  const bookedWith = new Set(mine.map(m => m.slot.teacher_id))
  const open = free.filter((s: any) => !bookedWith.has(s.teacher_id))
  const byTeacher: Record<string, any[]> = {}
  for (const s of open) (byTeacher[s.teacher_name] ??= []).push(s)

  return (
    <div className="animate-slide-up max-w-3xl">
      <div className="page-header mb-6">
        <h1 className="page-title">Oudercontact</h1>
        <p className="page-subtitle">Kies samen met je ouders een moment voor het oudergesprek</p>
      </div>
      {msg && <div role={msg.kind === 'err' ? 'alert' : 'status'} className={`p-3 rounded-xl text-sm mb-4 ${msg.kind === 'err' ? 'bg-red-50 text-red-600 border border-red-200' : 'bg-primary-50 text-primary-700'}`}>{msg.text}</div>}

      {mine.length > 0 && (
        <section className="card p-5 mb-6">
          <h2 className="font-semibold text-gray-900 mb-3">Jouw gesprekken</h2>
          <ul className="space-y-2">
            {mine.map(m => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-green-200 bg-green-50/60 px-3 py-2.5 text-sm">
                <Check size={15} className="text-green-600 flex-shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="font-medium text-gray-900">{dayLabel(localDate(m.slot.starts_at))}, {hhmm(m.slot.starts_at)}–{hhmm(m.slot.ends_at)}</span>
                  <span className="text-gray-600"> · {m.teacher}{m.slot.note ? ` · ${m.slot.note}` : ''}</span>
                </span>
                <button onClick={() => cancel(m.id)} disabled={busy === m.id} className="text-xs text-red-600 hover:text-red-700">Annuleren</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {Object.keys(byTeacher).length === 0 ? (
        <div className="card p-8 text-center">
          <CalendarClock size={32} className="mx-auto mb-3 text-gray-300" />
          <p className="text-gray-500 text-sm">{mine.length ? 'Je hebt bij al je leerkrachten een moment gekozen.' : 'Er zijn nog geen momenten om te kiezen.'}</p>
        </div>
      ) : Object.entries(byTeacher).map(([teacher, slots]) => {
        const byDay: Record<string, any[]> = {}
        for (const s of slots) (byDay[localDate(s.starts_at)] ??= []).push(s)
        return (
          <section key={teacher} className="card p-5 mb-4">
            <h2 className="font-semibold text-gray-900 mb-3">Bij {teacher}</h2>
            {Object.entries(byDay).map(([d, list]) => (
              <div key={d} className="mb-3 last:mb-0">
                <div className="text-sm font-medium text-gray-700 mb-2">{dayLabel(d)}</div>
                <div className="flex flex-wrap gap-2">
                  {list.map((s: any) => (
                    <button key={s.id} onClick={() => book(s.id)} disabled={!!busy}
                      className="text-sm px-3 py-2 rounded-lg border border-primary-200 bg-primary-50 text-primary-700 hover:bg-primary-100 tabular-nums">
                      {busy === s.id ? <Loader2 size={13} className="animate-spin inline" /> : hhmm(s.starts_at)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </section>
        )
      })}
    </div>
  )
}

// ── Teacher / admin ─────────────────────────────────────────────────────────

function StaffView({ profile }: { profile: any }) {
  const isAdmin = ['admin', 'super_admin'].includes(profile.role)
  const [teachers, setTeachers] = useState<{ id: string; name: string }[]>([])
  const [teacherId, setTeacherId] = useState<string>(isAdmin ? '' : profile.id)
  const [slots, setSlots] = useState<Slot[]>([])
  const [bookings, setBookings] = useState<Booking[]>([])
  const [pupils, setPupils] = useState<Pupil[]>([])
  const [skips, setSkips] = useState<{ id: string; student_id: string; on_date: string }[]>([])
  const [day, setDay] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState<unknown>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ date: '', start: '18:00', end: '20:00', minutes: '10', note: '' })

  // Admin: who has classes, i.e. who can hold oudercontact.
  useEffect(() => {
    if (!isAdmin) { setTeachers([{ id: profile.id, name: `${profile.first_name} ${profile.last_name}` }]); return }
    (async () => {
      const { data, error } = await supabase.from('profiles').select('id, first_name, last_name')
        .eq('tenant_id', profile.tenant_id).eq('role', 'teacher').eq('is_active', true).order('last_name')
      if (error) { console.error(error); setLoadErr(error); return }
      const list = (data ?? []).map((t: any) => ({ id: t.id, name: `${t.first_name} ${t.last_name}` }))
      setTeachers(list)
      if (list.length && !teacherId) setTeacherId(list[0].id)
      if (!list.length) setLoading(false)
    })()
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps -- once

  useEffect(() => { if (teacherId) load() }, [teacherId])   // eslint-disable-line react-hooks/exhaustive-deps -- per teacher

  async function load(keepDay = false) {
    setLoading(true); setLoadErr(null)
    const today = format(new Date(), 'yyyy-MM-dd')
    const { data: s, error: sErr } = await supabase.from('oudercontact_slots')
      .select('id, teacher_id, starts_at, ends_at, capacity, note').eq('teacher_id', teacherId)
      .gte('starts_at', `${today}T00:00:00`).order('starts_at')
    if (sErr) { console.error(sErr); setLoadErr(sErr); setLoading(false); return }
    const ids = (s ?? []).map((x: any) => x.id)
    const [{ data: b, error: bErr }, { data: ct, error: ctErr }, { data: sk, error: skErr }] = await Promise.all([
      ids.length ? supabase.from('oudercontact_bookings').select('id, slot_id, student_id').in('slot_id', ids) : Promise.resolve({ data: [] as any[], error: null }),
      supabase.from('class_teachers').select('class_id').eq('teacher_id', teacherId),
      supabase.from('oudercontact_skips').select('id, student_id, on_date').eq('teacher_id', teacherId).gte('on_date', today),
    ])
    const err = bErr || ctErr || skErr
    if (err) { console.error(err); setLoadErr(err); setLoading(false); return }
    // The teacher's pupils, with their class (and group) for the list.
    const classIds = (ct ?? []).map((r: any) => r.class_id)
    const [{ data: cls, error: cErr }, { data: cs, error: csErr }] = await Promise.all([
      classIds.length ? supabase.from('classes').select('id, name, group_id').in('id', classIds).eq('is_archived', false) : Promise.resolve({ data: [] as any[], error: null }),
      classIds.length ? supabase.from('class_students').select('class_id, student_id').in('class_id', classIds) : Promise.resolve({ data: [] as any[], error: null }),
    ])
    if (cErr || csErr) { console.error(cErr || csErr); setLoadErr(cErr || csErr); setLoading(false); return }
    const live = new Set((cls ?? []).map((c: any) => c.id))
    const gIds = Array.from(new Set((cls ?? []).map((c: any) => c.group_id).filter(Boolean)))
    const sIds = Array.from(new Set((cs ?? []).filter((r: any) => live.has(r.class_id)).map((r: any) => r.student_id)))
    const [{ data: groups, error: gErr }, { data: people, error: pErr }] = await Promise.all([
      gIds.length ? supabase.from('groups').select('id, name').in('id', gIds) : Promise.resolve({ data: [] as any[], error: null }),
      sIds.length ? supabase.from('profiles').select('id, first_name, last_name').in('id', sIds).eq('is_active', true).order('last_name') : Promise.resolve({ data: [] as any[], error: null }),
    ])
    if (gErr || pErr) { console.error(gErr || pErr); setLoadErr(gErr || pErr); setLoading(false); return }
    const gName = Object.fromEntries((groups ?? []).map((g: any) => [g.id, g.name]))
    const clsLabel = Object.fromEntries((cls ?? []).map((c: any) => [c.id, c.group_id && gName[c.group_id] ? `${gName[c.group_id]} · ${c.name}` : c.name]))
    setPupils((people ?? []).map((p: any) => ({
      id: p.id, name: `${p.first_name} ${p.last_name}`,
      classes: (cs ?? []).filter((r: any) => r.student_id === p.id && live.has(r.class_id)).map((r: any) => clsLabel[r.class_id]).join(', '),
    })))
    setSlots((s ?? []) as Slot[]); setBookings((b ?? []) as Booking[]); setSkips((sk ?? []) as any)
    const days = Array.from(new Set((s ?? []).map((x: any) => localDate(x.starts_at))))
    if (!keepDay || !days.includes(day)) setDay(days[0] ?? '')
    setLoading(false)
  }

  // ── create an evening ──
  const preview = useMemo(() => {
    if (!form.date || !form.start || !form.end) return []
    const step = parseInt(form.minutes) || 10
    const out: Date[] = []
    let t = new Date(`${form.date}T${form.start}`)
    const end = new Date(`${form.date}T${form.end}`)
    while (addMinutes(t, step) <= end && out.length < 100) { out.push(t); t = addMinutes(t, step) }
    return out
  }, [form])

  async function createEvening() {
    if (!preview.length) { setMsg({ kind: 'err', text: 'Kies een datum en een tijd "tot" die na "van" ligt.' }); return }
    setBusy('create'); setMsg(null)
    const step = parseInt(form.minutes) || 10
    // Two families must not get the same teacher at the same time.
    const { data: there, error: thereErr } = await supabase.from('oudercontact_slots').select('starts_at, ends_at')
      .eq('teacher_id', teacherId)
      .lt('starts_at', addMinutes(preview[preview.length - 1], step).toISOString()).gt('ends_at', preview[0].toISOString())
    if (thereErr) { setBusy(null); console.error(thereErr); setMsg({ kind: 'err', text: 'Momenten aanmaken mislukt.' }); return }
    const free = preview.filter(t => !(there ?? []).some((s: any) => new Date(s.starts_at) < addMinutes(t, step) && new Date(s.ends_at) > t))
    const skipped = preview.length - free.length
    if (!free.length) { setBusy(null); setMsg({ kind: 'err', text: 'Op die uren zijn er al momenten voor deze leerkracht. Er is niets aangemaakt.' }); await load(true); return }
    const { error } = await supabase.from('oudercontact_slots').insert(free.map(t => ({
      tenant_id: profile.tenant_id, teacher_id: teacherId,
      starts_at: t.toISOString(), ends_at: addMinutes(t, step).toISOString(),
      capacity: 1, note: form.note.trim() || null,
    })))
    setBusy(null)
    if (error) { console.error(error); setMsg({ kind: 'err', text: 'Momenten aanmaken mislukt.' }); return }
    setMsg({ kind: 'ok', text: `${free.length} ${free.length === 1 ? 'moment' : 'momenten'} aangemaakt op ${dayLabel(form.date)}.${skipped ? ` ${skipped} overgeslagen: die uren waren er al.` : ''}` })
    setShowForm(false); setDay(form.date)
    await load(true); setDay(form.date)
  }

  async function removeSlot(id: string) {
    if (!(await ask('Dit moment verwijderen?'))) return
    // A family can have booked it since this page was loaded; their booking would go with it.
    const { data, error } = await supabase.from('oudercontact_bookings').select('id').eq('slot_id', id).limit(1)
    if (error) { console.error(error); setMsg({ kind: 'err', text: 'Verwijderen mislukt. Probeer het opnieuw.' }); return }
    if (data?.length) { await load(true); setMsg({ kind: 'err', text: 'Dit moment is intussen ingenomen. Het is niet verwijderd.' }); return }
    await act(id, () => supabase.from('oudercontact_slots').delete().eq('id', id))
  }

  async function act(key: string, run: () => PromiseLike<{ error: any }>, okText?: string) {
    setBusy(key); setMsg(null)
    const { error } = await run()
    setBusy(null)
    if (error) {
      console.error(error)
      setMsg({ kind: 'err', text: /volzet/.test(error.message ?? '') ? 'Dat moment is net ingenomen. Kies een ander.' : 'Opslaan mislukt. Probeer het opnieuw.' })
    } else if (okText) setMsg({ kind: 'ok', text: okText })
    await load(true)
  }

  if (loading && !slots.length && !loadErr) return <PageLoader />
  if (loadErr) return <div className="max-w-4xl"><h1 className="page-title mb-4">Oudercontact</h1><LoadError error={loadErr} onRetry={() => load()} retrying={loading} /></div>

  const days = Array.from(new Set(slots.map(s => localDate(s.starts_at))))
  const daySlots = slots.filter(s => localDate(s.starts_at) === day)
  const dayIds = new Set(daySlots.map(s => s.id))
  const dayBookings = bookings.filter(b => dayIds.has(b.slot_id))
  const bookingOf = (pid: string) => dayBookings.find(b => b.student_id === pid)
  const skipOf = (pid: string) => skips.find(k => k.student_id === pid && k.on_date === day)
  const freeSlots = daySlots.filter(s => bookings.filter(b => b.slot_id === s.id).length < s.capacity)
  const counts = {
    booked: pupils.filter(p => bookingOf(p.id)).length,
    skip: pupils.filter(p => !bookingOf(p.id) && skipOf(p.id)).length,
  }
  const pupilName = Object.fromEntries(pupils.map(p => [p.id, p.name]))
  const teacherName = teachers.find(t => t.id === teacherId)?.name ?? ''

  return (
    <div className="animate-slide-up max-w-4xl">
      <div className="page-header flex flex-wrap items-start justify-between gap-3 mb-6">
        <div>
          <h1 className="page-title">Oudercontact</h1>
          <p className="page-subtitle">Momenten aanmaken en zien wie al gekozen heeft</p>
        </div>
        <div className="flex gap-2 no-print">
          {/* Its own page, outside the dashboard: printing in here cut the list off after page 1. */}
          {day && (
            <a href={`/afdrukken/oudercontact?teacher=${teacherId}&day=${day}`} target="_blank" rel="noopener"
              className="btn-secondary text-sm"><Printer size={14} /> Afdrukken</a>
          )}
          {!showForm && teacherId && (
            <button onClick={() => { setMsg(null); setShowForm(true) }} className="btn-primary text-sm"><Plus size={14} /> Momenten aanmaken</button>
          )}
        </div>
      </div>

      {isAdmin && teachers.length > 0 && (
        <div className="mb-4 no-print">
          <label className="label" htmlFor="oc-teacher">Leerkracht</label>
          <select id="oc-teacher" value={teacherId} onChange={e => setTeacherId(e.target.value)} className="input w-auto">
            {teachers.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
      )}

      {msg && <div role={msg.kind === 'err' ? 'alert' : 'status'} className={`no-print p-3 rounded-xl text-sm mb-4 ${msg.kind === 'err' ? 'bg-red-50 text-red-600 border border-red-200' : 'bg-primary-50 text-primary-700'}`}>{msg.text}</div>}

      {showForm && (
        <div className="card p-5 mb-6 space-y-3 no-print">
          <h2 className="font-semibold text-gray-900">Momenten aanmaken{isAdmin ? ` voor ${teacherName}` : ''}</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="col-span-2 sm:col-span-1">
              <label className="label" htmlFor="oc-date">Datum</label>
              <input id="oc-date" type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))} className="input" />
            </div>
            <div>
              <label className="label" htmlFor="oc-start">Van</label>
              <input id="oc-start" type="time" value={form.start} onChange={e => setForm(p => ({ ...p, start: e.target.value }))} className="input" />
            </div>
            <div>
              <label className="label" htmlFor="oc-end">Tot</label>
              <input id="oc-end" type="time" value={form.end} onChange={e => setForm(p => ({ ...p, end: e.target.value }))} className="input" />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="label" htmlFor="oc-min">Minuten per gesprek</label>
              <select id="oc-min" value={form.minutes} onChange={e => setForm(p => ({ ...p, minutes: e.target.value }))} className="input">
                {DUR.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="oc-note">Lokaal of opmerking <span className="text-gray-400">(optioneel)</span></label>
            <input id="oc-note" type="text" value={form.note} onChange={e => setForm(p => ({ ...p, note: e.target.value }))} placeholder="Bijv. Lokaal 2" className="input" />
          </div>
          <p className="text-sm text-gray-600">
            {preview.length
              ? <>Maakt <b>{preview.length} momenten</b>: {preview.slice(0, 4).map(t => format(t, 'HH:mm')).join(', ')}{preview.length > 4 ? ` … ${format(preview[preview.length - 1], 'HH:mm')}` : ''}.</>
              : 'Kies een datum en de tijden.'}
          </p>
          <div className="flex gap-2">
            <button onClick={createEvening} disabled={busy === 'create' || !preview.length} className="btn-primary text-sm">
              {busy === 'create' ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Aanmaken
            </button>
            <button onClick={() => setShowForm(false)} className="btn-secondary text-sm">Annuleren</button>
          </div>
        </div>
      )}

      {!days.length ? (
        <div className="card p-8 text-center">
          <CalendarClock size={32} className="mx-auto mb-3 text-gray-300" />
          <p className="text-gray-500 text-sm">Nog geen momenten. Klik op "Momenten aanmaken" om een avond in te plannen.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 mb-4 no-print" role="tablist" aria-label="Kies een avond">
            {days.map(d => (
              <button key={d} role="tab" aria-selected={d === day} onClick={() => setDay(d)}
                className={d === day ? 'btn-primary text-sm' : 'btn-secondary text-sm'}>{dayLabel(d)}</button>
            ))}
          </div>

          <p className="text-sm text-gray-600 mb-4">
            <b>{counts.booked}</b> ingeschreven · <b>{counts.skip}</b> niet nodig · <b>{pupils.length - counts.booked - counts.skip}</b> nog niet
            {' '}<span className="text-gray-400">({freeSlots.length} van {daySlots.length} momenten vrij)</span>
          </p>

          <div className="grid gap-6 lg:grid-cols-2">
            <section className="card p-5">
              <h3 className="font-semibold text-gray-900 mb-3">Momenten</h3>
              <ul className="divide-y divide-border">
                {daySlots.map(s => {
                  const b = bookings.filter(x => x.slot_id === s.id)
                  return (
                    <li key={s.id} className="flex items-center gap-3 py-2 text-sm">
                      <span className="tabular-nums font-medium w-24 flex-shrink-0">{hhmm(s.starts_at)}–{hhmm(s.ends_at)}</span>
                      <span className="flex-1 min-w-0 truncate">
                        {b.length ? b.map(x => pupilName[x.student_id] ?? 'Leerling').join(', ') : <span className="text-gray-400">vrij</span>}
                      </span>
                      {b.map(x => (
                        <button key={x.id} onClick={() => act(x.id, () => supabase.from('oudercontact_bookings').delete().eq('id', x.id))}
                          className="no-print p-1 text-gray-400 hover:text-red-500" aria-label={`Inschrijving van ${pupilName[x.student_id] ?? 'leerling'} annuleren`}><X size={14} /></button>
                      ))}
                      {!b.length && (
                        <button onClick={() => removeSlot(s.id)}
                          className="no-print p-1 text-gray-400 hover:text-red-500" aria-label={`Moment ${hhmm(s.starts_at)} verwijderen`}><Trash2 size={14} /></button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>

            <section className="card p-5">
              <h3 className="font-semibold text-gray-900 mb-3">Leerlingen</h3>
              {!pupils.length && <p className="text-sm text-gray-500">Deze leerkracht heeft nog geen leerlingen.</p>}
              <ul className="divide-y divide-border">
                {pupils.map(p => {
                  const b = bookingOf(p.id)
                  const sk = !b && skipOf(p.id)
                  const slot = b && slots.find(s => s.id === b.slot_id)
                  return (
                    <li key={p.id} className="py-2 text-sm flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="flex-1 min-w-[9rem]">
                        <span className="font-medium text-gray-800">{p.name}</span>
                        {p.classes && <span className="block text-xs text-gray-500">{p.classes}</span>}
                      </span>
                      {slot ? (
                        <span className="badge bg-green-100 text-green-700">{hhmm(slot.starts_at)}</span>
                      ) : sk ? (
                        <>
                          <span className="badge bg-gray-100 text-gray-600">Niet nodig</span>
                          <button onClick={() => act(sk.id, () => supabase.from('oudercontact_skips').delete().eq('id', sk.id))}
                            className="no-print text-xs text-primary-600 hover:text-primary-700">Toch nodig</button>
                        </>
                      ) : (
                        <span className="flex items-center gap-2 no-print">
                          <span className="badge bg-amber-100 text-amber-800">Nog niet</span>
                          {freeSlots.length > 0 && (
                            <select value="" aria-label={`Moment kiezen voor ${p.name}`} disabled={!!busy}
                              onChange={e => { const v = e.target.value; if (v) act(`b-${p.id}`, () => supabase.from('oudercontact_bookings').insert({ slot_id: v, student_id: p.id, booked_by: profile.id }), `${p.name} ingepland.`) }}
                              className="input text-xs py-1 w-auto">
                              <option value="">Inplannen…</option>
                              {freeSlots.map(s => <option key={s.id} value={s.id}>{hhmm(s.starts_at)}</option>)}
                            </select>
                          )}
                          <button onClick={() => act(`s-${p.id}`, () => supabase.from('oudercontact_skips').insert({ tenant_id: profile.tenant_id, teacher_id: teacherId, student_id: p.id, on_date: day, created_by: profile.id }))}
                            disabled={!!busy} className="text-xs text-gray-600 hover:text-gray-900">Niet nodig</button>
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          </div>
        </>
      )}
    </div>
  )
}
