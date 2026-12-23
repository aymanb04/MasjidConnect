'use client'

import { useEffect, useRef, useState } from 'react'
import { ASK_EVENT, answerFor, type AskDetail } from '@/lib/ask'

/** Shows ask() questions one at a time, as a dialog inside the app. */
export function AskHost() {
  const [queue, setQueue] = useState<AskDetail[]>([])
  const yesRef = useRef<HTMLButtonElement>(null)
  const current = queue[0]

  useEffect(() => {
    const onAsk = (e: Event) => setQueue(q => [...q, (e as CustomEvent<AskDetail>).detail])
    window.addEventListener(ASK_EVENT, onAsk)
    return () => window.removeEventListener(ASK_EVENT, onAsk)
  }, [])

  useEffect(() => {
    if (!current) return
    yesRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') answer(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  function answer(ok: boolean) {
    if (!current) return
    current.resolve(ok)
    setQueue(q => q.slice(1))
  }

  if (!current) return null
  const { label, danger } = answerFor(current.message)
  return (
    <div className="modal-overlay z-[70]">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => answer(false)} />
      <div role="alertdialog" aria-modal="true" aria-labelledby="ask-text"
        className="relative w-full max-w-sm rounded-2xl bg-white p-6 shadow-modal animate-slide-up">
        <p id="ask-text" className="whitespace-pre-line text-[15px] leading-relaxed text-gray-900">{current.message}</p>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button onClick={() => answer(false)} className="btn-secondary h-11 justify-center px-5">Nee</button>
          <button ref={yesRef} onClick={() => answer(true)}
            className={`${danger ? 'btn-danger' : 'btn-primary'} h-11 justify-center px-5`}>{label}</button>
        </div>
      </div>
    </div>
  )
}
