'use client'

import { ask } from '@/lib/ask'
import { useState } from 'react'
import { Mail, Loader2, Check } from 'lucide-react'
import { supabase } from '@/lib/supabase/singleton'

// Mails a staff member a fresh link to set a password and sign in
// (/api/user/send-login-link). For a teacher whose first link expired, or who
// never got started. Pupils get "Nieuw wachtwoord" instead: their school-issued
// address receives no mail.

export function SendLoginLinkButton({ userId, name }: { userId: string; name: string }) {
  const [state, setState] = useState<'idle' | 'working' | 'sent' | 'error'>('idle')
  const [msg, setMsg] = useState('')

  async function send() {
    if (!await ask(`${name} een nieuwe link sturen om een wachtwoord in te stellen en in te loggen?`)) return
    setState('working'); setMsg('')
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/user/send-login-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
      body: JSON.stringify({ userId }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setState('error'); setMsg(data.error ?? 'Versturen mislukt.'); return }
    setState('sent'); setMsg(`Link verstuurd naar ${name}.`)
  }

  if (state === 'working') return <Loader2 size={14} className="animate-spin text-gray-400 flex-shrink-0" />
  if (state === 'sent') return (
    <span role="status" title={msg} className="inline-flex items-center gap-1 text-xs text-primary-700 px-1.5">
      <Check size={13} /> Verstuurd
    </span>
  )
  return (
    <>
      {state === 'error' && <span role="alert" className="text-xs text-red-600 basis-full text-right">{msg}</span>}
      <button onClick={send}
        className="p-1.5 rounded-lg text-gray-400 hover:text-primary-600 hover:bg-primary-50 transition-all flex-shrink-0"
        title="Nieuwe link sturen" aria-label={`Nieuwe inloglink sturen naar ${name}`}>
        <Mail size={13} />
      </button>
    </>
  )
}
