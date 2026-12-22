'use client'

import { useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { TOAST_EVENT, type ToastDetail } from '@/lib/toast'

const LOOK = {
  error:   { box: 'border-red-200 bg-white',   icon: <AlertCircle size={18} className="text-red-500" /> },
  success: { box: 'border-green-200 bg-white', icon: <CheckCircle2 size={18} className="text-green-600" /> },
  info:    { box: 'border-gray-200 bg-white',  icon: <Info size={18} className="text-primary-600" /> },
} as const

/** Shows toast() messages: top centre, newest last, at most three. */
export function Toaster() {
  const [items, setItems] = useState<ToastDetail[]>([])

  useEffect(() => {
    function onToast(e: Event) {
      const t = (e as CustomEvent<ToastDetail>).detail
      setItems(prev => [...prev.slice(-2), t])
      // Long enough to read: 5 s, plus a little per word for longer messages.
      const ms = Math.max(5000, t.message.split(/\s+/).length * 350)
      window.setTimeout(() => setItems(prev => prev.filter(x => x.id !== t.id)), ms)
    }
    window.addEventListener(TOAST_EVENT, onToast)
    return () => window.removeEventListener(TOAST_EVENT, onToast)
  }, [])

  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-[60] flex flex-col items-center gap-2 px-4"
      style={{ top: 'calc(env(safe-area-inset-top, 0px) + 0.75rem)' }}
    >
      {items.map(t => (
        <div
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          className={`toast-in pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-xl border px-4 py-3 shadow-modal ${LOOK[t.kind].box}`}
        >
          <span className="mt-0.5 flex-shrink-0">{LOOK[t.kind].icon}</span>
          <p className="flex-1 whitespace-pre-line text-sm text-gray-800">{t.message}</p>
          <button
            onClick={() => setItems(prev => prev.filter(x => x.id !== t.id))}
            className="-mr-1 flex-shrink-0 rounded-md p-0.5 text-gray-400 hover:text-gray-600"
            aria-label="Melding sluiten"
          >
            <X size={16} />
          </button>
        </div>
      ))}
    </div>
  )
}
