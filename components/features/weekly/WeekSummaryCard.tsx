'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { addDays, format } from 'date-fns'
import { nl } from 'date-fns/locale'
import { AlertTriangle, CheckCircle2, ChevronRight } from 'lucide-react'
import { lastWeekStart, type WeekResult } from '@/lib/weekly-overview'
import { loadWeek } from '@/lib/weekly-overview-load'
import { STAYING_AWAY_DAYS } from '@/lib/staying-away'
import { loadStayingAway } from '@/lib/staying-away-load'

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// First thing on the admin's dashboard: what went wrong last week, so they know
// whom to contact. The details are on /weekoverzicht.
export function WeekSummaryCard({ tenantId }: { tenantId: string }) {
  const [week, setWeek] = useState<WeekResult | null>(null)
  const [start] = useState(() => lastWeekStart())
  const [away, setAway] = useState<number | 'error'>(0)

  useEffect(() => {
    let stale = false
    loadWeek(tenantId, start)
      .then(w => { if (!stale) setWeek(w) })
      .catch(e => console.error(e))   // hide the card: half the data raises false alarms
    // Only those without a reason every time; the page lists the others apart.
    loadStayingAway(tenantId)
      .then(list => { if (!stale) setAway((list ?? []).filter(p => p.excusedDays < p.days).length) })
      .catch(e => { console.error(e); if (!stale) setAway('error') })
    return () => { stale = true }
  }, [tenantId, start])

  if (!week || !week.classes.length) return null

  const t = week.totals
  const items = [
    t.classesWithoutHomework > 0 && count(t.classesWithoutHomework, 'vak zonder huiswerk', 'vakken zonder huiswerk'),
    t.missedLessons > 0 && count(t.missedLessons, 'les zonder aanwezigheid', 'lessen zonder aanwezigheid'),
    t.absentPupils > 0 && count(t.absentPupils, 'leerling afwezig', 'leerlingen afwezig'),
    t.notes > 0 && count(t.notes, 'nota', "nota's"),
  ].filter((x): x is string => !!x)
  const holiday = week.noLessons && week.classes.every(c => c.closed)
  const attention = items.length > 0 || (week.noLessons && !holiday) || (away !== 'error' && away > 0)

  return (
    <Link href="/weekoverzicht"
      className={`card block mb-6 px-5 py-4 transition-colors ${attention ? 'border-amber-200 bg-amber-50/40 hover:border-amber-300' : 'hover:border-primary-200'}`}>
      <div className="flex items-center gap-2">
        {attention
          ? <AlertTriangle size={16} className="text-amber-500 flex-shrink-0" />
          : <CheckCircle2 size={16} className="text-green-600 flex-shrink-0" />}
        <h2 className="font-semibold text-gray-900 flex-1 min-w-0">
          Vorige week{' '}
          <span className="font-normal text-sm text-gray-500 whitespace-nowrap">
            {format(start, 'd MMM', { locale: nl })} – {format(addDays(start, 6), 'd MMM', { locale: nl })}
          </span>
        </h2>
        <span className="text-sm font-medium text-primary-700 flex items-center flex-shrink-0">Bekijken <ChevronRight size={14} /></span>
      </div>
      {week.noLessons && (
        <p className="text-sm text-gray-600 mt-2">
          {holiday ? 'Geen les: de school was gesloten.' : 'Nergens is aanwezigheid ingevuld. Was er geen les?'}
        </p>
      )}
      {items.length > 0 ? (
        <div className="flex flex-wrap gap-2 mt-3">
          {items.map(x => <span key={x} className="text-sm px-2.5 py-1 rounded-full bg-white border border-amber-200 text-amber-800">{x}</span>)}
        </div>
      ) : !week.noLessons && <p className="text-sm text-gray-600 mt-2">Alles in orde: overal huiswerk en aanwezigheid.</p>}
      {away === 'error' ? (
        <p className="text-sm text-gray-600 mt-2">Wie wegblijft, kon niet geladen worden.</p>
      ) : away > 0 && (
        <p className="text-sm text-gray-700 mt-2">
          <b className="font-semibold">{count(away, 'leerling blijft', 'leerlingen blijven')} weg</b>: al {STAYING_AWAY_DAYS} of meer lesdagen na elkaar.
        </p>
      )}
    </Link>
  )
}
