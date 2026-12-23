'use client'

// Wie heeft het rapport bekeken? (migration 61)
//
// For the bestuur: per published rapport, whether the pupil clicked "Ik heb
// mijn rapport bekeken", and for those who did not, the parents' phone and
// e-mail from the pupil's dossier, to get in touch outside the app. A
// confirmation comes from the pupil's own account; it is not a parent's
// signature, and this page does not present it as one.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { getSupabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { readAll } from '@/lib/rapport'
import { KIND_LABEL, type RapportKind } from '@/lib/rapport-goals'
import { seenFor, type PublishedCard, type SeenRow } from '@/lib/rapport-seen'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import { format } from 'date-fns'
import { nl } from 'date-fns/locale'
import { ArrowLeft, CircleCheck, Phone, Mail, Copy, Check, EyeOff } from 'lucide-react'

type Row = {
  card: PublishedCard & { level_snapshot: string | null }
  name: string; first: string; last: string
  seen: SeenRow | null
  phone: string | null; email: string | null
  neverSignedIn: boolean
}

const ALLOWED = ['admin', 'leerlingenbegeleiding']

export default function RapportBekekenPage() {
  const { profile, loading: profileLoading } = useProfile()
  const router = useRouter()
  const [semesterChoice, setSemester] = useState<1 | 2>(1)
  const [kind, setKind] = useState<RapportKind>('doelen')
  const semester = kind === 'eind' ? 2 : semesterChoice   // one per year, stored with semester 2
  const [rows, setRows] = useState<Row[]>([])
  const [onlyOpen, setOnlyOpen] = useState(true)
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState<unknown>(null)
  const [signInKnown, setSignInKnown] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (profileLoading) return
    if (!profile || !ALLOWED.includes(profile.role)) { router.replace('/rapporten'); return }
    loadData()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [profile, profileLoading, semester, kind])

  async function loadData() {
    setLoading(true); setLoadErr(null)
    const supabase = getSupabase()
    const tid = profile!.tenant_id
    try {
      const { data: yr, error: yrErr } = await supabase.from('school_years')
        .select('id').eq('tenant_id', tid).eq('is_active', true).maybeSingle()
      if (yrErr) throw yrErr
      if (!yr) { setRows([]); setLoading(false); return }

      const cards = await readAll<PublishedCard & { level_snapshot: string | null }>([tid], (ids, from, to) => supabase.from('rapport_cards')
        .select('id, tenant_id, student_id, semester, kind, published_at, level_snapshot').in('tenant_id', ids)
        .eq('school_year_id', yr.id).eq('semester', semester).eq('kind', kind).eq('status', 'published')
        .order('id').range(from, to))
      const pupilIds = cards.map(c => c.student_id)
      const [seen, people, details] = await Promise.all([
        readAll<SeenRow>(cards.map(c => c.id), (ids, from, to) => supabase.from('rapport_card_seen')
          .select('rapport_card_id, student_id, card_published_at, seen_at').in('rapport_card_id', ids).order('id').range(from, to)),
        readAll<{ id: string; first_name: string; last_name: string; is_active: boolean }>(pupilIds, (ids, from, to) => supabase.from('profiles')
          .select('id, first_name, last_name, is_active').in('id', ids).order('id').range(from, to)),
        readAll<{ student_id: string; parent_phone: string | null; parent_email: string | null }>(pupilIds, (ids, from, to) => supabase.from('student_details')
          .select('student_id, parent_phone, parent_email').in('student_id', ids).order('student_id').range(from, to)),
      ])

      // "Nooit ingelogd" (admin only, as in Beheer). Without it the page still works.
      let lastSignIn: Record<string, string | null> | null = null
      if (profile!.role === 'admin') {
        try {
          const { data: { session } } = await supabase.auth.getSession()
          const res = await fetch('/api/user/sign-in-status', { headers: { Authorization: `Bearer ${session?.access_token ?? ''}` } })
          if (res.ok) lastSignIn = (await res.json()).lastSignIn ?? null
          else console.error('sign-in-status', res.status)
        } catch (e) { console.error(e) }
      }
      setSignInKnown(!!lastSignIn)

      const person = new Map(people.map(p => [p.id, p]))
      const det = new Map(details.map(d => [d.student_id, d]))
      const coll = new Intl.Collator('nl', { sensitivity: 'base' })
      setRows(cards
        .filter(c => person.get(c.student_id)?.is_active)   // archived pupils are not chased
        .map(c => {
          const p = person.get(c.student_id)!
          const d = det.get(c.student_id)
          return {
            card: c, first: p.first_name, last: p.last_name, name: `${p.first_name} ${p.last_name}`,
            seen: seenFor(c, seen),
            phone: d?.parent_phone?.trim() || null, email: d?.parent_email?.trim() || null,
            neverSignedIn: !!lastSignIn && c.student_id in lastSignIn && lastSignIn[c.student_id] === null,
          }
        })
        .sort((a, b) => coll.compare(a.last, b.last) || coll.compare(a.first, b.first)))
    } catch (e) { console.error(e); setLoadErr(e) }
    setLoading(false)
  }

  if (profileLoading || loading) return <PageLoader />
  if (loadErr) return (
    <div className="animate-slide-up">
      <div className="mb-6"><h1 className="page-title">Wie heeft het rapport bekeken?</h1></div>
      <LoadError error={loadErr} onRetry={loadData} retrying={loading} />
    </div>
  )

  const open = rows.filter(r => !r.seen)
  const shown = onlyOpen ? open : rows
  const emails = Array.from(new Set(open.map(r => r.email).filter((e): e is string => !!e)))

  async function copyEmails() {
    try {
      await navigator.clipboard.writeText(emails.join('; '))
      setCopied(true); setTimeout(() => setCopied(false), 2000)
    } catch (e) { console.error(e) }
  }

  return (
    <div className="animate-slide-up max-w-3xl">
      <Link href="/rapporten" className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4"><ArrowLeft size={15} /> Terug naar rapporten</Link>
      <h1 className="page-title">Wie heeft het rapport bekeken?</h1>
      <p className="page-subtitle mb-5">
        Een leerling bevestigt op het eigen account dat het rapport bekeken is. Het is geen handtekening van de ouders.
      </p>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div role="radiogroup" aria-label="Soort rapport" className="inline-flex rounded-lg border border-border overflow-hidden">
          {(['doelen', 'cijfer', 'eind'] as const).map(k => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
              className={`text-sm px-3 py-1.5 ${kind === k ? 'bg-primary-600 text-white font-medium' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        {kind !== 'eind' && <div role="radiogroup" aria-label="Semester" className="inline-flex rounded-lg border border-border overflow-hidden">
          {([1, 2] as const).map(s => (
            <button key={s} type="button" role="radio" aria-checked={semester === s} onClick={() => setSemester(s)}
              className={`text-sm px-3 py-1.5 ${semester === s ? 'bg-primary-600 text-white font-medium' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
              Semester {s}
            </button>
          ))}
        </div>}
      </div>

      {rows.length === 0 ? (
        <div className="card p-8 text-center text-gray-400 text-sm">Nog geen gepubliceerde rapporten voor deze keuze.</div>
      ) : (
        <>
          <div className="card px-4 py-3 mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="text-sm text-gray-800">
              <strong>{rows.length - open.length}</strong> van <strong>{rows.length}</strong> bekeken
            </span>
            <label className="flex items-center gap-1.5 text-sm text-gray-700">
              <input type="checkbox" checked={onlyOpen} onChange={e => setOnlyOpen(e.target.checked)} />
              Enkel nog niet bekeken ({open.length})
            </label>
            {emails.length > 0 && (
              <button type="button" onClick={copyEmails} className="btn-secondary text-xs flex items-center gap-1.5 sm:ml-auto"
                title="Om in Bcc te plakken in uw eigen mailprogramma">
                {copied ? <Check size={12} /> : <Copy size={12} />}
                {copied ? 'Gekopieerd' : `E-mailadressen ouders kopiëren (${emails.length})`}
              </button>
            )}
          </div>

          {shown.length === 0 ? (
            <div className="card p-8 text-center text-green-700 text-sm">Iedereen heeft het rapport bekeken.</div>
          ) : (
            <div className="card divide-y divide-border">
              {shown.map(r => (
                <div key={r.card.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link href={`/rapporten/${r.card.id}`} className="font-medium text-sm text-gray-800 hover:underline">{r.name}</Link>
                      {r.card.level_snapshot && <span className="text-xs text-gray-500">{r.card.level_snapshot}</span>}
                    </div>
                    {r.seen ? (
                      <div className="flex items-center gap-1 text-xs text-green-700 mt-0.5">
                        <CircleCheck size={12} /> Bekeken op {format(new Date(r.seen.seen_at), 'd MMM yyyy', { locale: nl })}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 flex-wrap text-xs mt-0.5">
                        <span className="text-amber-700">Nog niet bekeken</span>
                        {r.neverSignedIn && (
                          <span className="inline-flex items-center gap-1 text-gray-600 bg-gray-100 px-1.5 py-0.5 rounded">
                            <EyeOff size={11} /> Nooit ingelogd
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  {!r.seen && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {r.phone && (
                        <a href={`tel:${r.phone.replace(/[^\d+]/g, '')}`} className="btn-secondary text-xs flex items-center gap-1.5">
                          <Phone size={12} /> {r.phone}
                        </a>
                      )}
                      {r.email && (
                        <a href={`mailto:${r.email}`} className="btn-secondary text-xs flex items-center gap-1.5 max-w-full">
                          <Mail size={12} className="flex-shrink-0" /> <span className="truncate">{r.email}</span>
                        </a>
                      )}
                      {!r.phone && !r.email && (
                        <Link href={`/dossiers/${r.card.student_id}`} className="text-gray-500 hover:underline">
                          Geen contactgegevens ouders · dossier aanvullen
                        </Link>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {!signInKnown && profile?.role === 'admin' && (
            <p className="text-xs text-gray-400 mt-3">Kon niet ophalen wie nooit ingelogd heeft.</p>
          )}
        </>
      )}
    </div>
  )
}
