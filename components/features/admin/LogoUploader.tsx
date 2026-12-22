'use client'

import { ask } from '@/lib/ask'
// Upload a school's logo: pick a file, see it in every place it will appear,
// choose the background, save. The image work happens here, in the browser
// (lib/logo-image.ts); /api/tenant/logo stores the two PNGs in our own bucket.
//
// Used by the school's admin (Beheer, own school) and by super_admin (superadmin
// edit form, any school: pass tenantId).

import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase/singleton'
import { Loader2, Upload, Trash2, Check, Menu } from 'lucide-react'
import { SchoolLogo, type LogoSource } from '@/components/ui/SchoolLogo'
import {
  ACCEPT, processLogo, defaultCrop, renderIcon, toPngBlob, type LogoBg, type ProcessedLogo,
} from '@/lib/logo-image'

/** Tell the dashboard layout to re-read the school (sidebar + phone bar). */
export const TENANT_UPDATED = 'masjidconnect:tenant-updated'

interface Props {
  schoolName: string
  current: LogoSource
  tenantId?: string                  // super_admin only; an admin always gets their own school
  onSaved?: (next: LogoSource) => void
}

export default function LogoUploader({ schoolName, current, tenantId, onSaved }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<'read' | 'save' | 'delete' | null>(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [picked, setPicked] = useState<{ logo: ProcessedLogo; logoUrl: string; iconUrl: string; icon: HTMLCanvasElement } | null>(null)
  const [bg, setBg] = useState<LogoBg>((current.logo_bg as LogoBg) || 'light')

  useEffect(() => { if (!picked) setBg((current.logo_bg as LogoBg) || 'light') }, [current.logo_bg, picked])

  async function onFile(file: File | undefined) {
    if (!file) return
    setError(''); setDone(''); setBusy('read')
    try {
      const logo = await processLogo(file)
      const icon = renderIcon(logo, defaultCrop(logo))
      setPicked({ logo, icon, logoUrl: logo.canvas.toDataURL('image/png'), iconUrl: icon.toDataURL('image/png') })
      setBg(logo.suggestedBg)
    } catch (e: any) {
      setError(e?.message || 'Dit bestand kan niet gebruikt worden.')
    }
    setBusy(null)
    if (inputRef.current) inputRef.current.value = ''
  }

  async function authHeader() {
    const { data: { session } } = await supabase.auth.getSession()
    return { Authorization: `Bearer ${session?.access_token}` }
  }

  async function save() {
    if (!picked && bg === current.logo_bg) return
    setError(''); setDone(''); setBusy('save')
    try {
      // Without a new file only the background is sent; the stored logo stays.
      const body = new FormData()
      if (picked) {
        body.append('logo', await toPngBlob(picked.logo.canvas), 'logo.png')
        body.append('icon', await toPngBlob(picked.icon), 'icon.png')
      }
      body.append('bg', bg)
      if (tenantId) body.append('tenantId', tenantId)
      const res = await fetch('/api/tenant/logo', { method: 'POST', headers: await authHeader(), body })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Opslaan mislukt.')
      setPicked(null)
      setDone('Het logo is opgeslagen.')
      onSaved?.(data)
      window.dispatchEvent(new Event(TENANT_UPDATED))
    } catch (e: any) {
      setError(e?.message || 'Opslaan mislukt.')
    }
    setBusy(null)
  }

  async function remove() {
    if (!await ask('Het logo verwijderen? In de app en op nieuwe rapporten staat dan weer alleen de naam van de school.')) return
    setError(''); setDone(''); setBusy('delete')
    try {
      const q = tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : ''
      const res = await fetch(`/api/tenant/logo${q}`, { method: 'DELETE', headers: await authHeader() })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Verwijderen mislukt.')
      setPicked(null)
      setDone('Het logo is verwijderd.')
      onSaved?.({ logo_url: null, logo_icon_url: null, logo_bg: 'light' })
      window.dispatchEvent(new Event(TENANT_UPDATED))
    } catch (e: any) {
      setError(e?.message || 'Verwijderen mislukt.')
    }
    setBusy(null)
  }

  // What the previews show: the picked file, else what is saved now.
  const shown: LogoSource = picked
    ? { logo_url: picked.logoUrl, logo_icon_url: picked.iconUrl, logo_bg: bg }
    : { ...current, logo_bg: bg }
  const hasLogo = !!shown.logo_url

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input ref={inputRef} type="file" accept={ACCEPT} className="hidden"
          onChange={e => onFile(e.target.files?.[0])} />
        <button type="button" onClick={() => inputRef.current?.click()} disabled={!!busy}
          className="btn-secondary text-sm flex items-center gap-1.5">
          {busy === 'read' ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
          {current.logo_url || picked ? 'Ander bestand kiezen' : 'Logo kiezen'}
        </button>
        {current.logo_url && !picked && (
          <button type="button" onClick={remove} disabled={!!busy}
            className="text-sm text-red-600 hover:text-red-700 flex items-center gap-1.5 px-2 py-1.5">
            {busy === 'delete' ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />} Verwijderen
          </button>
        )}
      </div>
      <p className="text-xs text-gray-500">
        PNG, JPG, SVG of WebP, maximaal 5 MB. Witruimte rond het logo wordt automatisch weggeknipt.
        Een SVG of een groot PNG-bestand geeft het scherpste resultaat op het rapport.
      </p>

      {hasLogo && (
        <>
          <div>
            <div className="text-sm font-medium text-gray-800 mb-1.5">Achtergrond</div>
            <div role="radiogroup" aria-label="Achtergrond van het logo" className="inline-flex rounded-lg border border-border overflow-hidden">
              {([['light', 'Licht'], ['dark', 'Donker']] as const).map(([k, label]) => (
                <button key={k} type="button" role="radio" aria-checked={bg === k} disabled={!!busy}
                  onClick={() => setBg(k)}
                  className={`text-sm px-3 py-1.5 ${bg === k ? 'bg-primary-600 text-white font-medium' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
                  {label}
                </button>
              ))}
            </div>
            <p className="text-xs text-gray-500 mt-1">Kies Donker voor een wit of heel licht logo; op wit is dat onzichtbaar.</p>
          </div>

          {/* Every place the logo appears, at its real size. */}
          <div className="grid gap-3 sm:grid-cols-2 min-w-0">
            <figure className="rounded-xl border border-border bg-white p-4 min-w-0 overflow-hidden">
              <figcaption className="text-xs text-gray-400 mb-2">Zijbalk (computer)</figcaption>
              <div className="w-[200px] max-w-full">
                <SchoolLogo tenant={shown} variant="full" maxWidth={196} maxHeight={44} className="mb-2.5" />
                <div className="font-semibold text-gray-900 text-sm truncate">{schoolName}</div>
              </div>
            </figure>
            <figure className="rounded-xl border border-border bg-white p-4 min-w-0 overflow-hidden">
              <figcaption className="text-xs text-gray-400 mb-2">Bovenbalk (telefoon)</figcaption>
              <div className="flex items-center justify-between border border-gray-200 rounded-lg px-3 py-3 max-w-[340px] min-w-0">
                <Menu size={20} className="text-gray-600 flex-shrink-0" />
                <span className="flex items-center gap-2 min-w-0 px-2">
                  <SchoolLogo tenant={shown} variant="full" maxWidth={112} maxHeight={28} className="flex-shrink-0" />
                  <span className="font-semibold text-sm text-gray-900 truncate">{schoolName}</span>
                </span>
                <span className="w-7 flex-shrink-0" />
              </div>
            </figure>
            <figure className="rounded-xl border border-border bg-white p-4 sm:col-span-2 min-w-0 overflow-hidden">
              <figcaption className="text-xs text-gray-400 mb-2">Rapport (bovenaan het blad)</figcaption>
              <div className="flex items-start justify-between gap-4 border-b-2 border-gray-800 pb-2">
                <div className="text-left text-xs leading-relaxed min-w-0">
                  <div className="font-bold text-sm">{schoolName}</div>
                  <div className="text-gray-500">Adres · Gemeente</div>
                </div>
                <span className={`flex-shrink min-w-0 ${shown.logo_bg === 'dark' ? 'rounded-md px-2.5 py-1.5 bg-gray-800' : ''}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- preview of a local file */}
                  <img src={shown.logo_url!} alt="" className="block w-auto h-auto max-w-full" style={{ maxHeight: 56, maxWidth: 'min(265px, 100%)' }} />
                </span>
              </div>
            </figure>
          </div>
        </>
      )}

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {done && <p role="status" className="text-sm text-primary-700 flex items-center gap-1.5"><Check size={14} /> {done}</p>}

      {(picked || (current.logo_url && bg !== current.logo_bg)) && (
        <div className="flex gap-2">
          <button type="button" onClick={save} disabled={!!busy} className="btn-primary text-sm flex items-center gap-1.5">
            {busy === 'save' ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Opslaan
          </button>
          <button type="button" disabled={!!busy}
            onClick={() => { setPicked(null); setBg((current.logo_bg as LogoBg) || 'light'); setError('') }}
            className="h-9 px-4 rounded-lg text-sm font-medium text-gray-600 hover:bg-gray-100">
            Annuleren
          </button>
        </div>
      )}
    </div>
  )
}
