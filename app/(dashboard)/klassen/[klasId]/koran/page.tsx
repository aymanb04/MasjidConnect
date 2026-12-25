'use client'

// Koran-beurten of one class (migration 64): who recited what, and how it went.
// Whoever has waited longest is on top; who came today moves to the bottom.
// Only for classes where an admin switched it on (Beheer → Klassen).

import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import { format, parseISO } from 'date-fns'
import { nl } from 'date-fns/locale'
import { getSupabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { readAll } from '@/lib/rapport'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import { TurnDialog } from '@/components/features/koran/TurnDialog'
import { TURN_COLUMNS, newestFirst, passage, turnOrder, turnResult, type KoranTurn } from '@/lib/koran'

type Pupil = { id: string; name: string }

export default function KoranPage() {
  const { klasId } = useParams<{ klasId: string }>()
  const { profile, loading: profileLoading } = useProfile()
  const [klas, setKlas] = useState<{ id: string; name: string; tenant_id: string; koran_turns: boolean; is_archived: boolean | null } | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [pupils, setPupils] = useState<Pupil[]>([])
  const [turns, setTurns] = useState<KoranTurn[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState<unknown>(null)

  const isStaff = !!profile && profile.role !== 'student'

  useEffect(() => {
    if (profile && isStaff) load()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the person or the class changes
  }, [profile?.id, klasId])

  async function load() {
    setLoading(true); setLoadErr(null)
    const supabase = getSupabase()
    try {
      const { data: k, error: kErr } = await supabase.from('classes')
        .select('id, name, tenant_id, koran_turns, is_archived').eq('id', klasId).maybeSingle()
      if (kErr) throw kErr
      setKlas(k)
      if (!k?.koran_turns) return

      let mine = profile!.role === 'admin'
      if (profile!.role === 'teacher') {
        const { data: ct, error: ctErr } = await supabase.from('class_teachers')
          .select('class_id').eq('class_id', klasId).eq('teacher_id', profile!.id).maybeSingle()
        if (ctErr) throw ctErr
        mine = !!ct
      }
      setCanEdit(mine && !k.is_archived)

      const [enrolled, rows] = await Promise.all([
        readAll<{ student_id: string }>([klasId], (ids, a, b) => supabase.from('class_students')
          .select('student_id').in('class_id', ids).order('student_id').range(a, b)),
        readAll<KoranTurn>([klasId], (ids, a, b) => supabase.from('koran_turns')
          .select(TURN_COLUMNS).in('class_id', ids).order('id').range(a, b)),
      ])
      const people = await readAll<{ id: string; first_name: string | null; last_name: string | null }>(
        enrolled.map(r => r.student_id), (ids, a, b) => supabase.from('profiles')
          .select('id, first_name, last_name').in('id', ids).eq('is_active', true).order('id').range(a, b))
      setPupils(people.map(p => ({ id: p.id, name: `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() })))
      setTurns(rows)
    } catch (e) {
      console.error('[koran]', e)
      setLoadErr(e)
    } finally { setLoading(false) }
  }

  const byPupil = useMemo(() => {
    const m = new Map<string, KoranTurn[]>()
    for (const t of [...turns].sort(newestFirst)) m.set(t.student_id, [...(m.get(t.student_id) ?? []), t])
    return m
  }, [turns])
  const today = format(new Date(), 'yyyy-MM-dd')
  const ordered = useMemo(() => turnOrder(pupils, byPupil), [pupils, byPupil])
  const cameToday = (p: Pupil) => byPupil.get(p.id)?.[0]?.heard_on === today
  const waiting = ordered.filter(p => !cameToday(p)), done = ordered.filter(cameToday)

  if (profileLoading || (isStaff && loading)) return <PageLoader />
  const back = (
    <Link href={`/klassen/${klasId}`} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4 transition-colors">
      <ArrowLeft size={15} /> Terug naar klas
    </Link>
  )
  if (loadErr) return <div className="max-w-2xl">{back}<LoadError error={loadErr} onRetry={load} retrying={loading} /></div>
  if (!isStaff || !klas) return <div className="max-w-2xl">{back}<p className="card p-6 text-sm text-gray-500">Deze pagina is niet beschikbaar.</p></div>
  if (!klas.koran_turns) return (
    <div className="max-w-2xl">{back}
      <p className="card p-6 text-sm text-gray-500">
        Koran-beurten staan uit voor deze klas. Het bestuur zet ze aan via Beheer → Klassen → de klas bewerken.
      </p>
    </div>
  )

  const row = (p: Pupil) => {
    const last = byPupil.get(p.id)?.[0]
    return (
      <li key={p.id}>
        <button onClick={() => { setSaved(''); setOpen(p.id) }} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 transition-colors">
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-medium text-gray-800 break-words">{p.name}</span>
            <span className="block text-xs text-gray-500">
              {last ? `${passage(last)} · ${format(parseISO(last.heard_on), 'EEE d MMM', { locale: nl })}` : 'Nog geen beurt'}
            </span>
          </span>
          {last && <span className={`px-2 py-0.5 rounded-lg text-xs font-semibold whitespace-nowrap ${turnResult(last.result).chip}`}>{turnResult(last.result).label}</span>}
          <ChevronRight size={16} className="text-gray-300 flex-shrink-0" />
        </button>
      </li>
    )
  }

  const current = pupils.find(p => p.id === open)
  return (
    <div className="animate-slide-up max-w-2xl">
      {back}
      <h1 className="page-title">Koran-beurten · {klas.name}</h1>
      <p className="page-subtitle mb-6">Wie het langst niet aan de beurt was, staat bovenaan. Telt niet mee in het cijfer.</p>

      <p role="status" className={saved ? 'mb-4 rounded-xl bg-green-50 px-3.5 py-2.5 text-sm text-green-800' : 'sr-only'}>{saved}</p>

      {!pupils.length && <p className="card p-6 text-sm text-gray-500">Nog geen leerlingen in deze klas.</p>}
      {waiting.length > 0 && (
        <section className="card overflow-hidden mb-6">
          <h2 className="px-4 py-3 border-b border-border bg-gray-50/60 font-semibold text-sm text-gray-800">Nog niet geweest vandaag ({waiting.length})</h2>
          <ul className="divide-y divide-border">{waiting.map(row)}</ul>
        </section>
      )}
      {done.length > 0 && (
        <section className="card overflow-hidden">
          <h2 className="px-4 py-3 border-b border-border bg-gray-50/60 font-semibold text-sm text-gray-800">Vandaag geweest ({done.length})</h2>
          <ul className="divide-y divide-border">{done.map(row)}</ul>
        </section>
      )}

      {current && (
        <TurnDialog name={current.name} turns={byPupil.get(current.id) ?? []} canEdit={canEdit} onClose={() => setOpen(null)}
          onSave={async d => {
            const { data, error } = await getSupabase().from('koran_turns')
              .insert({ ...d, tenant_id: klas.tenant_id, class_id: klas.id, student_id: current.id, heard_on: today, recorded_by: profile!.id })
              .select(TURN_COLUMNS).single()
            if (error || !data) { console.error('[koran] save', error); return 'Opslaan mislukt. Probeer het opnieuw.' }
            setTurns(ts => [...ts, data as KoranTurn])
            setSaved(`Beurt van ${current.name} opgeslagen: ${passage(data as KoranTurn)}.`)
            setOpen(o => o === current.id ? null : o)
            return null
          }}
          onDelete={async id => {
            // .select(): a delete that RLS filters out gives no error, only no row.
            const { data, error } = await getSupabase().from('koran_turns').delete().eq('id', id).select('id').maybeSingle()
            if (error || !data) { console.error('[koran] delete', error ?? 'no row'); return 'Verwijderen mislukt. Probeer het opnieuw.' }
            setTurns(ts => ts.filter(t => t.id !== id))
            return null
          }} />
      )}
    </div>
  )
}
