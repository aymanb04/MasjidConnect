'use client'

// Beheer → School: the Monday mail to parents, on or off, with what they would
// get. Hidden while the server is not set up for it (/api/weekly-mail).

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { format, parseISO } from 'date-fns'
import { nl } from 'date-fns/locale'
import { Loader2, Mail } from 'lucide-react'
import { ask } from '@/lib/ask'
import { getSupabase } from '@/lib/supabase/singleton'

interface Info { ready: boolean; on: boolean; families: number; last: { week: string; sent: number; failed: number } | null; example: { subject: string; text: string } }

async function call(method: 'GET' | 'POST') {
  const { data: { session } } = await getSupabase().auth.getSession()
  const res = await fetch('/api/weekly-mail', { method, headers: { Authorization: `Bearer ${session?.access_token ?? ''}` } })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? 'Er is een fout opgetreden.')
  return body
}
const gezinnen = (n: number) => `${n} ${n === 1 ? 'gezin' : 'gezinnen'}`

export function WeeklyMailCard() {
  const [info, setInfo] = useState<Info | null>(null)
  const [busy, setBusy] = useState<'switch' | 'test' | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(() => call('GET').then(setInfo).catch(e => { console.error('[weekly mail]', e); setMsg({ ok: false, text: 'De maandagmail kon niet geladen worden.' }) }), [])
  useEffect(() => { load() }, [load])

  async function toggle(on: boolean) {
    if (on && !await ask('De maandagmail aanzetten?\n\nElke maandag om 17 uur krijgen ouders een korte mail als er die week iets nieuws was voor hun kind. Laat het de ouders vooraf weten.')) return
    setBusy('switch'); setMsg(null)
    const { error } = await getSupabase().rpc('set_weekly_mail', { p_on: on })
    setBusy(null)
    if (error) { console.error('[weekly mail] switch', error); setMsg({ ok: false, text: 'Opslaan mislukt. Probeer het opnieuw.' }); return }
    setInfo(i => i && { ...i, on })
    setMsg({ ok: true, text: on ? 'De maandagmail staat aan.' : 'De maandagmail staat uit. Er vertrekt niets meer.' })
  }

  async function test() {
    setBusy('test'); setMsg(null)
    try { const { to } = await call('POST'); setMsg({ ok: true, text: `Testmail verstuurd naar ${to}.` }) }
    catch (e: any) { setMsg({ ok: false, text: e.message }) }
    setBusy(null)
  }

  if (info ? !info.ready : !msg) return null
  return (
    <div className="card p-6 mt-6">
      <h2 className="font-semibold text-gray-900 flex items-center gap-2 mb-1"><Mail size={17} className="text-primary-600" /> Maandagmail aan ouders</h2>
      {info && (
        <>
          <p className="text-sm text-gray-500 mb-4">
            Elke maandag om 17 uur een korte mail: &quot;er staat iets nieuws klaar&quot;. Zonder naam, punten of tekst van een nota. Wie niets nieuws heeft, krijgt geen mail.
          </p>
          <div className="flex items-center gap-3 mb-4">
            <div role="radiogroup" aria-label="Maandagmail" className="inline-flex rounded-lg border border-border overflow-hidden">
              {([[false, 'Uit'], [true, 'Aan']] as const).map(([v, label]) => (
                <button key={label} type="button" role="radio" aria-checked={info.on === v} disabled={!!busy} onClick={() => { if (info.on !== v) toggle(v) }}
                  className={`px-4 py-2.5 text-sm font-medium ${info.on === v ? 'bg-primary-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>{label}</button>
              ))}
            </div>
            {busy === 'switch' && <Loader2 size={15} className="animate-spin text-gray-400" />}
          </div>
          <p className="text-sm text-gray-700">
            Vandaag zouden {gezinnen(info.families)} een mail krijgen. <Link href="/beheer/ouders" className="font-medium text-primary-600 hover:text-primary-700">E-mailadressen nakijken</Link>
          </p>
          {info.last && (
            <p className={`mt-1 text-sm ${info.last.failed ? 'text-amber-800' : 'text-gray-500'}`}>
              Week van {format(parseISO(info.last.week), 'd MMMM', { locale: nl })}: {info.last.sent} verstuurd{info.last.failed > 0 && `, ${info.last.failed} niet gelukt`}.
            </p>
          )}
          <details className="mt-4 rounded-xl border border-border">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-gray-800">Voorbeeld van de mail</summary>
            <div className="border-t border-border px-4 py-3 text-sm text-gray-700">
              <p className="font-medium text-gray-900 mb-2">{info.example.subject}</p>
              <p className="whitespace-pre-line break-words">{info.example.text}</p>
              <button type="button" onClick={test} disabled={!!busy} className="btn-secondary text-sm mt-4">
                {busy === 'test' ? <><Loader2 size={14} className="animate-spin" /> Versturen…</> : 'Stuur mij een test'}
              </button>
            </div>
          </details>
        </>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`mt-3 text-sm ${msg.ok ? 'text-green-700' : 'text-red-700'}`}>{msg.text}</p>}
    </div>
  )
}
