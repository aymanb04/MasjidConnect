'use client'

// window.print() is not available everywhere a family opens a rapport: a browser
// built into another app (a link tapped in a chat) has no print function, and
// some home-screen apps ignore the call without an error. The button then did
// nothing at all. If printing does not start, say so and offer the way that
// works: the same link in the phone's own browser.

import { useState } from 'react'
import { Printer, Copy, Check } from 'lucide-react'

const WAIT_MS = 1500   // a print window that opens fires `beforeprint` well within this

export default function PrintButton({ disabled }: { disabled?: boolean }) {
  const [stuck, setStuck] = useState(false)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)

  function print() {
    setStuck(false)
    if (typeof window.print !== 'function') { setStuck(true); return }
    let started = false
    const seen = () => { started = true }
    window.addEventListener('beforeprint', seen, { once: true })
    try { window.print() } catch (e) { console.error(e) }
    setTimeout(() => {
      window.removeEventListener('beforeprint', seen)
      if (!started) setStuck(true)
    }, WAIT_MS)
  }

  async function copy() {
    try { await navigator.clipboard.writeText(window.location.href); setCopied('yes') }
    catch { setCopied('no') }
  }

  return (
    <>
      <button onClick={print} disabled={disabled} className="btn-primary text-sm flex items-center gap-1.5">
        <Printer size={14} /> Afdrukken / PDF
      </button>
      {stuck && (
        <div role="alert" className="order-last basis-full rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Opent er geen afdrukvenster?</p>
          <p className="mt-1">Afdrukken lukt niet in elke app. Kopieer de link, open Safari (iPhone) of Chrome (Android), plak de link en log in. Je komt dan meteen weer bij dit rapport.</p>
          <button onClick={copy} className="btn-secondary mt-2 text-sm flex items-center gap-1.5">
            {copied === 'yes' ? <><Check size={14} /> Link gekopieerd</> : <><Copy size={14} /> Kopieer de link</>}
          </button>
          {copied === 'no' && <p className="mt-2 break-all select-all text-xs">{window.location.href}</p>}
        </div>
      )}
    </>
  )
}
