'use client'

import { ask } from '@/lib/ask'
import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { getSupabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import RapportDocument from '@/components/features/rapport/RapportDocument'
import { ScrollX } from '@/components/ui/ScrollX'
import { ArrowLeft, Printer, Loader2, CheckCircle2, Undo2, Save, Lock, RefreshCw, CircleCheck } from 'lucide-react'
import { recalculateCard, findMissingParts, outdatedScores, type MissingParts } from '@/lib/rapport'
import { outdatedYearCards } from '@/lib/rapport-year'
import { parseScore, showScore } from '@/lib/parse-score'
import { useUnsaved } from '@/lib/hooks/useUnsaved'
import { MARKS, markLabel, needsComment, hasComment, lineProblem, isNotReadyError, type RapportMode } from '@/lib/rapport-marks'
import { loadGoals, loadGoalMarks, goalLineProblem, goalsForLine, type Goal, type GoalMark, type RapportKind } from '@/lib/rapport-goals'
import { confirmSeen, seenFor, cardTitle, type SeenRow } from '@/lib/rapport-seen'
import { format } from 'date-fns'
import { nl } from 'date-fns/locale'

type Line = {
  id: string; class_id: string; subject_snapshot: string | null
  result: number | null; comment: string | null
  mark: string | null; done_at: string | null
  s1_result: number | null; s2_result: number | null; s1_mark: string | null; s2_mark: string | null   // eindrapport only
}
type Card = {
  id: string; tenant_id: string; student_id: string; school_year_id: string
  semester: 1 | 2; status: 'draft' | 'published'; level_snapshot: string | null
  mode: RapportMode
  kind: RapportKind
  published_at: string | null
}

export default function RapportCardPage() {
  const { cardId } = useParams()
  const { profile, loading: profileLoading } = useProfile()

  const [card, setCard]       = useState<Card | null>(null)
  const [lines, setLines]     = useState<Line[]>([])
  // The lines as they were loaded or last saved: what differs is what this person changed.
  const [base, setBase]       = useState<Line[]>([])
  const [student, setStudent] = useState<{ first_name: string; last_name: string } | null>(null)
  const [tenant, setTenant]   = useState<any>(null)
  const [yearName, setYearName] = useState('')
  const [editable, setEditable] = useState<Set<string>>(new Set())  // class_ids the caller may edit
  const [loading, setLoading] = useState(true)
  const [saving, setSaving]   = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [saveMsg, setSaveMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [loadErr, setLoadErr] = useState<unknown>(null)
  // Per class: puntenverdeling parts with no data yet (staff only, drafts only).
  const [missing, setMissing] = useState<Map<string, MissingParts>>(new Map())
  const [missingErr, setMissingErr] = useState(false)
  // Dagelijks werk (migration 58): the classes' goals and the marks per line.
  const [goals, setGoals] = useState<Goal[]>([])
  const [goalMarks, setGoalMarks] = useState<GoalMark[]>([])
  // The pupil's own "Ik heb mijn rapport bekeken" (migration 61).
  const [seen, setSeen] = useState<SeenRow | null>(null)
  const [seenBusy, setSeenBusy] = useState(false)
  const [seenErr, setSeenErr] = useState('')

  const isAdmin = profile ? ['admin', 'super_admin'].includes(profile.role) : false
  const isOwner = profile && card ? card.student_id === profile.id : false

  useEffect(() => {
    if (!profile || !cardId) return
    loadData()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [profile, cardId])

  async function loadData() {
    setLoading(true)
    setLoadErr(null)
    const supabase = getSupabase()

    const { data: c, error: cErr } = await supabase.from('rapport_cards')
      .select('id, tenant_id, student_id, school_year_id, semester, status, level_snapshot, mode, kind, published_at')
      .eq('id', cardId).maybeSingle()
    if (cErr) { console.error(cErr); setLoadErr(cErr); setLoading(false); return }
    if (!c) { setNotFound(true); setLoading(false); return }
    setCard(c as Card)

    setSeen(null)
    if (c.student_id === profile!.id && c.status === 'published') {
      const { data: sr, error: srErr } = await supabase.from('rapport_card_seen')
        .select('rapport_card_id, student_id, card_published_at, seen_at').eq('rapport_card_id', c.id)
      if (srErr) console.error(srErr)   // the rapport still shows; the button just offers to confirm
      setSeen(seenFor(c as Card, sr ?? []))
    }

    const [{ data: ln, error: lnErr }, { data: st, error: stErr }, { data: tn, error: tnErr }, { data: yr, error: yrErr }] = await Promise.all([
      supabase.from('rapport_lines').select('id, class_id, subject_snapshot, result, comment, mark, done_at, s1_result, s2_result, s1_mark, s2_mark')
        .eq('rapport_card_id', c.id).order('subject_snapshot'),
      supabase.from('profiles').select('first_name, last_name').eq('id', c.student_id).maybeSingle(),
      supabase.from('tenants').select('name, address, city, email, logo_url, logo_bg').eq('id', c.tenant_id).maybeSingle(),
      supabase.from('school_years').select('name').eq('id', c.school_year_id).maybeSingle(),
    ])
    // A failed lines read showed (and printed) a report card with no subjects.
    const firstErr = lnErr || stErr || tnErr || yrErr
    if (firstErr) { console.error(firstErr); setLoadErr(firstErr); setLoading(false); return }
    setLines((ln ?? []) as Line[]); setBase((ln ?? []) as Line[])
    setStudent(st ?? null)
    setTenant(tn ?? null)
    setYearName(yr?.name ?? '')

    if (c.kind === 'doelen') {
      try {
        // A pupil can't read the goal list; a published card prints the marks' own copy.
        const [g, m] = await Promise.all([
          loadGoals((ln ?? []).map((l: any) => l.class_id), c.semester),
          loadGoalMarks((ln ?? []).map((l: any) => l.id)),
        ])
        setGoals(g); setGoalMarks(m)
      } catch (e) { console.error(e); setLoadErr(e); setLoading(false); return }
    }

    // Which subjects may this caller edit?
    let mine = new Set<string>()
    if (['admin', 'super_admin'].includes(profile!.role)) {
      mine = new Set((ln ?? []).map((l: any) => l.class_id))
    } else if (profile!.role === 'teacher') {
      const classIds = (ln ?? []).map((l: any) => l.class_id)
      const { data: ct, error: ctErr } = classIds.length
        ? await supabase.from('class_teachers').select('class_id').eq('teacher_id', profile!.id).in('class_id', classIds)
        : { data: [] as any[], error: null }
      if (ctErr) { console.error(ctErr); setLoadErr(ctErr); setLoading(false); return }
      mine = new Set((ct ?? []).map((r: any) => r.class_id))
    }
    setEditable(mine)

    // Which scores are worked out without one of their parts (e.g. no exam yet)?
    // Only for the subjects this person may edit: a teacher can't read the scores
    // of a colleague's class, so those would look "missing". Never blocks the page.
    setMissing(new Map()); setMissingErr(false)
    if (c.status === 'draft' && mine.size && c.kind === 'cijfer') {
      try {
        const found = await findMissingParts([{ id: c.id, student_id: c.student_id, school_year_id: c.school_year_id, semester: c.semester }], mine)
        setMissing(found.get(c.id) ?? new Map())
      } catch (e) { console.error(e); setMissingErr(true) }
    }
    setLoading(false)
  }

  function updateLine(id: string, patch: Partial<Line>) {
    setLines(prev => prev.map(l => l.id === id ? { ...l, ...patch } : l))
  }

  const canEditLine = (l: Line) =>
    (isAdmin || editable.has(l.class_id)) && card?.status === 'draft'

  const markMode = card?.mode === 'mark'
  const doelen = card?.kind === 'doelen'
  const eind = card?.kind === 'eind'
  const goalsOf = (l: Line) => goals.filter(g => g.class_id === l.class_id)
  const marksOf = (l: Line) => goalMarks.filter(m => m.rapport_line_id === l.id)
  const doelenProblem = (l: Line) => goalLineProblem(goalsOf(l), marksOf(l), l.comment)

  // Changing a closed subject reopens it: it has to be closed again, so the
  // comment rule is checked again (the database refuses the old state anyway).
  function editMarkLine(id: string, patch: Partial<Line>) {
    updateLine(id, { ...patch, done_at: null })
  }

  const EDITS = ['result', 'mark', 'comment'] as const
  const norm = (l: Partial<Line> | undefined, f: typeof EDITS[number]) =>
    f === 'comment' ? (l?.comment ?? '') : f === 'mark' ? (l?.mark ?? null) : l?.result === null || l?.result === undefined ? null : Number(l.result)
  const edited = (l: Line) => { const b = base.find(x => x.id === l.id); return EDITS.filter(f => !Object.is(norm(l, f), norm(b, f))) }

  useUnsaved(lines.some(l => canEditLine(l) && edited(l).length > 0), 'Er staan wijzigingen op dit rapport die nog niet opgeslagen zijn. Toch weggaan?')

  type Stored = Pick<Line, 'id' | 'result' | 'mark' | 'comment' | 'done_at'> & { updated_at: string }
  /** The lines as they are in the database now, or why saving is not possible. */
  async function readStored(): Promise<{ stored: Map<string, Stored> } | { why: string }> {
    const supabase = getSupabase()
    const [c, ln] = await Promise.all([
      supabase.from('rapport_cards').select('status').eq('id', card!.id).maybeSingle(),
      supabase.from('rapport_lines').select('id, result, mark, comment, done_at, updated_at').eq('rapport_card_id', card!.id),
    ])
    if (c.error || ln.error) { console.error(c.error ?? ln.error); return { why: 'Niet bewaard. Kijk of je internet hebt en probeer het opnieuw.' } }
    if (c.data?.status !== card!.status) return { why: c.data?.status === 'published'
      ? 'Niet bewaard: dit rapport is intussen gepubliceerd. Kopieer wat je typte en herlaad de pagina.'
      : 'Niet bewaard: dit rapport is intussen veranderd. Kopieer wat je typte en herlaad de pagina.' }
    return { stored: new Map((ln.data ?? []).map(l => [l.id, l as Stored])) }
  }

  /** Save only the fields this person changed. 'clash' = someone else changed the same field meanwhile. */
  async function storeLine(l: Line, s: Stored | undefined, extra: Partial<Line> = {}): Promise<'ok' | 'clash' | 'failed'> {
    const b = base.find(x => x.id === l.id), fields = edited(l)
    if (!s || !b) return 'clash'
    if (fields.some(f => !Object.is(norm(s, f), norm(b, f)) && !Object.is(norm(s, f), norm(l, f)))) return 'clash'
    const patch: Record<string, unknown> = { updated_by: profile!.id, ...Object.fromEntries(fields.map(f => [f, f === 'comment' ? l.comment ?? '' : l[f]])), ...extra }
    // A closed subject that was edited is open again until it is closed once more.
    if (markMode && fields.length && !('done_at' in extra)) patch.done_at = null
    const { data, error } = await getSupabase().from('rapport_lines').update(patch).eq('id', l.id).eq('updated_at', s.updated_at)
      .select('id, result, mark, comment, done_at').maybeSingle()
    if (error) { console.error(error); return 'failed' }
    if (!data) return 'clash'   // changed a moment ago, or not allowed (any more)
    setBase(prev => prev.map(x => (x.id === l.id ? { ...x, ...data } : x)))
    // Someone can type on while this is being saved: that stays on the screen, unsaved.
    setLines(prev => prev.map(x => {
      if (x.id !== l.id) return x
      const newer = Object.fromEntries(EDITS.filter(f => !Object.is(norm(x, f), norm(l, f))).map(f => [f, x[f]]))
      return { ...x, ...data, ...newer, ...(markMode && Object.keys(newer).length ? { done_at: null } : {}) }
    }))
    return 'ok'
  }

  // "Afronden": save this subject and close it. The database checks the comment
  // rule too (migration 53) and records who closed it.
  async function setDone(l: Line, done: boolean) {
    setSaveMsg(null)
    if (done) {
      const why = lineProblem(l)
      if (why) { setSaveMsg({ kind: 'err', text: `${l.subject_snapshot}: ${why}.` }); return }
    }
    setSaving(true)
    const now = await readStored()
    const how = 'why' in now ? null : await storeLine(l, now.stored.get(l.id), { done_at: done ? new Date().toISOString() : null })
    setSaving(false)
    if (how !== 'ok') {
      setSaveMsg({ kind: 'err', text: 'why' in now ? now.why
        : how === 'clash' ? `${l.subject_snapshot}: iemand anders heeft dit vak intussen aangepast. Kopieer wat je typte en herlaad de pagina.`
        : done ? `${l.subject_snapshot} afronden mislukt. Probeer het opnieuw.` : 'Heropenen mislukt.' })
      return
    }
    setSaveMsg({ kind: 'ok', text: done ? `${l.subject_snapshot} is afgerond.` : `${l.subject_snapshot} is weer open.` })
  }

  // Every .update() here used to have its result discarded, and there was no
  // success message either — the spinner simply stopped. A teacher filling in a
  // whole report card had no way to tell whether any of it had been written.
  async function saveChanges() {
    if (!card) return
    setSaveMsg(null)
    const todo = lines.filter(l => canEditLine(l) && edited(l).length)
    if (!todo.length) { setSaveMsg({ kind: 'ok', text: 'Alles is al opgeslagen.' }); return }
    const wrong = todo.filter(l => l.result !== null && !(Number(l.result) >= 0 && Number(l.result) <= 100))
    if (wrong.length) { setSaveMsg({ kind: 'err', text: `Niet bewaard: geef een score van 0 tot 100 bij ${wrong.map(l => l.subject_snapshot).join(', ')}.` }); return }
    setSaving(true)
    const now = await readStored()
    if ('why' in now) { setSaving(false); setSaveMsg({ kind: 'err', text: now.why }); return }
    const clash: string[] = [], failed: string[] = []
    for (const l of todo) {
      const how = await storeLine(l, now.stored.get(l.id))
      if (how !== 'ok') (how === 'clash' ? clash : failed).push(l.subject_snapshot ?? 'een vak')
    }
    setSaving(false)
    const saved = todo.length - clash.length - failed.length
    setSaveMsg(clash.length || failed.length
      ? { kind: 'err', text: [
          failed.length ? `Niet bewaard: ${failed.join(', ')}. Probeer het opnieuw.` : '',
          clash.length ? `Niet bewaard: ${clash.join(', ')}, want iemand anders heeft dat intussen aangepast. Kopieer wat je typte en herlaad de pagina.` : '',
          saved ? `De rest is opgeslagen.` : '' ].filter(Boolean).join(' ') }
      : { kind: 'ok', text: `Opgeslagen (${saved} ${saved === 1 ? 'vak' : 'vakken'}).` })
  }

  // The card's scores are a snapshot from the day it was made.
  async function recalc() {
    if (!card) return
    if (!await ask(eind
      ? 'De resultaten van semester 1 en 2 opnieuw overnemen? Commentaar en gekozen beoordelingen blijven staan; een eindresultaat dat met de hand is aangepast, wordt overschreven. Niet-opgeslagen wijzigingen gaan verloren.'
      : markMode
      ? 'Puntenlijst-percentages opnieuw berekenen? Beoordelingen en commentaar blijven staan. Niet-opgeslagen wijzigingen gaan verloren.'
      : 'Scores opnieuw berekenen uit de puntenlijst? Commentaar blijft staan; een score die met de hand is aangepast, wordt overschreven. Niet-opgeslagen wijzigingen gaan verloren.')) return
    setSaving(true); setSaveMsg(null)
    try {
      const r = await recalculateCard(card)
      await loadData()
      setSaveMsg({ kind: 'ok', text: `Scores bijgewerkt (${r.updated} ${r.updated === 1 ? 'vak' : 'vakken'}` +
        (r.added ? `, ${r.added} toegevoegd` : '') + (r.removed ? `, ${r.removed} verwijderd` : '') + ').' })
    } catch (e: any) {
      setSaveMsg({ kind: 'err', text: `Bijwerken mislukt: ${e.message || 'onbekende fout'}` })
    }
    setSaving(false)
  }

  // The pupil's own confirmation; a repeat (other tab) counts as done too.
  async function markSeen() {
    if (!card?.published_at) return
    setSeenBusy(true); setSeenErr('')
    try {
      await confirmSeen(card)
      setSeen({ rapport_card_id: card.id, student_id: card.student_id, card_published_at: card.published_at, seen_at: new Date().toISOString() })
    } catch (e) {
      console.error(e)
      setSeenErr('Bevestigen is niet gelukt. Probeer het opnieuw.')
    }
    setSeenBusy(false)
  }

  // What families will see is what is stored, not what is on this screen.
  async function notPublishable(): Promise<string | null> {
    if (lines.some(l => canEditLine(l) && edited(l).length)) return 'Nog niet gepubliceerd: op dit scherm staan wijzigingen die nog niet opgeslagen zijn. Klik eerst op Opslaan.'
    const now = await readStored()
    if ('why' in now) return now.why.replace('Niet bewaard', 'Nog niet gepubliceerd').replace('Kopieer wat je typte en herlaad', 'Herlaad')
    const same = now.stored.size === base.length && base.every(b => {
      const s = now.stored.get(b.id)
      return !!s && EDITS.every(f => Object.is(norm(s, f), norm(b, f)))
    })
    let sameGoals = true
    if (doelen) {
      try {
        const [g, m] = await Promise.all([loadGoals(base.map(l => l.class_id), card!.semester), loadGoalMarks(base.map(l => l.id))])
        const flat = (gs: Goal[], ms: GoalMark[]) => JSON.stringify([
          gs.map(x => [x.id, x.text]).sort(), ms.map(x => [x.rapport_line_id, x.goal_id, x.goal_text, x.mark, x.comment ?? '']).sort()])
        sameGoals = flat(g, m) === flat(goals, goalMarks)
      } catch (e) { console.error(e); return 'Publiceren mislukt: kon de lesdoelen niet nakijken. Probeer het opnieuw.' }
    }
    if (same && sameGoals) return null
    await loadData()
    return 'Nog niet gepubliceerd: iemand anders heeft dit rapport intussen aangepast. Je ziet nu de nieuwste versie. Kijk ze na en klik opnieuw op Publiceren.'
  }

  async function togglePublish() {
    if (!card) return
    const next = card.status === 'draft' ? 'published' : 'draft'
    if (next === 'published') {
      setSaveMsg(null); setPublishing(true)
      const why = await notPublishable()
      setPublishing(false)
      if (why) { setSaveMsg({ kind: 'err', text: why }); return }
      if (eind) {
        let outdated: boolean | null = null
        try { outdated = (await outdatedYearCards([card], card.school_year_id)).size > 0 } catch (e) { console.error(e) }
        if (outdated !== false && !await ask(outdated
          ? 'Dit eindrapport klopt niet meer met de rapporten van semester 1 en 2: een ervan is veranderd of staat terug op concept. Klik eerst op "Semesters overnemen".\n\nToch publiceren?'
          : 'Kon niet nakijken of dit eindrapport nog klopt met semester 1 en 2. Toch publiceren?')) return
      }
    }
    // Publishing is when the family sees it: say what is still empty or incomplete.
    if (next === 'published' && doelen) {
      const problems = lines.map(l => ({ l, why: doelenProblem(l) })).filter(p => p.why)
      if (problems.length) {
        setSaveMsg({ kind: 'err', text: `Nog niet klaar om te publiceren: ${problems.map(p => `${p.l.subject_snapshot} (${p.why})`).join('; ')}.` })
        return
      }
      if (!await ask('Dit rapport dagelijks werk publiceren? De leerling en de ouders zien het dan meteen.')) return
    } else if (next === 'published' && markMode) {
      // Hard rule (also in the database): every subject a mark, and a comment
      // with Voldoende/Onvoldoende.
      const problems = lines.map(l => ({ l, why: lineProblem(l) })).filter(p => p.why)
      if (problems.length) {
        setSaveMsg({ kind: 'err', text: `Nog niet klaar om te publiceren: ${problems.map(p => `${p.l.subject_snapshot} (${p.why})`).join('; ')}.` })
        return
      }
      const open = lines.filter(l => !l.done_at).length
      if (!await ask(`Dit rapport publiceren? De leerling en de ouders zien het dan meteen.` +
        (open ? `\n\nLet op: ${open} ${open === 1 ? 'vak is' : 'vakken zijn'} nog niet afgerond door de leerkracht.` : ''))) return
    } else if (next === 'published') {
      let old: string[] | null = []
      if (!eind) {
        setPublishing(true)
        try { old = (await outdatedScores([card])).get(card.id) ?? [] } catch (e) { console.error(e); old = null }
        setPublishing(false)
      }
      const empty = lines.filter(l => l.result === null).length
      const partial = lines.filter(l => l.result !== null && missing.get(l.class_id)?.missing.length).length
      const notes = [
        empty ? `${empty} ${empty === 1 ? 'vak heeft' : 'vakken hebben'} nog geen score.` : '',
        partial ? `${partial} ${partial === 1 ? 'vak heeft een score' : 'vakken hebben een score'} die berekend is zonder een onderdeel van de puntenverdeling (zie de oranje melding).` : '',
        missingErr ? 'Kon niet controleren of er onderdelen ontbreken.' : '',
        old === null ? 'Kon niet nakijken of de scores nog kloppen met de Puntenlijst.'
          : old.length ? `De score van ${old.join(', ')} is anders dan in de Puntenlijst nu. Is dat niet met de hand aangepast? Klik dan eerst op "Scores bijwerken".` : '',
      ].filter(Boolean)
      if (notes.length && !await ask(`Dit rapport publiceren? De leerling en de ouders zien het dan meteen.\n\nLet op: ${notes.join(' ')}`)) return
    }
    setPublishing(true)
    setSaveMsg(null)
    const supabase = getSupabase()
    const { error } = await supabase.from('rapport_cards').update({
      status: next,
      published_by: next === 'published' ? profile!.id : null,
      published_at: next === 'published' ? new Date().toISOString() : null,
    }).eq('id', card.id)
    setPublishing(false)
    // A failed publish was completely invisible: the button reverted and the
    // admin assumed the rapport had gone out to the parents.
    if (error) {
      console.error(error)
      setSaveMsg({
        kind: 'err',
        text: next === 'published' && isNotReadyError(error.message)
          ? (doelen
            ? 'Publiceren kan nog niet: een lesdoel heeft geen beoordeling, een Onvoldoende mist commentaar of een vak mist het algemeen commentaar.'
            : 'Publiceren kan nog niet: een vak heeft geen beoordeling of mist verplicht commentaar. Sla je wijzigingen eerst op.')
          : next === 'published'
          ? 'Publiceren mislukt. Het rapport is NIET zichtbaar voor de leerling.'
          : 'Terugzetten naar concept mislukt.',
      })
      return
    }
    setCard({ ...card, status: next })
    // The eindrapport is a copy: it does not follow a corrected semester.
    if (card.kind === 'cijfer') {
      const { data: year, error: yErr } = await supabase.from('rapport_cards').select('status')
        .eq('student_id', card.student_id).eq('school_year_id', card.school_year_id).eq('kind', 'eind').maybeSingle()
      if (yErr) console.error(yErr)
      else if (year) setSaveMsg({ kind: 'ok', text: 'Let op: deze leerling heeft al een eindrapport, en dat verandert niet mee. Wijzigt hier iets? ' +
        (year.status === 'published' ? 'Zet het eindrapport dan terug naar concept en klik daar' : 'Klik dan op het eindrapport') + ' op "Semesters overnemen".' })
    }
  }

  if (profileLoading || loading) return <PageLoader />
  if (loadErr) return (
    <div className="animate-slide-up max-w-lg">
      <Link href="/rapporten" className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4"><ArrowLeft size={15} /> Terug</Link>
      <LoadError error={loadErr} onRetry={loadData} retrying={loading} />
    </div>
  )
  if (notFound) return (
    <div className="animate-slide-up max-w-lg">
      <Link href="/rapporten" className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4"><ArrowLeft size={15} /> Terug</Link>
      <div className="card p-8 text-center text-gray-400 text-sm">Dit rapport is niet (meer) beschikbaar.</div>
    </div>
  )
  if (!card) return null

  // Student can only view a published rapport
  if (isOwner && card.status !== 'published') {
    return (
      <div className="animate-slide-up max-w-lg">
        <Link href="/rapporten" className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4"><ArrowLeft size={15} /> Terug</Link>
        <div className="card p-8 text-center text-gray-400 text-sm flex flex-col items-center gap-2">
          <Lock size={22} className="text-gray-300" />
          Je rapport is nog niet beschikbaar.
        </div>
      </div>
    )
  }

  const studentName = student ? `${student.first_name} ${student.last_name}` : ''
  const schoolLines = tenant ? [tenant.address, tenant.city, tenant.email].filter(Boolean) : []
  const docLines = lines.map(l => ({
    subjectNl: l.subject_snapshot ?? '', result: l.result ?? null, comment: l.comment ?? '', mark: l.mark,
    s1: { result: l.s1_result, mark: l.s1_mark }, s2: { result: l.s2_result, mark: l.s2_mark },
  }))
  const showEditor = !isOwner && (isAdmin || editable.size > 0) && !doelen
  const goalSubjects = doelen && card ? lines.map(l => ({
    subjectNl: l.subject_snapshot ?? '', comment: l.comment ?? '',
    goals: goalsForLine(card.status, goalsOf(l), marksOf(l)),
  })) : []

  return (
    <div className="animate-slide-up">
      {/* toolbar — hidden when printing */}
      <div className="mb-6 no-print">
        <Link href="/rapporten" className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4"><ArrowLeft size={15} /> Terug naar rapporten</Link>
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="page-title">{studentName}</h1>
            <p className="page-subtitle">{cardTitle(card)} · {yearName}</p>
          </div>
          <div className="flex items-center gap-2">
            {card.status === 'published'
              ? <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700 bg-green-100 px-2.5 py-1 rounded-lg"><CheckCircle2 size={13} /> Gepubliceerd</span>
              : <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 bg-amber-100 px-2.5 py-1 rounded-lg">Concept</span>}
            <a href={`/afdrukken/rapporten?ids=${card.id}`} target="_blank" rel="noopener"
              className="btn-secondary text-sm flex items-center gap-1.5"><Printer size={14} /> Afdrukken / PDF</a>
            {isAdmin && (
              <button onClick={togglePublish} disabled={publishing}
                className={card.status === 'draft' ? 'btn-primary text-sm flex items-center gap-1.5' : 'btn-secondary text-sm flex items-center gap-1.5'}>
                {publishing ? <Loader2 size={14} className="animate-spin" /> : card.status === 'draft' ? <CheckCircle2 size={14} /> : <Undo2 size={14} />}
                {card.status === 'draft' ? 'Publiceren' : 'Terug naar concept'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* dagelijks werk: marked per class, on the class's Lesdoelen page */}
      {doelen && !isOwner && (
        <div className="card mb-6 no-print">
          <div className="px-4 py-3 border-b border-border bg-gray-50/60">
            <h2 className="font-semibold text-sm text-gray-800">Lesdoelen per vak</h2>
          </div>
          {saveMsg && (
            <div role="status" className={`px-4 py-2.5 text-sm border-b border-border ${saveMsg.kind === 'ok' ? 'bg-primary-50 text-primary-700' : 'bg-red-50 text-red-600'}`}>
              {saveMsg.text}
            </div>
          )}
          <div className="divide-y divide-border">
            {lines.map(l => {
              const why = card.status === 'draft' ? doelenProblem(l) : null
              return (
                <div key={l.id} className="px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <div className="font-medium text-sm text-gray-800">{l.subject_snapshot}</div>
                    <div className={`text-xs ${card.status === 'published' ? 'text-gray-500' : l.done_at ? 'text-green-700' : why ? 'text-gray-500' : 'text-green-700'}`}>
                      {card.status === 'published' ? 'Gepubliceerd' : l.done_at ? 'Afgerond door de leerkracht' : why ? `Nog niet klaar: ${why}` : 'Klaar om af te ronden'}
                    </div>
                  </div>
                  {(isAdmin || editable.has(l.class_id) || profile?.role === 'leerlingenbegeleiding') && (
                    <Link href={`/klassen/${l.class_id}/lesdoelen`} className="btn-secondary text-xs">
                      {card.status === 'draft' && (isAdmin || editable.has(l.class_id)) ? 'Beoordelen' : 'Bekijken'}
                    </Link>
                  )}
                </div>
              )
            })}
            {lines.length === 0 && <div className="px-4 py-6 text-center text-gray-400 text-sm">Geen vakken met lesdoelen op dit rapport.</div>}
          </div>
        </div>
      )}

      {/* editor (staff) */}
      {showEditor && (
        <div className="card mb-6 no-print">
          <div className="px-4 py-3 border-b border-border bg-gray-50/60 flex items-center justify-between">
            <h2 className="font-semibold text-sm text-gray-800">{markMode ? 'Beoordeling & commentaar per vak' : <>Scores &amp; commentaar per vak</>}</h2>
            {card.status === 'draft'
              ? <div className="flex items-center gap-2">
                {isAdmin && (
                  <button onClick={recalc} disabled={saving} className="btn-secondary text-xs flex items-center gap-1.5"
                    title={eind ? 'Neem de resultaten van semester 1 en 2 opnieuw over' : 'Haal de scores opnieuw uit de puntenlijst'}>
                    <RefreshCw size={12} /> {eind ? 'Semesters overnemen' : markMode ? 'Puntenlijst bijwerken' : 'Scores bijwerken'}
                  </button>
                )}
                <button onClick={saveChanges} disabled={saving} className="btn-primary text-xs flex items-center gap-1.5">
                  {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} Opslaan
                </button>
                </div>
              : <span className="text-xs text-gray-400">Gepubliceerd — zet terug naar concept om te wijzigen</span>}
          </div>
          {saveMsg && (
            <div
              role="status"
              className={`px-4 py-2.5 text-sm border-b border-border ${
                saveMsg.kind === 'ok'
                  ? 'bg-primary-50 text-primary-700'
                  : 'bg-red-50 text-red-600'
              }`}
            >
              {saveMsg.text}
            </div>
          )}
          <div className="divide-y divide-border">
            {lines.map(l => {
              const editableLine = canEditLine(l)
              if (markMode) return (
                <MarkLineEditor key={l.id} line={l} editable={editableLine} saving={saving}
                  draft={card.status === 'draft'} missing={missing.get(l.class_id)?.missing ?? []} hint={eind ? semesterHint(l, true) : undefined}
                  onChange={patch => editMarkLine(l.id, patch)} onDone={done => setDone(l, done)} />
              )
              return (
                <div key={l.id} className="px-4 py-3 grid grid-cols-1 md:grid-cols-[160px_100px_1fr] gap-3 items-start">
                  <div className="pt-1.5">
                    <div className="font-medium text-sm text-gray-800">{l.subject_snapshot}</div>
                    {eind && <div className="text-[11px] text-gray-500">{semesterHint(l, false)}</div>}
                  </div>
                  <div>
                    <div className="flex items-center gap-1">
                      <PercentInput value={l.result} disabled={!editableLine} label={`Score ${l.subject_snapshot ?? ''}`}
                        onChange={result => updateLine(l.id, { result })} />
                      <span className="text-sm text-gray-400">%</span>
                    </div>
                    {card.status === 'draft' && missing.get(l.class_id)?.missing.length ? (
                      // Staff only (never printed): the score leaves out a part of the puntenverdeling.
                      <p className="mt-1 text-[11px] leading-snug text-amber-700">
                        Onvolledig: {missing.get(l.class_id)!.missing.join(', ')}{' '}
                        {missing.get(l.class_id)!.missing.length === 1 ? 'ontbreekt' : 'ontbreken'} nog
                      </p>
                    ) : null}
                  </div>
                  <textarea rows={2} value={l.comment ?? ''} disabled={!editableLine}
                    onChange={e => updateLine(l.id, { comment: e.target.value })}
                    placeholder={editableLine ? 'Commentaar…' : (l.comment ? '' : 'Geen commentaar')}
                    className="input text-sm py-1.5 resize-y disabled:bg-gray-50 disabled:text-gray-500" />
                </div>
              )
            })}
            {lines.length === 0 && <div className="px-4 py-6 text-center text-gray-400 text-sm">Geen vakken op dit rapport.</div>}
          </div>
          {!isAdmin && (
            <div className="px-4 py-2 text-xs text-gray-400 border-t border-border">Je kunt alleen de vakken bewerken die je zelf geeft.</div>
          )}
        </div>
      )}

      {/* live print preview / the printed document */}
      <ScrollX className="card p-4" hint="Veeg opzij om het hele rapport te zien">
        <RapportDocument
          draft={card.status === 'draft'}
          schoolName={tenant?.name ?? 'MasjidConnect'}
          schoolLines={schoolLines}
          logoUrl={tenant?.logo_url}
          logoBg={tenant?.logo_bg}
          studentName={studentName}
          level={card.level_snapshot ?? ''}
          schoolYearName={yearName}
          semester={card.semester}
          mode={card.mode}
          lines={docLines}
          kind={card.kind}
          goalSubjects={goalSubjects}
        />
      </ScrollX>

      {isOwner && card.status === 'published' && (
        <div className="card px-4 py-3 mt-4 no-print">
          {seen ? (
            <p className="flex items-center gap-1.5 text-sm text-green-700">
              <CircleCheck size={15} /> Bekeken op {format(new Date(seen.seen_at), 'd MMMM yyyy', { locale: nl })}
            </p>
          ) : (
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <p className="text-sm text-gray-600">Bekijk je rapport samen met je ouders. Klaar? Laat het de school weten.</p>
              <button type="button" onClick={markSeen} disabled={seenBusy} className="btn-primary text-sm flex items-center gap-1.5">
                {seenBusy ? <Loader2 size={14} className="animate-spin" /> : <CircleCheck size={14} />} Ik heb mijn rapport bekeken
              </button>
            </div>
          )}
          {seenErr && <p role="alert" className="text-sm text-red-600 mt-2">{seenErr}</p>}
        </div>
      )}
    </div>
  )
}

/** A score of 0-100 with a comma or a point. What is not a number is passed on as NaN, so it is never saved. */
function PercentInput({ value, disabled, label, onChange }: { value: number | null; disabled: boolean; label: string; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(showScore(value))
  // Changed from outside ("Scores bijwerken"): follow it. While typing the two agree.
  useEffect(() => { setText(t => (Object.is(parseScore(t), value === null ? null : Number(value)) ? t : Number.isNaN(value) ? t : showScore(value))) }, [value])
  const wrong = value !== null && !(Number(value) >= 0 && Number(value) <= 100)
  return (
    <input type="text" inputMode="decimal" value={text} disabled={disabled} aria-label={label} aria-invalid={wrong} placeholder="—"
      onChange={e => { setText(e.target.value); onChange(parseScore(e.target.value)) }}
      className={`input text-sm py-1.5 w-20 disabled:bg-gray-50 disabled:text-gray-500 ${wrong ? 'border-red-400 bg-red-50' : ''}`} />
  )
}

/** "S1 72% · S2 80%" on an eindrapport line, so whoever fills in the year sees both semesters. */
function semesterHint(l: Line, marks: boolean): string {
  const show = (result: number | null, mark: string | null) =>
    [marks ? markLabel(mark)?.nl : null, result === null ? null : `${Math.round(Number(result) * 10) / 10}%`].filter(Boolean).join(', ') || '–'
  return `S1: ${show(l.s1_result, l.s1_mark)} · S2: ${show(l.s2_result, l.s2_mark)}`
}

// One subject in mark mode: the four marks, the gradebook percentage as a hint
// (staff only, never printed), the comment, and "Afronden".
function MarkLineEditor({ line: l, editable, saving, draft, missing, hint, onChange, onDone }: {
  line: Line; editable: boolean; saving: boolean; draft: boolean; missing: string[]; hint?: string
  onChange: (patch: Partial<Line>) => void; onDone: (done: boolean) => void
}) {
  const required = needsComment(l.mark) && !hasComment(l.comment)
  const problem = lineProblem(l)
  return (
    <div className="px-4 py-3 grid grid-cols-1 md:grid-cols-[160px_1fr] gap-x-3 gap-y-2 items-start">
      <div className="pt-1.5">
        <div className="font-medium text-sm text-gray-800">{l.subject_snapshot}</div>
        {hint ? <div className="text-[11px] text-gray-500">{hint}</div> : l.result !== null && l.result !== undefined && (
          <div className="text-[11px] text-gray-400">Puntenlijst: {Math.round(Number(l.result) * 10) / 10}%</div>
        )}
        {draft && missing.length > 0 && (
          <p className="text-[11px] leading-snug text-amber-700">
            Onvolledig: {missing.join(', ')} {missing.length === 1 ? 'ontbreekt' : 'ontbreken'} nog
          </p>
        )}
      </div>
      <div className="space-y-2 min-w-0">
        <div role="radiogroup" aria-label={`Beoordeling ${l.subject_snapshot ?? ''}`} className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {MARKS.map(m => {
            const on = l.mark === m.key
            return (
              <button key={m.key} type="button" role="radio" aria-checked={on} disabled={!editable}
                onClick={() => onChange({ mark: on ? null : m.key })}
                className={`text-sm py-2 px-2 rounded-lg border transition-colors disabled:cursor-not-allowed ${
                  on ? 'bg-primary-600 border-primary-600 text-white font-medium'
                     : 'bg-white border-border text-gray-700 hover:bg-gray-50 disabled:bg-gray-50 disabled:text-gray-400'}`}>
                {m.nl}
              </button>
            )
          })}
        </div>
        <div>
          {required && editable && (
            <p className="text-xs text-red-600 mb-1">Commentaar is verplicht bij {l.mark === 'voldoende' ? 'Voldoende' : 'Onvoldoende'}.</p>
          )}
          <textarea rows={2} value={l.comment ?? ''} disabled={!editable}
            onChange={e => onChange({ comment: e.target.value })}
            placeholder={editable ? 'Commentaar…' : (l.comment ? '' : 'Geen commentaar')}
            aria-invalid={required && editable}
            className={`input text-sm py-1.5 w-full resize-y disabled:bg-gray-50 disabled:text-gray-500 ${required && editable ? 'border-red-300' : ''}`} />
        </div>
        {draft && (
          <div className="flex items-center justify-between gap-2 flex-wrap">
            {l.done_at
              ? <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700"><CircleCheck size={14} /> Afgerond</span>
              : <span className="text-xs text-gray-400">{problem ? `Nog niet klaar: ${problem}` : 'Klaar om af te ronden'}</span>}
            {editable && (l.done_at
              ? <button type="button" onClick={() => onDone(false)} disabled={saving} className="btn-secondary text-xs">Heropenen</button>
              : <button type="button" onClick={() => onDone(true)} disabled={saving || !!problem}
                  title={problem ?? undefined} className="btn-primary text-xs flex items-center gap-1.5">
                  <CircleCheck size={12} /> Afronden
                </button>)}
          </div>
        )}
      </div>
    </div>
  )
}
