'use client'

// One pupil's turn: the passage (filled in beforehand), new or repetition, how
// it went. Below it the last turns, to look back and to delete a wrong one.

import { useState } from 'react'
import { X, Loader2, Trash2 } from 'lucide-react'
import { format, parseISO } from 'date-fns'
import { nl } from 'date-fns/locale'
import { useScrollLock } from '@/lib/hooks/useScrollLock'
import { ask } from '@/lib/ask'
import {
  SURAHS, TURN_RESULTS, draftProblem, nextTurn, passage, turnResult,
  type KoranTurn, type TurnDraft, type TurnResult,
} from '@/lib/koran'

interface Props {
  name: string
  turns: KoranTurn[]          // newest first
  canEdit: boolean
  onSave: (d: { surah: number; ayah_from: number; ayah_to: number; kind: TurnDraft['kind']; result: TurnResult }) => Promise<string | null>
  onDelete: (id: string) => Promise<string | null>
  onClose: () => void
}

export function TurnDialog({ name, turns, canEdit, onSave, onDelete, onClose }: Props) {
  useScrollLock()
  const [d, setD] = useState<TurnDraft>(() => nextTurn(turns))
  const [result, setResult] = useState<TurnResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (patch: Partial<TurnDraft>) => { setD(x => ({ ...x, ...patch })); setError('') }

  async function save() {
    const problem = draftProblem(d) ?? (result ? null : 'Kies hoe het ging.')
    if (problem) { setError(problem); return }
    setBusy(true)
    const failed = await onSave({ surah: d.surah!, ayah_from: Number(d.from), ayah_to: Number(d.to || d.from), kind: d.kind, result: result! })
    setBusy(false)
    if (failed) setError(failed)
  }

  async function remove(t: KoranTurn) {
    if (!await ask(`De beurt ${passage(t)} van ${format(parseISO(t.heard_on), 'd MMMM', { locale: nl })} verwijderen?`)) return
    setBusy(true)
    const failed = await onDelete(t.id)
    setBusy(false)
    if (failed) setError(failed)
  }

  const choice = (on: boolean) => `flex-1 min-h-[44px] rounded-xl border px-2 text-sm font-medium transition-colors ${
    on ? 'border-primary-600 bg-primary-600 text-white' : 'border-border bg-white text-gray-700 hover:bg-gray-50'}`

  return (
    <div className="modal-overlay modal-sheet z-50 bg-black/40" role="dialog" aria-modal="true" aria-labelledby="turn-title">
      <div className="w-full sm:max-w-md max-h-full overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white p-5 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 id="turn-title" className="font-semibold text-gray-900 break-words min-w-0">{name}</h2>
          <button onClick={onClose} disabled={busy} className="p-2 -m-1 text-gray-400 hover:text-gray-600" aria-label="Sluiten"><X size={18} /></button>
        </div>

        {canEdit && (
          <div className="space-y-4">
            <div>
              <label htmlFor="kt-surah" className="label">Soera</label>
              <select id="kt-surah" className="input" value={d.surah ?? ''}
                onChange={e => set({ surah: e.target.value ? Number(e.target.value) : null, from: '1', to: '' })}>
                <option value="">Kies een soera…</option>
                {SURAHS.map(([n, v], i) => <option key={i} value={i + 1}>{i + 1}. {n} ({v})</option>)}
              </select>
            </div>
            <div className="flex gap-3">
              <div className="flex-1">
                <label htmlFor="kt-from" className="label">Van vers</label>
                <input id="kt-from" className="input" inputMode="numeric" value={d.from} onChange={e => set({ from: e.target.value })} />
              </div>
              <div className="flex-1">
                <label htmlFor="kt-to" className="label">Tot vers</label>
                <input id="kt-to" className="input" inputMode="numeric" value={d.to} onChange={e => set({ to: e.target.value })} />
              </div>
            </div>
            <div role="radiogroup" aria-label="Nieuw of herhaling" className="flex gap-2">
              {(['nieuw', 'herhaling'] as const).map(k => (
                <button key={k} role="radio" aria-checked={d.kind === k} onClick={() => set({ kind: k })} className={choice(d.kind === k)}>
                  {k === 'nieuw' ? 'Nieuw' : 'Herhaling'}
                </button>
              ))}
            </div>
            <div>
              <span className="label">Hoe ging het?</span>
              <div role="radiogroup" aria-label="Hoe ging het?" className="flex gap-2">
                {TURN_RESULTS.map(r => (
                  <button key={r.key} role="radio" aria-checked={result === r.key} onClick={() => { setResult(r.key); setError('') }} className={choice(result === r.key)}>
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p>}

        {canEdit && (
          <button onClick={save} disabled={busy} className="btn-primary w-full justify-center mt-4 min-h-[44px]">
            {busy ? <><Loader2 size={15} className="animate-spin" /> Even geduld…</> : 'Beurt opslaan'}
          </button>
        )}

        {turns.length > 0 && (
          <div className="mt-5 border-t border-border pt-4">
            <h3 className="text-xs font-semibold text-gray-500 mb-1">Laatste beurten</h3>
            <ul className="divide-y divide-border">
              {turns.slice(0, 5).map(t => (
                <li key={t.id} className="flex items-center gap-2 py-2">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-gray-800">{passage(t)}</div>
                    <div className="text-xs text-gray-500">{format(parseISO(t.heard_on), 'EEE d MMM', { locale: nl })}{t.kind === 'herhaling' && ' · herhaling'}</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-lg text-xs font-semibold whitespace-nowrap ${turnResult(t.result).chip}`}>{turnResult(t.result).label}</span>
                  {canEdit && (
                    <button onClick={() => remove(t)} disabled={busy} className="p-2.5 -mr-2 text-gray-400 hover:text-red-600" aria-label={`Beurt ${passage(t)} verwijderen`}>
                      <Trash2 size={15} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}
