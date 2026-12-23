'use client'

// Cells of the Puntenlijst. Each cell keeps what is typed in it: opening or
// saving another pupil never closes or empties this one, and a save that failed
// stays red with the typed value until it is saved.

import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, Pencil, Plus, X } from 'lucide-react'
import { parseScore, showScore } from '@/lib/parse-score'

/** Resolves to null when saved, or to the reason why not. */
type Save = (score: number, max: number) => Promise<string | null>

/** 'open' = typed but not saved (yet), 'failed' = could not be saved, null = nothing waiting. */
export type CellState = 'open' | 'failed' | null
function useReport(state: CellState, onState?: (s: CellState) => void) {
  const latest = useRef(onState)
  useEffect(() => { latest.current = onState })
  useEffect(() => { latest.current?.(state) }, [state])
  useEffect(() => () => latest.current?.(null), [])
}

/** A test or exam: "+" → type → leave the field (or Enter, or ✓) → saved. */
export function PointCell({ label, score, max, askMax, chip, onSave, onDelete, onState }: {
  label: string; score: number | null; max: number
  /** The exam has its own maximum per pupil. */
  askMax?: boolean
  chip: { className: string; text: string }
  onSave: Save; onDelete: () => void; onState?: (s: CellState) => void
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [maxText, setMaxText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // Refs, because a save can still be running while someone types on.
  const typed = useRef({ text: '', max: '' }), saved = useRef({ score, max })
  const running = useRef(false), again = useRef(false), closed = useRef(true)
  useEffect(() => { if (!running.current) saved.current = { score, max } }, [score, max])
  const changed = open && parseScore(text) !== null && (parseScore(text) !== score || (!!askMax && parseScore(maxText) !== max))
  useReport(err ? 'failed' : changed || busy ? 'open' : null, onState)

  const show = (t: string, m: string) => { setText(t); setMaxText(m); typed.current = { text: t, max: m } }
  function start() { show(showScore(score), showScore(max)); setErr(''); setOpen(true); closed.current = false }
  function close() { setOpen(false); setErr(''); closed.current = true; again.current = false }

  async function commit() {
    if (closed.current) return
    if (running.current) { again.current = true; return }   // once more, with what is typed by then
    do {
      again.current = false
      const { text, max: maxText } = typed.current
      const value = parseScore(text), top = askMax ? parseScore(maxText) : max
      if (value === null || (value === saved.current.score && top === saved.current.max)) { close(); return }
      if (!top || Number.isNaN(top) || Number.isNaN(value) || value > top) {
        setErr(top ? `Niet bewaard: 0 tot ${showScore(top)}` : 'Niet bewaard: vul het maximum in')
        return
      }
      const sending = typed.current
      running.current = true; setBusy(true); setErr('')
      const why = await onSave(value, top).catch(e => { console.error(e); return 'probeer opnieuw' })
      running.current = false; setBusy(false)
      if (!why) saved.current = { score: value, max: top }
      if (closed.current) return
      if (why) { if (!again.current) setErr(`Niet bewaard: ${why}`) }
      else if (typed.current === sending) { close(); return }
    } while (again.current)
  }

  if (!open) return score !== null ? (
    <div className="flex items-center gap-1 justify-center group">
      <span className={`inline-block px-2 py-0.5 rounded-lg text-xs font-medium ${chip.className}`}>{chip.text}</span>
      <button onClick={start} title="Bewerken" aria-label={`${label} bewerken`}
        className="text-gray-400 hover:text-gray-500 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity p-0.5"><Pencil size={11} /></button>
      <button onClick={onDelete} title="Verwijderen" aria-label={`${label} verwijderen`}
        className="text-gray-400 hover:text-red-400 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity p-0.5"><X size={11} /></button>
    </div>
  ) : (
    <button onClick={start} title="Score invoeren" aria-label={label}
      className="mx-auto flex h-8 w-14 items-center justify-center rounded-lg border border-dashed border-gray-300 text-gray-400 transition-colors hover:border-amber-400 hover:bg-amber-50 hover:text-amber-600"><Plus size={13} /></button>
  )

  const field = `input w-16 text-center text-xs py-1 ${err ? 'border-red-400 bg-red-50' : ''}`
  const keys = (e: React.KeyboardEvent) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') close() }
  return (
    // Leaving the cell saves; going from the score to the maximum does not.
    <div onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commit() }}>
      <div className="flex items-center gap-1 justify-center">
        <input type="text" inputMode="decimal" autoFocus aria-label={label} aria-invalid={!!err} value={text} placeholder={askMax ? 'Score' : `/${max}`}
          onChange={e => show(e.target.value, maxText)} onKeyDown={keys} className={field} />
        {askMax && <>
          <span className="text-gray-400 text-xs">/</span>
          <input type="text" inputMode="decimal" aria-label={`Maximum, ${label}`} value={maxText} placeholder="Max"
            onChange={e => show(text, e.target.value)} onKeyDown={keys} className={field} />
        </>}
        {/* preventDefault: tapping a button must not count as leaving the field first. */}
        <button onMouseDown={e => e.preventDefault()} onClick={commit} disabled={busy} title="Opslaan (Enter)" aria-label="Opslaan"
          className="text-green-600 hover:text-green-700 p-0.5">{busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}</button>
        <button onMouseDown={e => e.preventDefault()} onClick={close} title="Annuleren (Esc)" aria-label="Annuleren"
          className="text-gray-400 hover:text-gray-600 p-0.5"><X size={13} /></button>
      </div>
      {err && <p role="alert" className="mt-0.5 text-[11px] leading-snug text-red-600">{err}</p>}
    </div>
  )
}

/** A beoordeling: always a field, empty = no score. Saved on leaving the field. */
export function MarkCell({ label, score, onSave, onState }: {
  label: string; score: number | null; onSave: (raw: number | null) => Promise<string | null>
  onState?: (s: CellState) => void
}) {
  const [text, setText] = useState(showScore(score))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const typed = useRef(text), saved = useRef(score), running = useRef(false), again = useRef(false)
  useReport(err ? 'failed' : busy || !Object.is(parseScore(text), score) ? 'open' : null, onState)

  // One save at a time, always ending with what is in the field.
  async function commit() {
    if (running.current) { again.current = true; return }
    do {
      again.current = false
      const value = parseScore(typed.current)
      if (value === saved.current) { setErr(''); return }
      if (Number.isNaN(value)) { setErr('Niet bewaard: geen getal'); return }
      running.current = true; setBusy(true); setErr('')
      const why = await onSave(value).catch(e => { console.error(e); return 'probeer opnieuw' })
      running.current = false; setBusy(false)
      if (!why) saved.current = value
      else if (!again.current) setErr(`Niet bewaard: ${why}`)
    } while (again.current)
  }

  return (
    <div>
      <div className="inline-flex items-center gap-1">
        <input type="text" inputMode="decimal" aria-label={label} aria-invalid={!!err} placeholder="—" value={text}
          onChange={e => { setText(e.target.value); typed.current = e.target.value }} onBlur={commit}
          className={`input text-sm w-16 text-center py-1 ${err ? 'border-red-400 bg-red-50' : ''}`} />
        {busy && <Loader2 size={12} className="animate-spin text-gray-400" />}
      </div>
      {err && <p role="alert" className="mt-0.5 text-[11px] leading-snug text-red-600">{err}</p>}
    </div>
  )
}
