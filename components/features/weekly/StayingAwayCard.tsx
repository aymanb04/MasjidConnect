'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { format, parseISO } from 'date-fns'
import { nl } from 'date-fns/locale'
import { CheckCircle2 } from 'lucide-react'
import { classifyLoadError } from '@/lib/loadError'
import { STAYING_AWAY_DAYS, type StayingAway } from '@/lib/staying-away'
import { loadStayingAway } from '@/lib/staying-away-load'

function Row({ p }: { p: StayingAway }) {
  const allExcused = p.excusedDays === p.days
  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <Link href={`/dossiers/${p.studentId}`} className="font-medium text-sm text-gray-900 hover:text-primary-700 break-words min-w-0">{p.name}</Link>
        {p.groupLabel && <span className="text-xs text-gray-500">{p.groupLabel}</span>}
      </div>
      <p className="text-sm text-gray-700 mt-0.5">
        {p.days} lesdagen na elkaar weg{allExcused ? ', telkens verontschuldigd' : p.excusedDays > 0 && `, waarvan ${p.excusedDays} verontschuldigd`}
        <span className="text-gray-500">
          {' · '}{p.lastPresent
            ? <>laatst aanwezig op <span className="whitespace-nowrap">{format(parseISO(p.lastPresent), 'EEEEEE d MMM', { locale: nl })}</span></>
            : 'nog nooit aanwezig dit jaar'}
        </span>
      </p>
    </li>
  )
}

// Top of /weekoverzicht. Always as of today, so it stands above the week
// buttons and loads on its own: another week does not change it.
export function StayingAwayCard({ tenantId }: { tenantId: string }) {
  const [pupils, setPupils] = useState<StayingAway[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let stale = false
    setLoading(true); setError(null)
    loadStayingAway(tenantId)
      .then(p => { if (!stale) setPupils(p) })
      .catch(e => { console.error(e); if (!stale) setError(e) })
      .finally(() => { if (!stale) setLoading(false) })
    return () => { stale = true }
  }, [tenantId, attempt])

  if (!loading && !error && !pupils) return null

  const excused = (pupils ?? []).filter(p => p.excusedDays === p.days)
  const away = (pupils ?? []).filter(p => p.excusedDays < p.days)

  return (
    <section className="card mb-6 overflow-hidden" aria-busy={loading}>
      <div className="px-5 py-4">
        <h2 className="font-semibold text-gray-900">Blijft weg{!loading && !error && away.length > 0 && ` (${away.length})`}</h2>
        {loading ? <p className="text-sm text-gray-500 mt-1">Laden…</p> : error ? (
          <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-1">
            <p className="text-sm text-gray-700">Deze lijst kon niet geladen worden. {classifyLoadError(error)?.message}</p>
            <button type="button" onClick={() => setAttempt(n => n + 1)} className="btn-secondary">Opnieuw proberen</button>
          </div>
        ) : away.length ? (
          <p className="text-xs text-gray-500 mt-0.5">De laatste {STAYING_AWAY_DAYS} of meer lesdagen niet aanwezig, stand van vandaag</p>
        ) : (
          <p className="text-sm text-gray-700 mt-1 flex items-start gap-1.5">
            <CheckCircle2 size={14} className="text-green-600 flex-shrink-0 mt-[3px]" />
            Niemand is {STAYING_AWAY_DAYS} of meer lesdagen na elkaar weg{excused.length > 0 && ' zonder verontschuldiging'}.
          </p>
        )}
      </div>
      {!loading && !error && away.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">{away.map(p => <Row key={p.studentId} p={p} />)}</ul>
      )}
      {!loading && !error && excused.length > 0 && (
        <div className="border-t border-border">
          <h3 className="text-xs font-semibold text-gray-500 bg-gray-50 px-5 py-2">Telkens verontschuldigd ({excused.length})</h3>
          <ul className="divide-y divide-border">{excused.map(p => <Row key={p.studentId} p={p} />)}</ul>
        </div>
      )}
    </section>
  )
}
