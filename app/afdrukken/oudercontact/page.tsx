'use client'

// The list for one oudercontact evening, to print: /afdrukken/oudercontact?teacher=<id>&day=<yyyy-mm-dd>
//
// A top-level route, outside the dashboard layout, for the same reason as
// /afdrukken/rapporten: the layout scrolls inside a fixed-height box, and
// printing from in there cut the list off after the first page (2026-12-03:
// 26 pupils, the PDF stopped at the 7th, and every "nog niet" status was hidden).
// RLS decides what a teacher may read; a teacher asking for a colleague's
// evening gets the moments but no bookings.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { getSupabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { format, parseISO, addDays } from 'date-fns'
import { nl } from 'date-fns/locale'
import { Printer, Loader2 } from 'lucide-react'

const STAFF = ['admin', 'super_admin', 'teacher']
const hhmm = (iso: string) => format(new Date(iso), 'HH:mm')

interface Row { time: string; pupil: string; cls: string }
interface Person { name: string; cls: string }

export default function OudercontactAfdrukkenPage() {
  const { profile, loading: profileLoading } = useProfile()
  const router = useRouter()
  const [err, setErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [head, setHead] = useState({ school: '', teacher: '', day: '' })
  const [rows, setRows] = useState<Row[]>([])
  const [notYet, setNotYet] = useState<Person[]>([])
  const [skipped, setSkipped] = useState<Person[]>([])

  useEffect(() => {
    if (profileLoading) return
    if (!profile) { router.push('/login'); return }
    if (!STAFF.includes(profile.role)) { router.push('/oudercontact'); return }
    load().catch(e => { console.error(e); setErr('De lijst laden mislukt. Probeer het opnieuw.'); setLoading(false) })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once the profile is known
  }, [profileLoading, profile, router])

  async function load() {
    const supabase = getSupabase()
    const params = new URLSearchParams(window.location.search)
    const teacherId = params.get('teacher') ?? ''
    const day = params.get('day') ?? ''
    if (!teacherId || !/^\d{4}-\d{2}-\d{2}$/.test(day)) { setErr('Geen avond gekozen.'); setLoading(false); return }
    const from = new Date(`${day}T00:00:00`), to = addDays(from, 1)

    const must = <T,>(r: { data: T | null; error: any }): T => { if (r.error) throw r.error; return (r.data ?? []) as T }
    const [slots, teacher, tenant, ct, skips] = await Promise.all([
      supabase.from('oudercontact_slots').select('id, starts_at, ends_at').eq('teacher_id', teacherId)
        .gte('starts_at', from.toISOString()).lt('starts_at', to.toISOString()).order('starts_at').then(must<any[]>),
      supabase.from('profiles').select('first_name, last_name').eq('id', teacherId).maybeSingle().then(r => { if (r.error) throw r.error; return r.data }),
      supabase.from('tenants').select('name').eq('id', profile!.tenant_id).maybeSingle().then(r => { if (r.error) throw r.error; return r.data }),
      supabase.from('class_teachers').select('class_id').eq('teacher_id', teacherId).then(must<any[]>),
      supabase.from('oudercontact_skips').select('student_id').eq('teacher_id', teacherId).eq('on_date', day).then(must<any[]>),
    ])
    const slotIds = slots.map(s => s.id)
    const classIds = ct.map(r => r.class_id)
    const [bookings, classes, members] = await Promise.all([
      slotIds.length ? supabase.from('oudercontact_bookings').select('slot_id, student_id').in('slot_id', slotIds).then(must<any[]>) : Promise.resolve([] as any[]),
      classIds.length ? supabase.from('classes').select('id, name, group_id').in('id', classIds).eq('is_archived', false).then(must<any[]>) : Promise.resolve([] as any[]),
      classIds.length ? supabase.from('class_students').select('class_id, student_id').in('class_id', classIds).then(must<any[]>) : Promise.resolve([] as any[]),
    ])
    const live = new Set(classes.map(c => c.id))
    const groupIds = Array.from(new Set(classes.map(c => c.group_id).filter(Boolean)))
    const pupilIds = Array.from(new Set([...members.filter(m => live.has(m.class_id)).map(m => m.student_id), ...bookings.map(b => b.student_id)]))
    const [groups, people] = await Promise.all([
      groupIds.length ? supabase.from('groups').select('id, name').in('id', groupIds).then(must<any[]>) : Promise.resolve([] as any[]),
      pupilIds.length ? supabase.from('profiles').select('id, first_name, last_name, is_active').in('id', pupilIds).then(must<any[]>) : Promise.resolve([] as any[]),
    ])
    const gName = Object.fromEntries(groups.map(g => [g.id, g.name]))
    const clsName = Object.fromEntries(classes.map(c => [c.id, c.group_id && gName[c.group_id] ? `${gName[c.group_id]} · ${c.name}` : c.name]))
    const name = Object.fromEntries(people.map(p => [p.id, `${p.first_name} ${p.last_name}`]))
    const clsOf = (id: string) => members.filter(m => m.student_id === id && live.has(m.class_id)).map(m => clsName[m.class_id]).join(', ')

    setHead({
      school: tenant?.name ?? '',
      teacher: teacher ? `${teacher.first_name} ${teacher.last_name}` : '',
      day: (() => { const s = format(parseISO(day), 'EEEE d MMMM yyyy', { locale: nl }); return s.charAt(0).toUpperCase() + s.slice(1) })(),
    })
    setRows(slots.map(s => {
      const b = bookings.find(x => x.slot_id === s.id)
      return { time: `${hhmm(s.starts_at)}–${hhmm(s.ends_at)}`, pupil: b ? name[b.student_id] ?? 'Leerling' : '', cls: b ? clsOf(b.student_id) : '' }
    }))
    const booked = new Set(bookings.map(b => b.student_id))
    const skip = new Set(skips.map(s => s.student_id))
    const roster = people.filter(p => p.is_active !== false && members.some(m => m.student_id === p.id && live.has(m.class_id)))
      .sort((a, b) => `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`, 'nl'))
    setNotYet(roster.filter(p => !booked.has(p.id) && !skip.has(p.id)).map(p => ({ name: name[p.id], cls: clsOf(p.id) })))
    setSkipped(roster.filter(p => !booked.has(p.id) && skip.has(p.id)).map(p => ({ name: name[p.id], cls: clsOf(p.id) })))
    setLoading(false)
  }

  if (profileLoading || (loading && !err)) {
    return <div className="flex h-dvh items-center justify-center text-sm text-gray-500 gap-2"><Loader2 size={16} className="animate-spin" /> Laden…</div>
  }

  return (
    <div className="oc-afdruk">
      <style>{`
        body { background:#e5e7eb; }
        .oc-doc { background:#fff; color:#111827; width:210mm; max-width:100%; margin:0 auto 16px; padding:14mm; box-sizing:border-box;
                  font-family:"Segoe UI",Inter,Arial,sans-serif; box-shadow:0 1px 4px rgba(0,0,0,.15); }
        .oc-doc h1 { font-size:20px; margin:0; }
        .oc-doc .sub { color:#4b5563; font-size:13px; margin:2px 0 14px; }
        .oc-doc table { width:100%; border-collapse:collapse; font-size:13px; }
        .oc-doc th { text-align:left; font-size:12px; color:#4b5563; border-bottom:2px solid #111827; padding:6px 8px; }
        .oc-doc td { border-bottom:1px solid #d1d5db; padding:7px 8px; vertical-align:top; }
        .oc-doc td.time { white-space:nowrap; font-variant-numeric:tabular-nums; font-weight:600; width:24mm; }
        .oc-doc td.free { color:#9ca3af; }
        .oc-doc td.note { width:45mm; }
        .oc-doc tr { break-inside:avoid; }
        .oc-doc h2 { font-size:14px; margin:18px 0 6px; }
        .oc-doc ul { margin:0; padding:0; list-style:none; columns:2; column-gap:10mm; font-size:13px; }
        .oc-doc li { break-inside:avoid; padding:3px 0; border-bottom:1px solid #e5e7eb; }
        .oc-doc li span { color:#6b7280; font-size:11px; display:block; }
        @media print {
          body { background:#fff; }
          .no-print { display:none !important; }
          .oc-doc { margin:0; box-shadow:none; width:auto; padding:0; }
          @page { size:A4; margin:12mm; }
        }
      `}</style>

      <div className="print-toolbar no-print sticky top-0 z-10 bg-white border-b border-gray-200 mb-4 flex flex-wrap items-center gap-3">
        <button onClick={() => window.print()} disabled={!!err} className="btn-primary text-sm flex items-center gap-1.5">
          <Printer size={14} /> Afdrukken / PDF
        </button>
        <span className="text-xs text-gray-500">Kies in het afdrukvenster &quot;Opslaan als PDF&quot; voor een bestand.</span>
      </div>

      {err ? <p className="no-print text-center text-sm text-red-600 py-8">{err}</p> : (
        <div className="oc-doc">
          <h1>Oudercontact — {head.teacher}</h1>
          <p className="sub">{head.day}{head.school ? ` · ${head.school}` : ''} · {rows.filter(r => r.pupil).length} ingeschreven · {skipped.length} niet nodig · {notYet.length} nog niet</p>

          <table>
            <thead><tr><th>Uur</th><th>Leerling</th><th>Klas</th><th>Notities</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="time">{r.time}</td>
                  <td className={r.pupil ? '' : 'free'}>{r.pupil || 'vrij'}</td>
                  <td>{r.cls}</td>
                  <td className="note"></td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={4} className="free">Geen momenten op deze dag.</td></tr>}
            </tbody>
          </table>

          <h2>Nog geen moment gekozen ({notYet.length})</h2>
          {notYet.length ? <ul>{notYet.map((p, i) => <li key={i}>{p.name}<span>{p.cls}</span></li>)}</ul> : <p className="sub">Iedereen heeft gekozen of is &quot;niet nodig&quot;.</p>}

          {skipped.length > 0 && (<>
            <h2>Niet nodig ({skipped.length})</h2>
            <ul>{skipped.map((p, i) => <li key={i}>{p.name}<span>{p.cls}</span></li>)}</ul>
          </>)}
        </div>
      )}
    </div>
  )
}
