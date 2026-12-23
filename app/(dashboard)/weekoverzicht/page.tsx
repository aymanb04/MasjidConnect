'use client'

// Weekoverzicht (admin): per class whether attendance was taken and homework
// was given, who was absent, and every note of that week. The rules are in
// lib/weekly-overview.ts; opens on the last finished week.

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { addDays, addWeeks, format, parseISO, subWeeks } from 'date-fns'
import { nl } from 'date-fns/locale'
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight } from 'lucide-react'
import { useProfile } from '@/lib/hooks/useProfile'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import { StayingAwayCard } from '@/components/features/weekly/StayingAwayCard'
import { lastWeekStart, weekStartOf, type ClassWeek, type WeekResult } from '@/lib/weekly-overview'
import { loadWeek } from '@/lib/weekly-overview-load'

const day = (d: string) => format(parseISO(d), 'EEEEEE d MMM', { locale: nl })

function Status({ kind, children }: { kind: 'ok' | 'warn' | 'none'; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-start gap-1.5 text-sm ${kind === 'warn' ? 'text-amber-800 font-medium' : kind === 'ok' ? 'text-gray-700' : 'text-gray-500'}`}>
      {kind === 'warn' && <AlertTriangle size={14} className="text-amber-500 flex-shrink-0 mt-0.5" />}
      {kind === 'ok' && <CheckCircle2 size={14} className="text-green-600 flex-shrink-0 mt-0.5" />}
      <span>{children}</span>
    </span>
  )
}

// quiet: a week without any lesson in the school, so no warnings per class.
function attendance(c: ClassWeek, quiet: boolean, finished: boolean) {
  if (c.closed) return <Status kind="none">Geen les</Status>
  if (c.attendanceMissing && !quiet) {
    return <Status kind="warn">Niet ingevuld{c.missedDays.length > 0 && `: ${c.missedDays.map(day).join(', ')}`}</Status>
  }
  if (c.sessionCount > 0) return <Status kind="ok">{c.present} van {c.total} aanwezig</Status>
  return <Status kind="none">{finished ? 'Niet ingevuld' : 'Nog niet ingevuld'}</Status>
}

function homework(c: ClassWeek, quiet: boolean, finished: boolean) {
  if (c.homeworkCount > 0) return <Status kind="ok">{c.homeworkCount} gegeven</Status>
  if (c.closed) return <Status kind="none">Geen les</Status>
  if (c.homeworkMissing && !quiet) return <Status kind="warn">Geen huiswerk</Status>
  return <Status kind="none">{finished ? 'Geen huiswerk' : 'Nog geen'}</Status>
}

export default function WeekoverzichtPage() {
  const { profile, loading: profileLoading } = useProfile()
  const router = useRouter()
  const [start, setStart] = useState(() => lastWeekStart())
  const [week, setWeek] = useState<WeekResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const request = useRef(0)   // a slow answer for another week must not win
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    if (!profile) return
    if (profile.role !== 'admin') { router.replace('/dashboard'); return }
    load()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [profile, start])

  async function load() {
    const mine = ++request.current
    setShowAll(false)
    setLoading(true); setError(null)
    try {
      const w = await loadWeek(profile!.tenant_id!, start)
      if (mine === request.current) setWeek(w)
    } catch (e) {
      console.error(e)
      if (mine === request.current) setError(e)
    }
    if (mine === request.current) setLoading(false)
  }

  if (profileLoading || profile?.role !== 'admin') return <PageLoader />

  const isCurrent = start >= weekStartOf(new Date())
  // Only a finished week can be "no lessons": on Tuesday the weekend is still to come.
  const quiet = !!week && week.noLessons && week.finished
  // Only the classes that need a call are listed; the rest is one line (2026-12-09).
  const needsAttention = (c: ClassWeek) => !quiet && (c.attendanceMissing || c.homeworkMissing)
  const all = week?.classes ?? []
  const fine = all.filter(c => !needsAttention(c)).length
  const shown = showAll ? all : all.filter(needsAttention)
  const groups = Array.from(new Set(shown.map(c => c.groupName)))

  return (
    <div className="animate-slide-up">
      <div className="page-header">
        <h1 className="page-title">Weekoverzicht</h1>
        <p className="page-subtitle">Aanwezigheid, huiswerk en nota&apos;s per week</p>
      </div>

      {profile.tenant_id && <StayingAwayCard tenantId={profile.tenant_id} />}

      <div className="flex items-center gap-2 mb-6">
        <button type="button" onClick={() => setStart(s => subWeeks(s, 1))} className="btn-secondary p-2.5" aria-label="Vorige week"><ChevronLeft size={16} /></button>
        <div className="text-center min-w-[190px]" aria-live="polite">
          <div className="font-semibold text-gray-900">{format(start, 'd MMM', { locale: nl })} – {format(addDays(start, 6), 'd MMM yyyy', { locale: nl })}</div>
          <div className="text-xs text-gray-500">Week {format(start, 'I')}{isCurrent && ' · nog bezig'}</div>
        </div>
        <button type="button" onClick={() => setStart(s => addWeeks(s, 1))} disabled={isCurrent} className="btn-secondary p-2.5 disabled:opacity-30" aria-label="Volgende week"><ChevronRight size={16} /></button>
      </div>

      {loading ? <PageLoader withHeader={false} /> : error ? <LoadError error={error} onRetry={load} /> : !week || !week.classes.length ? (
        <div className="card p-6 text-sm text-gray-500">Er zijn geen klassen met leerlingen in deze week.</div>
      ) : (
        <>
          {quiet && (
            <div className="card px-5 py-4 mb-6 text-sm text-gray-700">
              {week.classes.every(c => c.closed)
                ? 'Geen les deze week: de school was gesloten.'
                : <>Nergens is aanwezigheid ingevuld. Was er geen les? Zet de vakantie in de <Link href="/agenda" className="text-primary-700 font-medium hover:underline">Agenda</Link> en vink &quot;Geen les&quot; aan.</>}
            </div>
          )}

          <section className="card mb-6 overflow-hidden">
            <h2 className="font-semibold text-gray-900 px-5 py-4">
              {showAll ? 'Per klas' : shown.length ? `Per klas: ${shown.length} ${shown.length === 1 ? 'vraagt' : 'vragen'} aandacht` : 'Per klas'}
            </h2>
            {groups.map(g => (
              <div key={g} className="border-t border-border">
                {g && <h3 className="text-xs font-semibold text-gray-500 bg-gray-50 px-5 py-2">{g}</h3>}
                <ul className="divide-y divide-border">
                  {shown.filter(c => c.groupName === g).map(c => (
                    <li key={c.id} className="px-5 py-3 grid grid-cols-1 sm:grid-cols-[1.3fr_1.3fr_1fr] gap-x-4 gap-y-1.5">
                      <div className="min-w-0">
                        <Link href={`/klassen/${c.id}`} className="font-medium text-sm text-gray-900 hover:text-primary-700">{c.name}</Link>
                        <div className="text-xs text-gray-500">{c.teachers.join(', ') || 'Geen leerkracht'}</div>
                      </div>
                      <div><span className="sm:hidden text-xs text-gray-500 mr-2">Aanwezigheid</span>{attendance(c, quiet, week.finished)}</div>
                      <div><span className="sm:hidden text-xs text-gray-500 mr-2">Huiswerk</span>{homework(c, quiet, week.finished)}</div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {/* Was inside the loop above: with no class needing attention there
                was no loop, so no button, and the list could not be opened; with
                several groups it showed once per group. */}
            {fine > 0 && (
              <button type="button" onClick={() => setShowAll(v => !v)} aria-expanded={showAll}
                className="w-full border-t border-border px-5 py-3 flex items-center gap-2 text-sm text-left hover:bg-gray-50">
                <CheckCircle2 size={15} className="text-green-600 flex-shrink-0" />
                <span className="flex-1 text-gray-700">
                  {showAll ? 'Alleen de aandachtspunten tonen'
                    : `${shown.length ? '' : 'Alle '}${fine} ${fine === 1 ? 'klas' : 'klassen'} in orde`}
                </span>
                <span className="text-primary-700 font-medium">{showAll ? 'Verbergen' : 'Tonen'}</span>
              </button>
            )}
          </section>

          <section className="card mb-6 overflow-hidden">
            <h2 className="font-semibold text-gray-900 px-5 py-4">Afwezig zonder reden ({week.totals.absentPupils})</h2>
            {!week.absences.length ? <p className="text-sm text-gray-500 px-5 pb-4">Niemand.</p> : (
              <ul className="divide-y divide-border border-t border-border">
                {week.absences.map(a => (
                  <li key={`${a.studentId}|${a.classId}`} className="px-5 py-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Link href={`/dossiers/${a.studentId}`} className="font-medium text-sm text-gray-900 hover:text-primary-700">{a.studentName}</Link>
                    <span className="text-xs text-gray-500">{a.classLabel} · {a.dates.map(day).join(', ')}</span>
                    {a.twiceInARow && <span className="text-xs px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-red-800">2× na elkaar</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card overflow-hidden">
            <h2 className="font-semibold text-gray-900 px-5 py-4">Nota&apos;s ({week.notes.length})</h2>
            {!week.notes.length ? <p className="text-sm text-gray-500 px-5 pb-4">Geen nota&apos;s deze week.</p> : (
              <ul className="divide-y divide-border border-t border-border">
                {week.notes.map(n => (
                  <li key={n.id} className="px-5 py-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Link href={`/dossiers/${n.student_id}`} className="font-medium text-sm text-gray-900 hover:text-primary-700">{n.studentName}</Link>
                      <span className="text-xs text-gray-500">{n.authorName} · {day(n.created_at)} · {n.visible_to_student ? 'zichtbaar voor het gezin' : 'intern'}</span>
                    </div>
                    <p dir="auto" className="text-sm text-gray-700 mt-1 whitespace-pre-line break-words line-clamp-3">{n.body}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}
