'use client'

// "Mijn Koran-beurten" on Mijn punten (migration 64). Shows nothing for a pupil
// without turns, so other subjects look the way they did.

import { useEffect, useState } from 'react'
import { BookOpen } from 'lucide-react'
import { format, parseISO } from 'date-fns'
import { nl } from 'date-fns/locale'
import { getSupabase } from '@/lib/supabase/singleton'
import { TURN_COLUMNS, passage, turnResult, type KoranTurn } from '@/lib/koran'

const SHOWN = 10

export function MyKoranTurns({ classId, studentId }: { classId: string; studentId: string }) {
  const [turns, setTurns] = useState<KoranTurn[]>([])
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let gone = false
    getSupabase().from('koran_turns').select(TURN_COLUMNS)
      .eq('class_id', classId).eq('student_id', studentId)
      .order('heard_on', { ascending: false }).order('created_at', { ascending: false }).limit(SHOWN)
      .then(({ data, error }) => {
        if (gone) return
        if (error) { console.error('[MyKoranTurns]', error); setFailed(true); return }
        setTurns((data ?? []) as KoranTurn[])
      })
    return () => { gone = true }
  }, [classId, studentId])

  if (failed) return <p className="card px-4 py-3 mb-6 text-sm text-gray-500">Je Koran-beurten konden niet geladen worden. Vernieuw de pagina om het opnieuw te proberen.</p>
  if (!turns.length) return null

  return (
    <div className="card overflow-hidden mb-6">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-border bg-gray-50/60">
        <BookOpen size={15} className="text-primary-600" />
        <h2 className="font-semibold text-sm text-gray-800">Mijn Koran-beurten</h2>
      </div>
      <ul className="divide-y divide-border">
        {turns.map(t => (
          <li key={t.id} className="flex items-center gap-3 px-4 py-3">
            <div className="flex-1 min-w-0">
              <div className="text-sm text-gray-800">{passage(t)}</div>
              <div className="text-xs text-gray-500">
                {format(parseISO(t.heard_on), 'EEEE d MMMM', { locale: nl })}{t.kind === 'herhaling' && ' · herhaling'}
              </div>
            </div>
            <span className={`px-2.5 py-0.5 rounded-lg text-xs font-semibold whitespace-nowrap ${turnResult(t.result).chip}`}>
              {turnResult(t.result).label}
            </span>
          </li>
        ))}
      </ul>
      {turns.length === SHOWN && <p className="px-4 py-2 text-xs text-gray-500 border-t border-border">Je laatste {SHOWN} beurten.</p>}
    </div>
  )
}
