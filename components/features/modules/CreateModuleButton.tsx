'use client'

import { classLabel, byClassLabel, inActiveYear } from '@/lib/utils'
import { useState, useEffect } from 'react'
import { supabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { useSearchParams, useRouter } from 'next/navigation'
import { Plus, X, Loader2, BookOpen } from 'lucide-react'
import { useScrollLock } from '@/lib/hooks/useScrollLock'

export default function CreateModuleButton({ onCreated }: { onCreated?: () => void }) {
  const { profile } = useProfile()
  const searchParams = useSearchParams()
  const router = useRouter()
  const [open, setOpen]       = useState(false)
  useScrollLock(open)
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState('')
  const [classes, setClasses] = useState<any[]>([])
  const [form, setForm]       = useState({
    class_id: searchParams?.get('klas') ?? '',
    title: '', description: '', is_visible: true,
  })

  useEffect(() => {
    if (!open || !profile) return
    async function load() {
      if (profile!.role === 'admin') {
        const { data, error } = await supabase.from('classes').select('id, name, groups(name), school_years(is_active)').eq('tenant_id', profile!.tenant_id).eq('is_archived', false)
        if (error) { console.error(error); setError('De klassen konden niet geladen worden. Sluit en open dit venster opnieuw.'); return }
        setClasses((data ?? []).filter(inActiveYear).sort(byClassLabel))
      } else {
        const { data, error } = await supabase.from('class_teachers').select('classes(id, name, groups(name), school_years(is_active))').eq('teacher_id', profile!.id)
        if (error) { console.error(error); setError('De klassen konden niet geladen worden. Sluit en open dit venster opnieuw.'); return }
        setClasses((data?.map((d: any) => d.classes).filter(Boolean).filter(inActiveYear) ?? []).sort(byClassLabel))
      }
    }
    load()
  }, [open, profile])

  async function handleCreate() {
    if (!form.class_id || !form.title.trim()) return
    setLoading(true)
    setError('')
    try {
      const { error: err } = await supabase.from('lesson_modules').insert({
        class_id: form.class_id, created_by: profile!.id,
        title: form.title.trim(), description: form.description || null,
        is_visible: form.is_visible,
      })
      // Don't surface err.message: it is the raw Postgres/PostgREST string, in
      // English, e.g. "duplicate key value violates unique constraint ...".
      if (err) {
        console.error(err)
        setError('De module kon niet worden aangemaakt. Probeer het opnieuw.')
        return
      }
      setOpen(false)
      setForm({ class_id: '', title: '', description: '', is_visible: true })
      // router.refresh() only re-runs server components; the lesmodules list
      // fetches client-side in a useEffect, so the new module never appeared
      // until a manual page reload.
      onCreated?.()
    } finally { setLoading(false) }
  }

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn-primary"><Plus size={16}/> Nieuwe module</button>
      {open && (
        <div className="modal-overlay z-50">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setOpen(false)}/>
          <div className="relative bg-white rounded-2xl shadow-modal w-full max-w-md animate-slide-up">
            <div className="flex items-center justify-between p-6 border-b border-border">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-primary-50 rounded-lg flex items-center justify-center"><BookOpen size={16} className="text-primary-600"/></div>
                <h2 className="font-semibold text-gray-900">Nieuwe lesmodule</h2>
              </div>
              <button onClick={() => setOpen(false)} className="text-gray-400 hover:text-gray-600"><X size={18}/></button>
            </div>
            <div className="p-6 space-y-4">
              <div><label className="label">Klas *</label>
                <select value={form.class_id} onChange={e => setForm(p => ({ ...p, class_id: e.target.value }))} className="input">
                  <option value="">Kies een klas…</option>
                  {classes.map(c => <option key={c.id} value={c.id}>{classLabel(c)}</option>)}
                </select>
              </div>
              <div><label className="label">Naam *</label>
                <input type="text" value={form.title} onChange={e => setForm(p => ({ ...p, title: e.target.value }))} placeholder="Bijv. Week 3 — Tajweed" className="input"/>
              </div>
              <div><label className="label">Beschrijving <span className="text-gray-400">(optioneel)</span></label>
                <textarea rows={2} value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} placeholder="Korte beschrijving…" className="input resize-none"/>
              </div>
              <label className="flex items-center gap-3 p-3 rounded-xl border border-border hover:bg-gray-50 cursor-pointer">
                <input type="checkbox" checked={form.is_visible} onChange={e => setForm(p => ({ ...p, is_visible: e.target.checked }))}/>
                <div><div className="text-sm font-medium text-gray-800">Zichtbaar voor leerlingen</div><div className="text-xs text-gray-500">Leerlingen zien dit meteen</div></div>
              </label>
            </div>
            {error && (
              <div className="mx-6 mb-2 p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600">{error}</div>
            )}
            <div className="flex gap-3 p-6 border-t border-border">
              <button onClick={() => setOpen(false)} className="btn-secondary flex-1 justify-center">Annuleren</button>
              <button onClick={handleCreate} disabled={loading || !form.class_id || !form.title.trim()} className="btn-primary flex-1 justify-center">
                {loading ? <><Loader2 size={15} className="animate-spin"/> Aanmaken…</> : 'Module aanmaken'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
