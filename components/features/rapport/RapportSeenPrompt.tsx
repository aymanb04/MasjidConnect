'use client'

// The pop-up a pupil gets while a published rapport is waiting for "Ik heb mijn
// rapport bekeken" (migration 61). It only points to the rapport: the
// confirmation itself is on the rapport page, after the pupil has seen it.
// "Later" keeps it quiet for this browser session; it is back at the next visit.

import { useEffect, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { FileText } from 'lucide-react'
import { loadMyUnseen, cardTitle, isPostponed, postpone, type PublishedCard } from '@/lib/rapport-seen'

export function RapportSeenPrompt({ pupilId, tenantId }: { pupilId: string; tenantId: string }) {
  const pathname = usePathname()
  const router = useRouter()
  const [unseen, setUnseen] = useState<PublishedCard[]>([])
  const [open, setOpen] = useState(false)

  // Checked again on every page change, so a confirmation on the rapport page
  // makes it go away and a rapport published meanwhile shows up.
  useEffect(() => {
    let alive = true
    loadMyUnseen(pupilId, tenantId)
      .then(cards => {
        if (!alive) return
        setUnseen(cards)
        setOpen(cards.length > 0 && !isPostponed(cards))
      })
      // Never in the way: a failed check just means no pop-up this time.
      .catch(e => console.error('[rapport-seen]', e))
    return () => { alive = false }
  }, [pupilId, tenantId, pathname])

  // Not on top of the rapport itself.
  if (!open || pathname.startsWith('/rapporten')) return null

  const first = unseen[0]
  const later = () => { postpone(unseen); setOpen(false) }

  return (
    <div className="modal-overlay modal-sheet z-[60] bg-black/40"
         role="dialog" aria-modal="true" aria-labelledby="rapport-seen-title">
      <div className="w-full sm:max-w-md max-h-full overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white p-5 sm:p-6">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-primary-100 text-primary-700 flex items-center justify-center flex-shrink-0">
            <FileText size={20} />
          </div>
          <h2 id="rapport-seen-title" className="font-semibold text-gray-900">
            {unseen.length === 1 ? 'Je rapport staat klaar' : 'Je rapporten staan klaar'}
          </h2>
        </div>
        <p className="text-sm text-gray-600 mb-2">
          Bekijk {unseen.length === 1 ? 'het' : 'ze'} samen met je ouders. Onderaan het rapport bevestig je daarna dat je het bekeken hebt.
        </p>
        {unseen.length > 1 && (
          <ul className="text-sm text-gray-700 list-disc pl-5 mb-2">
            {unseen.map(c => <li key={c.id}>{cardTitle(c)}</li>)}
          </ul>
        )}
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 mt-5">
          <button type="button" onClick={later} className="btn-secondary text-sm">Later</button>
          <button type="button" onClick={() => { setOpen(false); router.push(`/rapporten/${first.id}`) }}
            className="btn-primary text-sm">
            {unseen.length === 1 ? 'Bekijk mijn rapport' : `Bekijk ${cardTitle(first).toLowerCase()}`}
          </button>
        </div>
      </div>
    </div>
  )
}
