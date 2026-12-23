'use client'

import { ask } from '@/lib/ask'
// Lesdoelen of one class (migration 58), and marking them for the rapport
// "dagelijks werk". De Kroon asked for it on 2026-12-03: per level a list of
// goals each semester, and per pupil and goal Uitstekend / Goed / Voldoende /
// Onvoldoende, a comment with every Onvoldoende and one general comment.
//
// Top: the goals (admin or a teacher of this class). Bottom: every pupil of
// the class. Opening the page makes the dagelijks werk rapports that are
// missing (migration 59), so there is no "generate" step for anyone.
// Two ways to mark: "Per leerling" (one pupil at a time, then Afronden en
// volgende) and "Overzicht" (a grid of pupils x goals; a tap selects a box,
// the next taps cycle the mark; "Rest: Goed" fills a goal's empty boxes; in
// Per leerling it fills that pupil's goals without a mark).

import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { getSupabase } from '@/lib/supabase/singleton'
import { useUnsaved } from '@/lib/hooks/useUnsaved'
import { readAll } from '@/lib/rapport'
import { useProfile } from '@/lib/hooks/useProfile'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import { ScrollX } from '@/components/ui/ScrollX'
import { MARKS, markLabel, type MarkKey } from '@/lib/rapport-marks'
import {
  loadGoals, loadGoalMarks, goalLineProblem, goalNeedsComment, parseGoalList,
  type Goal, type GoalMark,
} from '@/lib/rapport-goals'
import { ArrowLeft, Plus, Trash2, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, Pencil, Check, X, Loader2, ClipboardPaste, Copy, CircleCheck } from 'lucide-react'

type Line = { id: string; rapport_card_id: string; comment: string | null; done_at: string | null }
type Card = { id: string; student_id: string; status: 'draft' | 'published' }
type Row = { line: Line; card: Card; name: string }

const CYCLE: (MarkKey | null)[] = [null, 'uitstekend', 'goed', 'voldoende', 'onvoldoende']
const SHORT: Record<MarkKey, string> = { uitstekend: 'U', goed: 'G', voldoende: 'V', onvoldoende: 'O' }
const CELL: Record<MarkKey | 'none', string> = {
  none:        'border-dashed border-gray-300 bg-white text-gray-400',
  uitstekend:  'border-primary-600 bg-primary-600 text-white',
  goed:        'border-primary-200 bg-primary-100 text-primary-800',
  voldoende:   'border-amber-300 bg-amber-50 text-amber-800',
  onvoldoende: 'border-red-300 bg-red-50 text-red-800',
}

function defaultSemester(): 1 | 2 {
  const m = new Date().getMonth()          // Feb-Aug: semester 2
  return m >= 1 && m <= 7 ? 2 : 1
}

export default function LesdoelenPage() {
  const { klasId } = useParams<{ klasId: string }>()
  const { profile, loading: profileLoading } = useProfile()

  const [semester, setSemester] = useState<1 | 2>(defaultSemester())
  const [klas, setKlas]         = useState<{ id: string; name: string; tenant_id: string; school_year_id: string } | null>(null)
  const [canEdit, setCanEdit]   = useState(false)
  const [goals, setGoals]       = useState<Goal[]>([])
  const [otherCount, setOtherCount] = useState(0)     // goals in the other semester
  const [rows, setRows]         = useState<Row[]>([])
  const [marks, setMarks]       = useState<GoalMark[]>([])
  const [loading, setLoading]   = useState(true)
  const [loadErr, setLoadErr]   = useState<unknown>(null)
  const [msg, setMsg]           = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [busy, setBusy]         = useState(false)

  // goal editor
  const [newGoal, setNewGoal]   = useState('')
  const [pasting, setPasting]   = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [editId, setEditId]     = useState<string | null>(null)
  const [editText, setEditText] = useState('')

  // marking
  const [view, setView] = useState<'leerling' | 'raster'>('leerling')
  const [cur, setCur]   = useState<string | null>(null)                         // line id, "Per leerling"
  const [goalDrafts, setGoalDrafts] = useState<Record<string, string>>({})    // unsaved goal comments, "line:goal"
  const [openComment, setOpenComment] = useState<Set<string>>(new Set())
  const [sel, setSel] = useState<{ lineId: string; goalId: string } | null>(null)
  const [comments, setComments] = useState<Record<string, string>>({})   // unsaved general comments

  useUnsaved(Object.keys(comments).length + Object.keys(goalDrafts).length > 0, 'Er staat commentaar op deze pagina dat nog niet bewaard is. Toch weggaan?', true)

  const isStaff = profile ? ['admin', 'super_admin', 'teacher', 'leerlingenbegeleiding'].includes(profile.role) : false

  useEffect(() => {
    if (!profile) return
    load()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [profile, klasId, semester])

  async function load() {
    setLoading(true); setLoadErr(null)
    const supabase = getSupabase()
    try {
      const { data: k, error: kErr } = await supabase.from('classes')
        .select('id, name, tenant_id, school_year_id').eq('id', klasId).maybeSingle()
      if (kErr) throw kErr
      if (!k) { setKlas(null); setLoading(false); return }
      setKlas(k)

      let mayEdit = ['admin', 'super_admin'].includes(profile!.role)
      if (profile!.role === 'teacher') {
        const { data: ct, error: ctErr } = await supabase.from('class_teachers')
          .select('class_id').eq('class_id', klasId).eq('teacher_id', profile!.id).maybeSingle()
        if (ctErr) throw ctErr
        mayEdit = !!ct
      }
      setCanEdit(mayEdit)

      const [g, other] = await Promise.all([
        loadGoals([klasId], semester),
        loadGoals([klasId], semester === 1 ? 2 : 1),
      ])
      setGoals(g)
      setOtherCount(other.length)

      // Every pupil of the class gets a dagelijks werk rapport with this class
      // on it (migration 59), and empty lines of pupils who left, or of a
      // class without goals, are removed (60). Not fatal: the pupils that
      // exist still show.
      if (mayEdit) {
        const { error: enErr } = await supabase.rpc('rapport_doelen_ensure', { p_class: klasId, p_semester: semester })
        if (enErr) { console.error(enErr); setMsg({ kind: 'err', text: 'Niet alle leerlingen konden worden klaargezet. Laad de pagina opnieuw.' }) }
      }

      // The dagelijks werk rapports with this class on them, this semester.
      // Every rapport line of this class (all years and kinds), paged past 1000.
      const ln = await readAll<Line>([klasId], (ids, from, to) => supabase.from('rapport_lines')
        .select('id, rapport_card_id, comment, done_at').in('class_id', ids).order('id').range(from, to))
      const cardIds = Array.from(new Set(ln.map(l => l.rapport_card_id)))
      const cards: Card[] = []
      for (let i = 0; i < cardIds.length; i += 200) {
        const { data, error } = await supabase.from('rapport_cards').select('id, student_id, status')
          .in('id', cardIds.slice(i, i + 200)).eq('kind', 'doelen').eq('semester', semester)
          .eq('school_year_id', k.school_year_id)
        if (error) throw error
        cards.push(...((data ?? []) as Card[]))
      }
      const cardById = new Map(cards.map(c => [c.id, c]))
      const myLines = ln.filter(l => cardById.has(l.rapport_card_id))

      const studentIds = cards.map(c => c.student_id)
      const names: Record<string, string> = {}
      for (let i = 0; i < studentIds.length; i += 200) {
        const { data, error } = await supabase.from('profiles').select('id, first_name, last_name')
          .in('id', studentIds.slice(i, i + 200))
        if (error) throw error
        for (const p of data ?? []) names[p.id] = `${p.first_name} ${p.last_name}`
      }
      const sorted = myLines
        .map(l => ({ line: l, card: cardById.get(l.rapport_card_id)!, name: names[cardById.get(l.rapport_card_id)!.student_id] ?? '' }))
        .sort((a, b) => a.name.localeCompare(b.name, 'nl'))
      setRows(sorted)
      // Keep the pupil in view; otherwise the first one still to do.
      setCur(prev => sorted.some(r => r.line.id === prev) ? prev
        : (sorted.find(r => r.card.status === 'draft' && !r.line.done_at) ?? sorted[0])?.line.id ?? null)
      setGoalDrafts({})
      setMarks(await loadGoalMarks(myLines.map(l => l.id)))
      setComments({})
      setSel(null)
    } catch (e) {
      console.error(e); setLoadErr(e)
    }
    setLoading(false)
  }

  // ── goals ──────────────────────────────────────────────────────────────────
  async function addGoals(texts: string[]) {
    if (!klas || !texts.length) return
    setBusy(true); setMsg(null)
    const start = goals.length ? Math.max(...goals.map(g => g.position)) + 1 : 1
    const { error } = await getSupabase().from('rapport_goals').insert(texts.map((text, i) => ({
      tenant_id: klas.tenant_id, class_id: klas.id, semester, position: start + i, text,
    })))
    setBusy(false)
    if (error) { console.error(error); setMsg({ kind: 'err', text: `Lesdoel toevoegen mislukt: ${error.message}` }); return }
    setNewGoal(''); setPasteText(''); setPasting(false)
    setMsg({ kind: 'ok', text: texts.length === 1 ? 'Lesdoel toegevoegd.' : `${texts.length} lesdoelen toegevoegd.` })
    await load()
  }

  async function copyFromOtherSemester() {
    const other = await loadGoals([klasId], semester === 1 ? 2 : 1).catch(e => { console.error(e); return null })
    if (!other) { setMsg({ kind: 'err', text: 'Lesdoelen van het andere semester laden mislukt.' }); return }
    if (!await ask(`De ${other.length} lesdoelen van semester ${semester === 1 ? 2 : 1} overnemen in semester ${semester}? Je kan ze daarna nog aanpassen.`)) return
    await addGoals(other.map(g => g.text))
  }

  async function saveEdit(g: Goal) {
    const text = editText.trim()
    if (!text) return
    setBusy(true); setMsg(null)
    const { data, error } = await getSupabase().from('rapport_goals').update({ text }).eq('id', g.id).select('id')
    setBusy(false)
    if (error || !data?.length) { if (error) console.error(error); setMsg({ kind: 'err', text: 'Lesdoel opslaan mislukt.' }); return }
    setEditId(null)
    await load()
  }

  async function move(g: Goal, dir: -1 | 1) {
    const i = goals.findIndex(x => x.id === g.id)
    const other = goals[i + dir]
    if (!other) return
    setBusy(true); setMsg(null)
    // Positions may tie (two goals added at once elsewhere); renumber the list.
    const order = [...goals]
    order[i] = other; order[i + dir] = g
    const supabase = getSupabase()
    for (let n = 0; n < order.length; n++) {
      if (order[n].position === n + 1) continue
      const { error } = await supabase.from('rapport_goals').update({ position: n + 1 }).eq('id', order[n].id)
      if (error) { console.error(error); setMsg({ kind: 'err', text: 'Volgorde opslaan mislukt.' }); break }
    }
    setBusy(false)
    await load()
  }

  async function remove(g: Goal) {
    const used = marks.filter(m => m.goal_id === g.id && m.mark).length
    if (!await ask(`Lesdoel "${g.text}" verwijderen?` +
      (used ? `\n\nEr ${used === 1 ? 'staat al 1 beoordeling' : `staan al ${used} beoordelingen`} op. Die verdwijnen van de concepten. Gepubliceerde rapporten blijven zoals ze zijn.` : ''))) return
    setBusy(true); setMsg(null)
    const { data, error } = await getSupabase().from('rapport_goals').delete().eq('id', g.id).select('id')
    setBusy(false)
    if (error || !data?.length) { if (error) console.error(error); setMsg({ kind: 'err', text: 'Lesdoel verwijderen mislukt.' }); return }
    await load()
  }

  // ── marks ──────────────────────────────────────────────────────────────────
  const markOf = (lineId: string, goalId: string) =>
    marks.find(m => m.rapport_line_id === lineId && m.goal_id === goalId) ?? null

  // Drafts only, for everyone: a published rapport goes back to concept first.
  const rowEditable = (r: Row) => canEdit && r.card.status === 'draft'

  // Writes one mark (and/or its comment). A closed subject is reopened: the
  // database checks the rules again when it is closed again.
  async function saveMark(r: Row, goalId: string, patch: { mark?: MarkKey | null; comment?: string }) {
    const old = markOf(r.line.id, goalId)
    const next = { mark: old?.mark ?? null, comment: old?.comment ?? '', ...patch }
    // Show it at once; put it back if the save fails.
    const optimistic: GoalMark = {
      id: old?.id ?? `tmp-${r.line.id}-${goalId}`, rapport_line_id: r.line.id, goal_id: goalId,
      goal_text: old?.goal_text ?? '', goal_position: old?.goal_position ?? 0,
      mark: next.mark, comment: next.comment,
    }
    setMarks(prev => [...prev.filter(m => !(m.rapport_line_id === r.line.id && m.goal_id === goalId)), optimistic])
    const supabase = getSupabase()
    const { data, error } = await supabase.from('rapport_goal_marks')
      .upsert({ rapport_line_id: r.line.id, goal_id: goalId, mark: next.mark, comment: next.comment },
              { onConflict: 'rapport_line_id,goal_id' })
      .select('id, rapport_line_id, goal_id, goal_text, goal_position, mark, comment').maybeSingle()
    if (error || !data) {
      if (error) console.error(error)
      setMarks(prev => [...prev.filter(m => !(m.rapport_line_id === r.line.id && m.goal_id === goalId)), ...(old ? [old] : [])])
      setMsg({ kind: 'err', text: `Opslaan mislukt voor ${r.name}. Probeer het opnieuw.` })
      return false
    }
    setMarks(prev => [...prev.filter(m => !(m.rapport_line_id === r.line.id && m.goal_id === goalId)), data as GoalMark])
    if (r.line.done_at) await setDone(r, false, true)
    return true
  }

  function tapCell(r: Row, goalId: string) {
    if (!rowEditable(r)) { setSel({ lineId: r.line.id, goalId }); return }
    if (sel?.lineId !== r.line.id || sel?.goalId !== goalId) { setSel({ lineId: r.line.id, goalId }); return }
    const cur = markOf(r.line.id, goalId)?.mark ?? null
    saveMark(r, goalId, { mark: CYCLE[(CYCLE.indexOf(cur) + 1) % CYCLE.length] })
  }

  async function fillRest(g: Goal) {
    const todo = rows.filter(r => rowEditable(r) && r.card.status === 'draft' && !markOf(r.line.id, g.id)?.mark)
    if (!todo.length) return
    setBusy(true); setMsg(null)
    let failed = 0
    for (const r of todo) if (!(await saveMark(r, g.id, { mark: 'goed' }))) failed++
    setBusy(false)
    setMsg(failed
      ? { kind: 'err', text: `${failed} van ${todo.length} konden niet worden opgeslagen.` }
      : { kind: 'ok', text: `${todo.length} ${todo.length === 1 ? 'leerling' : 'leerlingen'} op Goed gezet voor lesdoel ${goals.indexOf(g) + 1}.` })
  }

  // Per leerling: the goals of this one pupil that have no mark yet get Goed.
  async function fillRestPupil(r: Row) {
    if (!rowEditable(r)) return
    const todo = goals.filter(g => !markOf(r.line.id, g.id)?.mark)
    if (!todo.length) return
    setBusy(true); setMsg(null)
    let failed = 0
    for (const g of todo) if (!(await saveMark(r, g.id, { mark: 'goed' }))) failed++
    setBusy(false)
    if (failed) setMsg({ kind: 'err', text: `${failed} van ${todo.length} lesdoelen konden niet worden opgeslagen.` })
  }

  async function saveGeneralComment(r: Row): Promise<boolean> {
    const text = comments[r.line.id]
    if (text === undefined || text === (r.line.comment ?? '')) return true
    const { data, error } = await getSupabase().from('rapport_lines')
      .update({ comment: text, updated_by: profile!.id, ...(r.line.done_at && !text.trim() ? { done_at: null } : {}) })
      .eq('id', r.line.id).select('id, rapport_card_id, comment, done_at').maybeSingle()
    if (error || !data) { if (error) console.error(error); setMsg({ kind: 'err', text: `Commentaar van ${r.name} opslaan mislukt.` }); return false }
    setRows(prev => prev.map(x => x.line.id === r.line.id ? { ...x, line: data as Line } : x))
    setComments(prev => { const n = { ...prev }; delete n[r.line.id]; return n })
    return true
  }

  async function setDone(r: Row, done: boolean, quiet = false): Promise<boolean> {
    if (!quiet) setMsg(null)
    const { data, error } = await getSupabase().from('rapport_lines')
      .update({ done_at: done ? new Date().toISOString() : null }).eq('id', r.line.id)
      .select('id, rapport_card_id, comment, done_at').maybeSingle()
    if (error || !data) {
      if (error) console.error(error)
      if (!quiet) setMsg({ kind: 'err', text: done ? `Afronden mislukt voor ${r.name}: controleer beoordelingen en commentaar.` : 'Heropenen mislukt.' })
      return false
    }
    setRows(prev => prev.map(x => x.line.id === r.line.id ? { ...x, line: data as Line } : x))
    return true
  }

  // "Per leerling": save what is still being typed, close, go to the next one.
  async function finish(r: Row, next: Row | null) {
    // When one of these fails, the message stays on screen and the subject stays open.
    for (const g of goals) if (!(await saveGoalComment(r, g.id))) return
    if (!(await saveGeneralComment(r))) return
    if (await setDone(r, true) && next) { setCur(next.line.id); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  }

  async function saveGoalComment(r: Row, goalId: string): Promise<boolean> {
    const key = `${r.line.id}:${goalId}`
    const text = goalDrafts[key]
    if (text === undefined) return true
    if (text !== (markOf(r.line.id, goalId)?.comment ?? '')) {
      if (!(await saveMark(r, goalId, { comment: text }))) return false
    }
    setGoalDrafts(prev => { const n = { ...prev }; delete n[key]; return n })
    return true
  }

  function rowStatus(r: Row): string {
    if (r.card.status === 'published') return 'gepubliceerd'
    if (r.line.done_at) return 'afgerond'
    const open = goals.filter(g => !markOf(r.line.id, g.id)?.mark).length
    return open ? `${open} open` : problemOf(r) ? 'nog commentaar' : 'klaar om af te ronden'
  }

  const selRow = sel ? rows.find(r => r.line.id === sel.lineId) ?? null : null
  const selGoal = sel ? goals.find(g => g.id === sel.goalId) ?? null : null
  const selMark = sel ? markOf(sel.lineId, sel.goalId) : null
  const [selComment, setSelComment] = useState('')
  useEffect(() => { setSelComment(selMark?.comment ?? '') }, [sel?.lineId, sel?.goalId, selMark?.comment])

  const problemOf = (r: Row) => goalLineProblem(goals, marks.filter(m => m.rapport_line_id === r.line.id),
    comments[r.line.id] ?? r.line.comment)
  const doneCount = useMemo(() => rows.filter(r => r.line.done_at).length, [rows])

  // One pupil at a time. A plain function, not a component: it reads this
  // page's state, and must not remount (and lose focus) on every keystroke.
  function renderPerPupil() {
    const idx = Math.max(0, rows.findIndex(r => r.line.id === cur))
    const r = rows[idx]
    if (!r) return null
    const editable = rowEditable(r)
    const problem = problemOf(r)
    const next = rows.slice(idx + 1).find(x => x.card.status === 'draft' && !x.line.done_at)
      ?? rows.slice(0, idx).find(x => x.card.status === 'draft' && !x.line.done_at) ?? null
    const general = comments[r.line.id] ?? r.line.comment ?? ''
    return (
      <div>
        <div className="flex items-center gap-2 mb-4">
          <button type="button" onClick={() => setCur(rows[idx - 1]?.line.id ?? cur)} disabled={idx === 0}
            className="btn-secondary p-2 disabled:opacity-30" aria-label="Vorige leerling"><ChevronLeft size={16} /></button>
          <label htmlFor="pupil" className="sr-only">Leerling</label>
          <select id="pupil" value={r.line.id} onChange={e => setCur(e.target.value)} className="input text-sm flex-1 min-w-0">
            {rows.map(x => <option key={x.line.id} value={x.line.id}>{x.name} · {rowStatus(x)}</option>)}
          </select>
          <button type="button" onClick={() => setCur(rows[idx + 1]?.line.id ?? cur)} disabled={idx === rows.length - 1}
            className="btn-secondary p-2 disabled:opacity-30" aria-label="Volgende leerling"><ChevronRight size={16} /></button>
        </div>

        {!editable && (
          <p className="text-xs text-gray-500 mb-3">
            {r.card.status === 'published' ? 'Dit rapport is gepubliceerd en kan niet meer worden aangepast.' : 'Alleen het bestuur en de leerkracht van deze klas kunnen beoordelen.'}
          </p>
        )}

        {editable && (() => {
          const open = goals.filter(g => !markOf(r.line.id, g.id)?.mark).length
          return open > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <span className="text-xs text-gray-500">{goals.length - open} van {goals.length} lesdoelen beoordeeld</span>
              <button type="button" onClick={() => fillRestPupil(r)} disabled={busy}
                title="Alle lesdoelen zonder beoordeling krijgen Goed"
                className="btn-secondary text-xs py-1.5">
                Rest: Goed ({open})
              </button>
            </div>
          )
        })()}

        <ol className="space-y-3">
          {goals.map((g, i) => {
            const m = markOf(r.line.id, g.id)
            const key = `${r.line.id}:${g.id}`
            const needs = goalNeedsComment(m?.mark)
            const text = goalDrafts[key] ?? m?.comment ?? ''
            const showComment = needs || !!(m?.comment) || openComment.has(key)
            return (
              <li key={g.id} className={`rounded-xl border p-3 ${needs && !text.trim() ? 'border-red-300' : 'border-border'}`}>
                <div className="text-sm text-gray-900 mb-2"><span className="text-gray-400 mr-1.5">{i + 1}.</span>{g.text}</div>
                <div role="radiogroup" aria-label={`Beoordeling lesdoel ${i + 1}`} className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {MARKS.map(mk => {
                    const on = m?.mark === mk.key
                    return (
                      <button key={mk.key} type="button" role="radio" aria-checked={on} disabled={!editable}
                        onClick={() => saveMark(r, g.id, { mark: on ? null : mk.key })}
                        className={`text-sm py-2.5 px-2 rounded-lg border disabled:cursor-not-allowed ${on ? `${CELL[mk.key]} font-semibold` : 'bg-white border-border text-gray-700 hover:bg-gray-50 disabled:text-gray-400'}`}>
                        {mk.nl}
                      </button>
                    )
                  })}
                </div>
                {showComment ? (
                  <div className="mt-2">
                    <label htmlFor={`gc-${key}`} className="text-xs font-medium text-gray-600">
                      Commentaar{' '}
                      <span className={needs ? 'text-red-600 font-normal' : 'text-gray-400 font-normal'}>({needs ? 'verplicht bij Onvoldoende' : 'optioneel'})</span>
                    </label>
                    <textarea id={`gc-${key}`} rows={2} value={text} disabled={!editable}
                      onChange={e => setGoalDrafts(prev => ({ ...prev, [key]: e.target.value }))}
                      onBlur={() => saveGoalComment(r, g.id)}
                      placeholder="Wat moet de leerling nog oefenen?"
                      className="input text-sm w-full resize-y mt-1 disabled:bg-gray-50" />
                  </div>
                ) : editable && (
                  <button type="button" onClick={() => setOpenComment(prev => new Set(prev).add(key))}
                    className="mt-2 text-xs font-medium text-primary-700 hover:underline">+ Commentaar</button>
                )}
              </li>
            )
          })}
        </ol>

        <div className="mt-4">
          <label htmlFor={`general-${r.line.id}`} className="text-sm font-medium text-gray-700">
            Algemeen commentaar <span className="text-red-600 font-normal">(verplicht)</span>
          </label>
          <textarea id={`general-${r.line.id}`} rows={3} value={general} disabled={!editable}
            onChange={e => setComments(prev => ({ ...prev, [r.line.id]: e.target.value }))}
            onBlur={() => saveGeneralComment(r)}
            placeholder={editable ? `Hoe gaat het met ${r.name.split(' ')[0]} in deze les?` : ''}
            className="input text-sm w-full resize-y mt-1 disabled:bg-gray-50 disabled:text-gray-500" />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {r.card.status === 'published' ? (
            <span className="text-sm text-gray-500">Gepubliceerd</span>
          ) : r.line.done_at ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-sm text-green-700 font-medium"><CircleCheck size={15} /> Afgerond</span>
              {editable && <button type="button" onClick={() => setDone(r, false)} className="btn-secondary text-sm">Heropenen</button>}
              {next && <button type="button" onClick={() => setCur(next.line.id)} className="btn-secondary text-sm flex items-center gap-1">Volgende: {next.name} <ChevronRight size={14} /></button>}
            </>
          ) : editable ? (
            <>
              <button type="button" onClick={() => finish(r, next)} disabled={!!problem}
                className="btn-primary text-sm flex items-center gap-1.5">
                <CircleCheck size={14} /> {next ? 'Afronden en volgende' : 'Afronden'}
              </button>
              {problem && <span className="text-xs text-gray-500">Nog: {problem}</span>}
            </>
          ) : null}
        </div>
      </div>
    )
  }

  if (profileLoading || loading) return <PageLoader />
  if (loadErr) return (
    <div className="animate-slide-up max-w-lg">
      <Link href={`/klassen/${klasId}`} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4"><ArrowLeft size={15} /> Terug naar de klas</Link>
      <LoadError error={loadErr} onRetry={load} retrying={loading} />
    </div>
  )
  if (!klas || !isStaff) return (
    <div className="animate-slide-up max-w-lg">
      <Link href="/klassen" className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4"><ArrowLeft size={15} /> Terug naar klassen</Link>
      <div className="card p-8 text-center text-gray-400 text-sm">Deze pagina is niet beschikbaar.</div>
    </div>
  )

  return (
    <div className="animate-slide-up">
      <div className="mb-6">
        <Link href={`/klassen/${klasId}`} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4"><ArrowLeft size={15} /> Terug naar de klas</Link>
        <h1 className="page-title">Lesdoelen · {klas.name}</h1>
        <p className="page-subtitle">Voor het rapport dagelijks werk. Dezelfde lesdoelen gelden voor alle leerlingen van deze klas.</p>
      </div>

      <div className="flex items-center gap-2 mb-4">
        {([1, 2] as const).map(s => (
          <button key={s} onClick={() => setSemester(s)} className={semester === s ? 'btn-primary text-sm' : 'btn-secondary text-sm'}>
            Semester {s}
          </button>
        ))}
      </div>

      {msg && (
        <div role="status" className={`mb-4 text-sm rounded-lg px-3 py-2 border ${msg.kind === 'ok' ? 'text-primary-700 bg-primary-50 border-primary-100' : 'text-red-600 bg-red-50 border-red-200'}`}>
          {msg.text}
        </div>
      )}

      {/* ── the goals ── */}
      <div className="card p-4 sm:p-6 mb-6">
        <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
          <h2 className="font-semibold text-gray-900">Lesdoelen semester {semester}</h2>
          {busy && <Loader2 size={15} className="animate-spin text-gray-400" />}
        </div>

        {goals.length === 0 ? (
          <p className="text-sm text-gray-500 mb-4">
            Nog geen lesdoelen. Zonder lesdoelen staat deze klas niet op het rapport dagelijks werk.
          </p>
        ) : (
          <ol className="space-y-2 mb-4">
            {goals.map((g, i) => (
              <li key={g.id} className="flex items-center gap-2 rounded-xl border border-border px-3 py-2">
                <span className="text-xs text-gray-400 w-5 flex-shrink-0">{i + 1}</span>
                {editId === g.id ? (
                  <>
                    <label htmlFor={`edit-${g.id}`} className="sr-only">Lesdoel {i + 1}</label>
                    <input id={`edit-${g.id}`} value={editText} maxLength={300} onChange={e => setEditText(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') saveEdit(g); if (e.key === 'Escape') setEditId(null) }}
                      className="input text-sm py-1.5 flex-1 min-w-0" autoFocus />
                    <button type="button" onClick={() => saveEdit(g)} disabled={busy} className="btn-primary text-xs p-2" aria-label="Opslaan"><Check size={14} /></button>
                    <button type="button" onClick={() => setEditId(null)} className="btn-secondary text-xs p-2" aria-label="Annuleren"><X size={14} /></button>
                  </>
                ) : (
                  <>
                    <span className="text-sm text-gray-800 flex-1 min-w-0 break-words">{g.text}</span>
                    {canEdit && (
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button type="button" onClick={() => move(g, -1)} disabled={busy || i === 0} className="p-2 rounded-lg text-gray-500 hover:bg-gray-100 disabled:opacity-30" aria-label="Omhoog"><ChevronUp size={15} /></button>
                        <button type="button" onClick={() => move(g, 1)} disabled={busy || i === goals.length - 1} className="p-2 rounded-lg text-gray-500 hover:bg-gray-100 disabled:opacity-30" aria-label="Omlaag"><ChevronDown size={15} /></button>
                        <button type="button" onClick={() => { setEditId(g.id); setEditText(g.text) }} disabled={busy} className="p-2 rounded-lg text-gray-500 hover:bg-gray-100" aria-label="Bewerken"><Pencil size={14} /></button>
                        <button type="button" onClick={() => remove(g)} disabled={busy} className="p-2 rounded-lg text-red-500 hover:bg-red-50" aria-label="Verwijderen"><Trash2 size={14} /></button>
                      </div>
                    )}
                  </>
                )}
              </li>
            ))}
          </ol>
        )}

        {canEdit ? (
          <div className="space-y-3">
            <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (newGoal.trim()) addGoals([newGoal.trim()]) }}>
              <label htmlFor="new-goal" className="sr-only">Nieuw lesdoel</label>
              <input id="new-goal" value={newGoal} maxLength={300} onChange={e => setNewGoal(e.target.value)}
                placeholder="Nieuw lesdoel, bv. Leest woorden met soekoen en shadda" className="input text-sm flex-1 min-w-0" />
              <button type="submit" disabled={busy || !newGoal.trim()} className="btn-primary text-sm flex items-center gap-1.5 flex-shrink-0"><Plus size={14} /> Toevoegen</button>
            </form>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setPasting(p => !p)} className="btn-secondary text-sm flex items-center gap-1.5">
                <ClipboardPaste size={14} /> Lijst plakken
              </button>
              {goals.length === 0 && otherCount > 0 && (
                <button type="button" onClick={copyFromOtherSemester} disabled={busy} className="btn-secondary text-sm flex items-center gap-1.5">
                  <Copy size={14} /> Overnemen van semester {semester === 1 ? 2 : 1} ({otherCount})
                </button>
              )}
            </div>
            {pasting && (
              <div className="space-y-2">
                <label htmlFor="paste" className="text-sm text-gray-700">Plak de lesdoelen, één per regel. Nummers en streepjes vooraan worden weggelaten.</label>
                <textarea id="paste" rows={7} value={pasteText} onChange={e => setPasteText(e.target.value)} className="input text-sm w-full resize-y" />
                <button type="button" disabled={busy || !parseGoalList(pasteText).length}
                  onClick={() => addGoals(parseGoalList(pasteText))} className="btn-primary text-sm">
                  {parseGoalList(pasteText).length || ''} {parseGoalList(pasteText).length === 1 ? 'lesdoel' : 'lesdoelen'} toevoegen
                </button>
              </div>
            )}
            {rows.some(r => r.card.status === 'published') && (
              <p className="text-xs text-gray-500">Er zijn al gepubliceerde rapporten. Wat je nu aanpast, verandert alleen de concepten; gepubliceerde rapporten blijven zoals ze zijn.</p>
            )}
          </div>
        ) : (
          <p className="text-xs text-gray-500">Alleen het bestuur en de leerkracht van deze klas kunnen lesdoelen aanpassen.</p>
        )}
      </div>

      {/* ── marking ── */}
      <div className="card p-4 sm:p-6">
        <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
          <h2 className="font-semibold text-gray-900">Beoordelen per lesdoel</h2>
          {rows.length > 0 && <span className="text-xs text-gray-500">{doneCount}/{rows.length} afgerond</span>}
        </div>
        {goals.length > 0 && rows.length > 0 && (
          <div role="radiogroup" aria-label="Weergave" className="inline-flex rounded-lg border border-border overflow-hidden mt-2 mb-4">
            {([['leerling', 'Per leerling'], ['raster', 'Overzicht']] as const).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={view === k} onClick={() => setView(k)}
                className={`text-sm px-3 py-1.5 ${view === k ? 'bg-primary-600 text-white font-medium' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
                {label}
              </button>
            ))}
          </div>
        )}
        {goals.length === 0 ? (
          <p className="text-sm text-gray-500">Voeg eerst lesdoelen toe.</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-gray-500">
            {canEdit ? 'Er zitten nog geen leerlingen in deze klas.' : `Er zijn nog geen rapporten dagelijks werk voor semester ${semester}.`}
          </p>
        ) : view === 'leerling' ? (
          renderPerPupil()
        ) : (
          <>
            <p className="text-sm text-gray-500 mb-3">
              Tik op een vakje om het te kiezen, tik nog eens om de beoordeling te wisselen (U → G → V → O → leeg).
              Met <strong>Rest: Goed</strong> vul je de lege vakjes van één lesdoel in. Bij Onvoldoende is commentaar verplicht.
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mb-3 text-xs text-gray-600">
              {MARKS.map(m => (
                <span key={m.key} className="inline-flex items-center gap-1.5">
                  <span className={`inline-flex items-center justify-center w-5 h-5 rounded border text-[10px] font-bold ${CELL[m.key]}`}>{SHORT[m.key]}</span>{m.nl}
                </span>
              ))}
            </div>

            <ScrollX className="-mx-1 px-1" hint="Veeg opzij voor alle lesdoelen">
              <table className="border-separate border-spacing-1 text-sm">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 bg-white text-left text-xs font-medium text-gray-500 px-1 min-w-[120px]">Leerling</th>
                    {goals.map((g, i) => (
                      <th key={g.id} className="align-bottom text-center min-w-[56px]">
                        <div className="text-xs font-semibold text-gray-800" title={g.text}>{i + 1}</div>
                        {canEdit && (
                          <button type="button" onClick={() => fillRest(g)} disabled={busy}
                            className="mt-1 text-[11px] leading-tight font-medium text-primary-700 border border-border rounded-md px-1.5 py-1 hover:bg-primary-50 whitespace-nowrap">
                            Rest: Goed
                          </button>
                        )}
                      </th>
                    ))}
                    <th className="text-left text-xs font-medium text-gray-500 px-1 min-w-[140px]">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(r => {
                    const problem = problemOf(r)
                    return (
                      <tr key={r.line.id}>
                        <td className="sticky left-0 z-10 bg-white px-1 font-medium text-gray-800 whitespace-nowrap">{r.name}</td>
                        {goals.map(g => {
                          const m = markOf(r.line.id, g.id)
                          const k = (m?.mark ?? 'none') as MarkKey | 'none'
                          const needs = goalNeedsComment(m?.mark) && !(m?.comment ?? '').trim()
                          const isSel = sel?.lineId === r.line.id && sel?.goalId === g.id
                          return (
                            <td key={g.id} className="p-0">
                              <button type="button" onClick={() => tapCell(r, g.id)}
                                aria-label={`${r.name}, lesdoel ${goals.indexOf(g) + 1}: ${markLabel(m?.mark)?.nl ?? 'nog niet beoordeeld'}`}
                                aria-pressed={isSel}
                                className={`relative w-full h-11 min-w-[52px] rounded-lg border text-sm font-bold ${CELL[k]} ${isSel ? 'ring-2 ring-primary-600 ring-offset-1' : ''}`}>
                                {m?.mark ? SHORT[m.mark] : '–'}
                                {needs && <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-red-600" aria-hidden="true" />}
                              </button>
                            </td>
                          )
                        })}
                        <td className="px-1 text-xs whitespace-nowrap">
                          {r.card.status === 'published'
                            ? <span className="text-gray-500">Gepubliceerd</span>
                            : r.line.done_at
                            ? <span className="inline-flex items-center gap-1 text-green-700 font-medium"><CircleCheck size={13} /> Afgerond</span>
                            : <span className={problem ? 'text-gray-500' : 'text-green-700'}>{problem ?? 'Klaar om af te ronden'}</span>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </ScrollX>

            {/* selected box */}
            {selRow && selGoal && (
              <div className="mt-4 rounded-xl border border-border p-4 bg-gray-50/60">
                <div className="text-xs text-gray-500">{selRow.name} · lesdoel {goals.indexOf(selGoal) + 1}</div>
                <div className="text-sm font-medium text-gray-900 mb-3">{selGoal.text}</div>
                <div role="radiogroup" aria-label="Beoordeling" className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 mb-3">
                  {MARKS.map(m => {
                    const on = selMark?.mark === m.key
                    return (
                      <button key={m.key} type="button" role="radio" aria-checked={on} disabled={!rowEditable(selRow)}
                        onClick={() => saveMark(selRow, selGoal.id, { mark: on ? null : m.key })}
                        className={`text-sm py-2 px-2 rounded-lg border disabled:cursor-not-allowed ${on ? 'bg-primary-600 border-primary-600 text-white font-medium' : 'bg-white border-border text-gray-700 hover:bg-gray-50 disabled:text-gray-400'}`}>
                        {m.nl}
                      </button>
                    )
                  })}
                </div>
                <label htmlFor="goal-comment" className="text-sm font-medium text-gray-700">
                  Extra commentaar{' '}
                  <span className={goalNeedsComment(selMark?.mark) ? 'text-red-600 font-normal' : 'text-gray-400 font-normal'}>
                    ({goalNeedsComment(selMark?.mark) ? 'verplicht bij Onvoldoende' : 'optioneel'})
                  </span>
                </label>
                <textarea id="goal-comment" rows={2} value={selComment} disabled={!rowEditable(selRow)}
                  onChange={e => setSelComment(e.target.value)}
                  onBlur={() => { if (selComment !== (selMark?.comment ?? '')) saveMark(selRow, selGoal.id, { comment: selComment }) }}
                  placeholder="Wat moet de leerling nog oefenen?"
                  className="input text-sm w-full resize-y mt-1 disabled:bg-gray-50" />
              </div>
            )}

            {/* general comment + afronden, per pupil */}
            <h3 className="font-semibold text-sm text-gray-900 mt-6 mb-2">Algemeen commentaar (verplicht) en afronden</h3>
            <div className="divide-y divide-border border border-border rounded-xl">
              {rows.map(r => {
                const problem = problemOf(r)
                const editable = rowEditable(r)
                return (
                  <div key={r.line.id} className="p-3 grid grid-cols-1 md:grid-cols-[160px_1fr_auto] gap-2 items-start">
                    <div className="text-sm font-medium text-gray-800 pt-1.5">{r.name}</div>
                    <div>
                      <label htmlFor={`gc-${r.line.id}`} className="sr-only">Algemeen commentaar {r.name}</label>
                      <textarea id={`gc-${r.line.id}`} rows={2} disabled={!editable}
                        value={comments[r.line.id] ?? r.line.comment ?? ''}
                        onChange={e => setComments(prev => ({ ...prev, [r.line.id]: e.target.value }))}
                        onBlur={() => saveGeneralComment(r)}
                        placeholder={editable ? 'Algemeen commentaar…' : ''}
                        className="input text-sm w-full resize-y disabled:bg-gray-50 disabled:text-gray-500" />
                    </div>
                    <div className="md:pt-1">
                      {r.card.status === 'published' ? (
                        <span className="text-xs text-gray-500">Gepubliceerd</span>
                      ) : editable ? (r.line.done_at
                        ? <button type="button" onClick={() => setDone(r, false)} className="btn-secondary text-xs">Heropenen</button>
                        : <button type="button" onClick={() => setDone(r, true)} disabled={!!problem || comments[r.line.id] !== undefined}
                            title={problem ?? undefined} className="btn-primary text-xs flex items-center gap-1.5">
                            <CircleCheck size={12} /> Afronden
                          </button>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
            {rows.some(r => r.card.status === 'draft') && (
              <p className="text-xs text-gray-500 mt-2">Afronden kan pas als elk lesdoel een beoordeling heeft, elke Onvoldoende commentaar heeft en het algemeen commentaar ingevuld is.</p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
