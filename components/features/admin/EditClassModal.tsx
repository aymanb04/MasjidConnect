'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase/singleton'
import { X, Loader2, CheckCircle2 } from 'lucide-react'
import { useScrollLock } from '@/lib/hooks/useScrollLock'
import { refreshDraftLabels } from '@/lib/rapport'
import { CLASS_COLORS } from '@/lib/class-colors'

// Change a class's name, group, description or colour. Until 2026-12-13 these
// could only be chosen when the class was made.
//
// Only the classes row changes: pupils, teachers, homework, scores and
// attendance hang on the class id and stay where they are. The school year is
// not editable, and only groups of the class's own year are offered.
//
// No API route needed: `admin_manage_classes` (schema.sql) lets an admin write
// the classes of their own school only.

interface Props {
  klas: {
    id: string; name: string; description: string | null; color: string
    group_id: string | null; school_year_id: string; koran_turns: boolean
  }
  tenantId: string
  onClose: () => void
  onSaved: () => void
}

export function EditClassModal({ klas, tenantId, onClose, onSaved }: Props) {
  useScrollLock()

  const [name, setName]               = useState(klas.name)
  const [description, setDescription] = useState(klas.description ?? '')
  const [color, setColor]             = useState(klas.color)
  const [koranTurns, setKoranTurns]   = useState(klas.koran_turns)
  const [groupId, setGroupId]         = useState(klas.group_id ?? '')
  const [newGroup, setNewGroup]       = useState('')
  const [groups, setGroups]           = useState<{ id: string; name: string }[]>([])
  const [loading, setLoading]         = useState(true)
  const [loadFailed, setLoadFailed]   = useState(false)
  const [saving, setSaving]           = useState(false)
  const [done, setDone]               = useState(false)
  const [error, setError]             = useState('')
  const [changed, setChanged]         = useState(false)

  // The page reloads (and drops this dialog) on onSaved, so only call it when
  // closing: otherwise a message shown here would disappear at once.
  function close() {
    onClose()
    if (changed) onSaved()
  }

  useEffect(() => {
    supabase.from('groups').select('id, name')
      .eq('tenant_id', tenantId).eq('school_year_id', klas.school_year_id).order('name')
      .then(({ data, error: gErr }) => {
        if (gErr) {
          console.error('[EditClassModal] groups:', gErr)
          setError('De groepen konden niet geladen worden. Sluit dit venster en probeer opnieuw.')
          setLoadFailed(true)
        }
        setGroups((data ?? []).sort((a, b) => a.name.localeCompare(b.name, 'nl', { numeric: true })))
        setLoading(false)
      })
  }, [tenantId, klas.school_year_id])

  const isNew  = groupId === 'new'
  const canSave = !saving && !loadFailed && !!name.trim() && (!isNew || !!newGroup.trim())

  async function save() {
    if (!canSave) return
    setSaving(true)
    setError('')
    try {
      let gid: string | null = groupId || null
      if (isNew) {
        const wanted = newGroup.trim()
        // Already there (also after a failed first try): use it, don't make a second.
        const existing = groups.find(g => g.name.trim().toLowerCase() === wanted.toLowerCase())
        if (existing) gid = existing.id
        else {
          const { data, error: gErr } = await supabase.from('groups')
            .insert({ tenant_id: tenantId, school_year_id: klas.school_year_id, name: wanted })
            .select('id, name').single()
          if (gErr || !data) {
            console.error('[EditClassModal] new group:', gErr)
            setError('De groep kon niet worden aangemaakt. Probeer het opnieuw.')
            return
          }
          setGroups(gs => [...gs, data])
          gid = data.id
        }
        setGroupId(gid!)
        setNewGroup('')
      }

      // .select(): an update that RLS filters out gives no error, only no row.
      const { data: saved, error: cErr } = await supabase.from('classes')
        .update({ name: name.trim(), description: description.trim() || null, color, group_id: gid, koran_turns: koranTurns })
        .eq('id', klas.id).select('id').maybeSingle()
      if (cErr || !saved) {
        console.error('[EditClassModal] update:', cErr ?? 'no row updated')
        setError('Opslaan mislukt. Probeer het opnieuw.')
        return
      }
      setChanged(true)

      // Rapports carry a copy of the subject name and the level.
      if (name.trim() !== klas.name || gid !== klas.group_id) {
        try {
          await refreshDraftLabels({ id: klas.id, name: name.trim(), school_year_id: klas.school_year_id })
        } catch (e) {
          console.error('[EditClassModal] drafts:', e)
          setError('De klas is opgeslagen, maar niet alle concept-rapporten zijn bijgewerkt. Klik nog eens op Opslaan.')
          return
        }
      }

      setDone(true)
      setTimeout(() => { onClose(); onSaved() }, 900)
    } finally { setSaving(false) }
  }

  return (
    <div className="modal-overlay modal-sheet z-50 bg-black/40"
         role="dialog" aria-modal="true" aria-labelledby="edit-class-title">
      <div className="w-full sm:max-w-md max-h-full overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white p-5 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 id="edit-class-title" className="font-semibold text-gray-900">Klas bewerken</h2>
          <button onClick={close} className="p-1 text-gray-400 hover:text-gray-600" aria-label="Sluiten">
            <X size={18} />
          </button>
        </div>

        {done ? (
          <div className="py-8 text-center">
            <CheckCircle2 size={28} className="mx-auto text-primary-600" />
            <p className="mt-3 text-sm text-gray-700">Opgeslagen.</p>
          </div>
        ) : loading ? (
          <div className="py-10 text-center"><Loader2 size={22} className="mx-auto animate-spin text-primary-600" /></div>
        ) : (
          <>
            <div className="space-y-4">
              <div>
                <label htmlFor="ec-group" className="label">Groep</label>
                <select id="ec-group" className="input" value={groupId} onChange={e => setGroupId(e.target.value)}>
                  <option value="">Geen groep</option>
                  {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                  <option value="new">+ Nieuwe groep aanmaken…</option>
                </select>
                {isNew && (
                  <input className="input mt-2" value={newGroup} onChange={e => setNewGroup(e.target.value)}
                         aria-label="Naam van de nieuwe groep" placeholder="Naam van de groep (bijv. Groep 1)" />
                )}
              </div>
              <div>
                <label htmlFor="ec-name" className="label">Vak</label>
                <input id="ec-name" className="input" value={name} onChange={e => setName(e.target.value)} />
              </div>
              <div>
                <label htmlFor="ec-desc" className="label">
                  Beschrijving <span className="font-normal text-gray-500">(optioneel)</span>
                </label>
                <input id="ec-desc" className="input" value={description} onChange={e => setDescription(e.target.value)} />
              </div>
              <div>
                <span className="label">Kleur</span>
                <div className="flex gap-2 flex-wrap">
                  {CLASS_COLORS.map((c, i) => (
                    <button key={c} type="button" onClick={() => setColor(c)}
                      aria-label={`Kleur ${i + 1}`} aria-pressed={color === c}
                      className={`w-8 h-8 rounded-lg transition-all ${color === c ? 'ring-2 ring-offset-2 ring-gray-400 scale-110' : 'hover:scale-105'}`}
                      style={{ backgroundColor: c }} />
                  ))}
                </div>
              </div>
              <label className="flex items-start gap-2.5 text-sm text-gray-700">
                <input type="checkbox" className="mt-0.5 h-4 w-4 flex-shrink-0 accent-primary-600"
                       checked={koranTurns} onChange={e => setKoranTurns(e.target.checked)} />
                <span>
                  Koran-beurten bijhouden
                  <span className="block text-xs text-gray-500">
                    De leerkracht noteert wat elke leerling opzegde. De leerling ziet de eigen beurten.
                  </span>
                </span>
              </label>
            </div>

            <p className="mt-4 rounded-lg bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-600">
              Leerlingen, leerkrachten, huiswerk, punten en aanwezigheden blijven bij de klas.
              Gepubliceerde rapporten veranderen niet.
            </p>

            {error && (
              <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p>
            )}

            <div className="mt-6 flex items-center justify-end gap-2">
              <button onClick={close} className="btn-secondary">{changed ? 'Sluiten' : 'Annuleren'}</button>
              <button onClick={save} disabled={!canSave} className="btn-primary min-w-28 justify-center">
                {saving ? <><Loader2 size={15} className="animate-spin" /> Opslaan…</> : 'Opslaan'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
