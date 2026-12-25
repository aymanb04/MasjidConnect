'use client'

// "Nakijken voor je de rapporten maakt" (admin, Rapporten): per class what is
// still missing for this semester. Loads on request only: it reads every class.

import { useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react'
import { loadClassesToCheck, type ClassToCheck } from '@/lib/rapport-ready'

export function ReadyCheck({ tenantId, yearId, semester }: { tenantId: string; yearId: string; semester: 1 | 2 }) {
  const [found, setFound] = useState<{ checked: number; classes: ClassToCheck[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function check() {
    setBusy(true); setFailed(false)
    try { setFound(await loadClassesToCheck(tenantId, yearId, semester)) }
    catch (e) { console.error('[ReadyCheck]', e); setFound(null); setFailed(true) }
    finally { setBusy(false) }
  }

  return (
    <section className="card px-4 py-3 mb-4" aria-labelledby="ready-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="ready-title" className="text-sm font-medium text-gray-800">Zijn alle punten er?</h2>
          <p className="text-xs text-gray-500">Kijkt per klas na welke examens en beoordelingen van semester {semester} nog ontbreken.</p>
        </div>
        <button type="button" onClick={check} disabled={busy} className="btn-secondary text-sm">
          {busy ? <><Loader2 size={14} className="animate-spin" /> Nakijken…</> : found ? 'Opnieuw nakijken' : 'Nakijken'}
        </button>
      </div>

      {failed && <p role="alert" className="mt-3 text-sm text-red-700">Nakijken is niet gelukt. Probeer het opnieuw.</p>}
      {found && !found.classes.length && (
        <p role="status" className="mt-3 flex items-center gap-2 text-sm text-green-700">
          <CheckCircle2 size={16} className="flex-shrink-0" />
          {found.checked ? `In orde: bij ${found.checked === 1 ? 'de klas' : `alle ${found.checked} klassen`} zijn de examens en beoordelingen ingevuld waar dat moet.` : 'Er zijn nog geen klassen met leerlingen.'}
        </p>
      )}
      {!!found?.classes.length && (
        <>
          <p role="status" className="mt-3 text-sm text-gray-700">{found.classes.length} van {found.checked} klassen na te kijken:</p>
          <ul className="mt-1 divide-y divide-border">
            {found.classes.map(c => (
              <li key={c.id} className="py-2.5 text-sm">
                <p className="font-medium text-gray-800 break-words">
                  {[c.group, c.name].filter(Boolean).join(' · ')}
                  {c.teachers.length > 0 && <span className="font-normal text-gray-500"> ({c.teachers.join(', ')})</span>}
                </p>
                {c.ignoredExams > 0 && (
                  <p className="mt-0.5 flex items-start gap-1.5 text-red-700">
                    <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />
                    <span>
                      {c.ignoredExams === 1 ? '1 examenpunt telt' : `${c.ignoredExams} examenpunten tellen`} niet mee: er is geen onderdeel Examen.{' '}
                      <Link href={`/klassen/${c.id}/puntenverdeling`} className="font-medium underline">Puntenverdeling openen</Link>
                    </span>
                  </p>
                )}
                {c.missing.length > 0 && (
                  <p className="mt-0.5 text-amber-800">
                    Nog geen punt: {c.missing.map(m => `${m.part} (${m.all ? 'niemand' : m.pupils === 1 ? '1 leerling' : `${m.pupils} leerlingen`}, in te vullen bij ${m.where})`).join(', ')}.{' '}
                    <Link href={`/klassen/${c.id}/scores`} className="font-medium underline">Puntenlijst openen</Link>
                  </p>
                )}
                {c.left.length > 0 && (
                  <p className="mt-0.5 text-amber-800">
                    Niet meer in deze klas, maar wel punten van dit semester: {c.left.join(', ')}. Die punten staan niet op het rapport.
                  </p>
                )}
              </li>
            ))}
          </ul>
          <p className="text-xs text-gray-500">Wat ontbreekt, telt niet als 0: het rapport rekent dan met de andere onderdelen.</p>
        </>
      )}
    </section>
  )
}
