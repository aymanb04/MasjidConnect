'use client'

// Beheer → Contactgegevens ouders: the parents' e-mail and phone of every pupil
// on one page, so an admin does not have to open each dossier. Same fields as
// the dossier (student_details). Admin only.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, Check, ClipboardPaste, Loader2, Search } from 'lucide-react'
import { getSupabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { readAll } from '@/lib/rapport'
import { loadGroupsByStudent, loadParentContacts } from '@/lib/user-list'
import { emailHint, emailProblem, matchPaste, type PupilContact } from '@/lib/parent-contacts'
import { PageLoader, LoadError } from '@/components/ui/PageShell'

type Field = 'email' | 'phone'

/** Saves when left. Follows a value that changed elsewhere, but never while somebody is typing in it. */
function ContactInput({ value, onSave, ...props }: { value: string; onSave: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'>) {
  const [draft, setDraft] = useState(value)
  const focused = useRef(false)
  useEffect(() => { if (!focused.current) setDraft(value) }, [value])
  return (
    <input {...props} value={draft} onChange={e => setDraft(e.target.value)}
      onFocus={() => { focused.current = true }}
      onBlur={() => { focused.current = false; onSave(draft) }}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
  )
}

const COLUMN = { email: 'parent_email', phone: 'parent_phone' } as const

export default function ParentContactsPage() {
  const { profile, loading: profileLoading } = useProfile()
  const router = useRouter()
  const [pupils, setPupils] = useState<PupilContact[]>([])
  const [inactive, setInactive] = useState<{ first: string; last: string }[]>([])
  const [only, setOnly] = useState<'missing' | 'all'>('missing')
  const [group, setGroup] = useState('')
  const [search, setSearch] = useState('')
  // Who had no address when the list was made: a row must not vanish while it is being filled in.
  const [missing, setMissing] = useState<Set<string>>(new Set())
  const [state, setState] = useState<Record<string, 'busy' | 'ok' | 'err' | 'bad'>>({})
  const [pasting, setPasting] = useState(false)
  const [pasted, setPasted] = useState('')
  const [pasteBusy, setPasteBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState<unknown>(null)

  useEffect(() => {
    if (!profile) return
    if (profile.role !== 'admin') { router.push('/dashboard'); return }
    load()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per person
  }, [profile?.id])

  async function load() {
    setLoading(true); setLoadErr(null)
    const supabase = getSupabase(), tid = profile!.tenant_id!
    try {
      const [everyone, groups] = await Promise.all([
        readAll<{ id: string; first_name: string | null; last_name: string | null; is_active: boolean }>([tid], (ids, a, b) => supabase.from('profiles')
          .select('id, first_name, last_name, is_active').in('tenant_id', ids).eq('role', 'student').order('id').range(a, b)),
        loadGroupsByStudent(supabase, tid),
      ])
      const people = everyone.filter(p => p.is_active)
      setInactive(everyone.filter(p => !p.is_active).map(p => ({ first: p.first_name ?? '', last: p.last_name ?? '' })))
      const contacts = await loadParentContacts(supabase, people.map(p => p.id))
      const list = people.map(p => ({
        id: p.id, name: `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim(), first: p.first_name ?? '', last: p.last_name ?? '', groups: groups[p.id] ?? '',
        email: contacts[p.id]?.email ?? '', phone: contacts[p.id]?.phone ?? '',
      })).sort((a, b) => a.groups.localeCompare(b.groups, 'nl', { numeric: true }) || a.name.localeCompare(b.name, 'nl'))
      setPupils(list)
      setMissing(new Set(list.filter(p => !p.email).map(p => p.id)))
    } catch (e) { console.error('[ouders]', e); setLoadErr(e) }
    finally { setLoading(false) }
  }

  async function store(rows: { id: string; email?: string; phone?: string }[]): Promise<boolean> {
    // Only the columns named here change; the rest of the dossier stays.
    for (const fields of [['email', 'phone'], ['email'], ['phone']] as Field[][]) {
      const same = rows.filter(r => (['email', 'phone'] as Field[]).every(f => (r[f] !== undefined) === fields.includes(f)))
      if (!same.length) continue
      const { data, error } = await getSupabase().from('student_details')
        .upsert(same.map(r => ({ student_id: r.id, tenant_id: profile!.tenant_id, ...Object.fromEntries(fields.map(f => [COLUMN[f], r[f] || null])) })), { onConflict: 'student_id' })
        .select('student_id')
      if (error || data?.length !== same.length) { console.error('[ouders] save', error ?? 'rows missing'); return false }
      setPupils(ps => ps.map(p => { const r = same.find(x => x.id === p.id); return r ? { ...p, ...Object.fromEntries(fields.map(f => [f, r[f]])) } : p }))
    }
    return true
  }

  async function saveCell(p: PupilContact, field: Field, raw: string) {
    const value = raw.trim(), key = `${p.id}:${field}`
    const mark = (s: 'busy' | 'ok' | 'err' | 'bad') => setState(x => ({ ...x, [key]: s }))
    if (field === 'email' && emailProblem(value)) { mark('bad'); return }
    if (value === p[field]) { setState(x => { const n = { ...x }; if (n[key] !== 'ok') delete n[key]; return n }); return }
    mark('busy')
    mark(await store([{ id: p.id, [field]: value }]) ? 'ok' : 'err')
  }

  const found = useMemo(() => matchPaste(pasted, pupils, inactive), [pasted, pupils, inactive])
  async function savePaste() {
    setPasteBusy(true)
    // Somebody may have filled in a dossier since this page was opened: look
    // again, so what is there now is not replaced.
    let ok = false, n = 0
    try {
      const now = await loadParentContacts(getSupabase(), found.fill.map(f => f.id))
      const fresh = pupils.map(p => found.fill.some(f => f.id === p.id) ? { ...p, email: now[p.id]?.email ?? '', phone: now[p.id]?.phone ?? '' } : p)
      setPupils(fresh)
      const { fill } = matchPaste(pasted, fresh, inactive)
      n = fill.length
      ok = await store(fill)
    } catch (e) { console.error('[ouders] paste', e) }
    setPasteBusy(false)
    if (ok) { setPasted(''); setPasting(false) }
    setMsg(ok ? { ok, text: `Gegevens van ${n} ${n === 1 ? 'leerling' : 'leerlingen'} ingevuld.` }
              : { ok, text: 'Niet alles is opgeslagen. Vernieuw de pagina en probeer het opnieuw.' })
  }

  if (profileLoading || !profile || profile.role !== 'admin' || loading) return <PageLoader />
  const back = (
    <Link href="/beheer" className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4 transition-colors">
      <ArrowLeft size={15} /> Terug naar beheer
    </Link>
  )
  if (loadErr) return <div>{back}<LoadError error={loadErr} onRetry={load} retrying={loading} /></div>

  const withMail = pupils.filter(p => p.email).length
  const groupNames = Array.from(new Set(pupils.flatMap(p => p.groups.split(', ')).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'nl', { numeric: true }))
  const q = search.trim().toLowerCase()
  const shown = pupils.filter(p => (only === 'all' || missing.has(p.id)) && (!group || p.groups.split(', ').includes(group)) && (!q || p.name.toLowerCase().includes(q)))

  const cell = (p: PupilContact, field: Field) => {
    const s = state[`${p.id}:${field}`], label = field === 'email' ? 'E-mail ouder' : 'Telefoon ouder'
    const hint = field === 'email' ? emailHint(p.email) : null
    return (
      <div className="flex-1 min-w-0">
        <div className="relative">
          <ContactInput value={p[field]} type={field === 'email' ? 'email' : 'tel'} placeholder={label} autoComplete="off"
            aria-label={`${label} van ${p.name}`} aria-invalid={s === 'bad'} className="input pr-9"
            onSave={v => saveCell(p, field, v)} />
          <span className="absolute right-3 top-1/2 -translate-y-1/2" role="status">
            {s === 'busy' && <Loader2 size={14} className="animate-spin text-gray-400" />}
            {s === 'ok' && <><Check size={15} className="text-green-600" /><span className="sr-only">Opgeslagen</span></>}
          </span>
        </div>
        {s === 'bad' && <p role="alert" className="mt-1 text-xs text-red-700">Dit is geen geldig e-mailadres. Het is niet opgeslagen.</p>}
        {s === 'err' && <p role="alert" className="mt-1 text-xs text-red-700">Opslaan mislukt. Probeer het opnieuw.</p>}
        {hint && s !== 'bad' && (
          <p className="mt-1 text-xs text-amber-800">
            Bedoel je <button className="font-semibold underline" onClick={() => saveCell(p, 'email', hint)}>{hint}</button>?
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="animate-slide-up max-w-4xl">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
        <div>
          <h1 className="page-title">Contactgegevens ouders</h1>
          <p className="page-subtitle">{withMail} van {pupils.length} leerlingen hebben een e-mailadres van een ouder</p>
        </div>
        <button onClick={() => { setPasting(!pasting); setMsg(null) }} className="btn-secondary" aria-expanded={pasting}>
          <ClipboardPaste size={15} /> Plakken uit Excel
        </button>
      </div>

      {msg && <p role="status" className={`mb-4 rounded-xl px-3.5 py-2.5 text-sm ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}

      {pasting && (
        <div className="card p-4 sm:p-5 mb-6">
          <label htmlFor="paste" className="label">Plak hier de kolommen naam, e-mail en telefoon</label>
          <textarea id="paste" rows={5} className="input font-mono text-sm" value={pasted} onChange={e => setPasted(e.target.value)}
            placeholder={'Yassin El Amrani\touder@voorbeeld.be\t0470 12 34 56'} />
          <p className="mt-1 text-xs text-gray-500">De naam is die van de leerling. Alleen lege velden worden ingevuld; wat er al staat, blijft staan.</p>
          {pasted.trim() && (
            <div className="mt-3 text-sm">
              <p className="text-gray-800">{found.fill.length} {found.fill.length === 1 ? 'leerling wordt' : 'leerlingen worden'} ingevuld{found.skipped.length > 0 && `, ${found.skipped.length} ${found.skipped.length === 1 ? 'regel' : 'regels'} overgeslagen`}.</p>
              {found.skipped.length > 0 && (
                <ul className="mt-2 max-h-40 overflow-y-auto rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600 space-y-1">
                  {found.skipped.map((s, i) => <li key={i} className="break-words">{s.line.replace(/\t/g, ' · ')} — {s.why}</li>)}
                </ul>
              )}
              {found.fill.length > 0 && (
                <ul className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-border divide-y divide-border text-xs">
                  {found.fill.map(f => (
                    <li key={f.id} className="px-3 py-1.5 break-words">
                      <span className="font-medium text-gray-800">{f.name}</span>{' '}
                      <span className="text-gray-600">{[f.email, f.phone].filter(Boolean).join(' · ')}</span>
                    </li>
                  ))}
                </ul>
              )}
              <button onClick={savePaste} disabled={pasteBusy || !found.fill.length} className="btn-primary mt-3">
                {pasteBusy ? <><Loader2 size={15} className="animate-spin" /> Opslaan…</> : 'Invullen'}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div role="radiogroup" aria-label="Welke leerlingen" className="inline-flex rounded-lg border border-border overflow-hidden bg-white">
          {([['missing', 'Zonder e-mail'], ['all', 'Alle']] as const).map(([k, label]) => (
            <button key={k} role="radio" aria-checked={only === k}
              onClick={() => { setOnly(k); setMissing(new Set(pupils.filter(p => !p.email).map(p => p.id))) }}
              className={`px-3 py-2.5 text-sm font-medium ${only === k ? 'bg-primary-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>{label}</button>
          ))}
        </div>
        <select aria-label="Groep" className="input w-auto" value={group} onChange={e => setGroup(e.target.value)}>
          <option value="">Alle groepen</option>
          {groupNames.map(g => <option key={g}>{g}</option>)}
        </select>
        <div className="relative flex-1 min-w-[180px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input aria-label="Zoek een leerling" placeholder="Zoek een leerling" className="input pl-9" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
      </div>

      <div className="card overflow-hidden">
        {!shown.length ? (
          <p className="p-6 text-sm text-gray-500">{only === 'missing' && !group && !q ? 'Elke leerling heeft een e-mailadres van een ouder.' : 'Geen leerlingen gevonden.'}</p>
        ) : (
          <ul className="divide-y divide-border">
            {shown.map(p => (
              <li key={p.id} className="flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-3 px-4 py-3">
                <div className="sm:w-52 sm:flex-shrink-0 sm:pt-1.5 min-w-0">
                  <Link href={`/dossiers/${p.id}`} className="text-sm font-medium text-gray-800 hover:text-primary-700 break-words">{p.name}</Link>
                  {p.groups && <div className="text-xs text-gray-500">{p.groups}</div>}
                </div>
                {cell(p, 'email')}
                {cell(p, 'phone')}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="mt-3 text-xs text-gray-500">Elk veld wordt bewaard zodra je het verlaat. Deze gegevens staan ook in het dossier van de leerling.</p>
    </div>
  )
}
