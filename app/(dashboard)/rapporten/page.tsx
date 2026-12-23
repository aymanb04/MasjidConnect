'use client'

import { ask } from '@/lib/ask'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { getSupabase } from '@/lib/supabase/singleton'
import { computeRapportLines, recalculateCard, SkipError, findMissingParts, countIncompleteCards, outdatedScores, readAll } from '@/lib/rapport'
import { lineProblem, isNotReadyError, type RapportMode } from '@/lib/rapport-marks'
import { KIND_LABEL, type RapportKind } from '@/lib/rapport-goals'
import { seenFor, cardTitle, type SeenRow } from '@/lib/rapport-seen'
import { computeYearLines, outdatedYearCards, yearWarnings } from '@/lib/rapport-year'
import { ReadyCheck } from '@/components/features/rapport/ReadyCheck'
import { useProfile } from '@/lib/hooks/useProfile'
import { formatDate } from '@/lib/utils'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import { FileText, Loader2, Sparkles, ChevronRight, CheckCircle2, PencilLine, RefreshCw, Printer, ListChecks, Eye } from 'lucide-react'

type Student = { id: string; first_name: string; last_name: string }
type CardRow = { id: string; student_id: string; status: 'draft' | 'published'; mode?: RapportMode; kind?: RapportKind; published_at?: string | null }
// Mark-mode lines of the drafts, for "x/y afgerond" and the publish check.
type MarkLine = { rapport_card_id: string; class_id: string; mark: string | null; comment: string | null; done_at: string | null }

type BulkReport = { verb: string; made: number; skipped: string[]; failed: string[] }

const STAFF = ['admin', 'super_admin', 'teacher', 'leerlingenbegeleiding']

export default function RapportenPage() {
  const { profile, loading: profileLoading } = useProfile()
  const router = useRouter()

  const [semester, setSemester]   = useState<1 | 2>(1)
  const [year, setYear]           = useState<{ id: string; name: string; start_date: string; end_date: string; semester2_start: string | null } | null>(null)
  const [students, setStudents]   = useState<Student[]>([])
  const [cards, setCards]         = useState<Record<string, CardRow>>({})   // student_id → card
  const [myCards, setMyCards]     = useState<CardRow[]>([])                  // student's own
  const [mySeen, setMySeen]       = useState<SeenRow[] | null>(null)         // their confirmations; null = unknown
  const [loading, setLoading]     = useState(true)
  const [busy, setBusy]           = useState<string | null>(null)           // student_id being generated
  const [bulkRunning, setBulk]    = useState(false)
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null)
  const [bulkReport, setBulkReport]     = useState<BulkReport | null>(null)
  const [err, setErr]             = useState<string | null>(null)
  const [loadErr, setLoadErr]     = useState<unknown>(null)
  const [mode, setMode]           = useState<RapportMode>('score')          // the school's setting
  const [modeBusy, setModeBusy]   = useState(false)
  const [startDraft, setStartDraft] = useState<string | null>(null)         // semester 2 date being typed; null = as saved
  const [startBusy, setStartBusy] = useState(false)
  const [startMsg, setStartMsg]   = useState('')
  const [markLines, setMarkLines] = useState<MarkLine[]>([])
  const [myClasses, setMyClasses] = useState<Set<string> | null>(null)      // teacher: own classes; null = all
  // Rapport dagelijks werk (migration 58)
  const [kind, setKind]           = useState<RapportKind>('cijfer')
  const [hasGoals, setHasGoals]   = useState(false)                         // the school uses lesdoelen at all
  const [goalClasses, setGoalClasses] = useState<{ id: string; name: string }[]>([])  // this semester, visible to me

  const isStaff = profile ? STAFF.includes(profile.role) : false
  const isAdmin = profile ? ['admin', 'super_admin'].includes(profile.role) : false

  useEffect(() => {
    if (!profile) return
    loadData()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [profile, semester, kind])

  async function loadData() {
    setLoading(true); setErr(null); setLoadErr(null)
    const supabase = getSupabase()
    const tid = profile!.tenant_id

    const { data: yr, error: yrErr } = await supabase.from('school_years')
      .select('id, name, start_date, end_date, semester2_start').eq('tenant_id', tid).eq('is_active', true).maybeSingle()
    if (yrErr) { console.error(yrErr); setLoadErr(yrErr); setLoading(false); return }
    setYear(yr ?? null)

    if (!yr) { setLoading(false); return }

    if (profile!.role !== 'super_admin') {
      const { data: tn, error: tnErr } = await supabase.from('tenants').select('rapport_mode').eq('id', tid).maybeSingle()
      if (tnErr) { console.error(tnErr); setLoadErr(tnErr); setLoading(false); return }
      setMode((tn?.rapport_mode as RapportMode) ?? 'score')
    }

    if (!isStaff) {
      // Student: their own cards (RLS returns only published)
      const { data: mine, error: mineErr } = await supabase.from('rapport_cards')
        .select('id, student_id, status, kind, published_at').eq('student_id', profile!.id).eq('school_year_id', yr.id).eq('semester', semester)
        .order('kind')
      if (mineErr) { console.error(mineErr); setLoadErr(mineErr); setLoading(false); return }
      setMyCards(mine ?? [])
      // Whether they confirmed each one ("Ik heb het bekeken", migration 61).
      // If this read fails the list still shows, just without that label.
      setMySeen(null)
      if (mine?.length) {
        const { data: seen, error: seenErr } = await supabase.from('rapport_card_seen')
          .select('rapport_card_id, student_id, card_published_at, seen_at').in('rapport_card_id', mine.map(c => c.id))
        if (seenErr) console.error(seenErr)
        else setMySeen(seen ?? [])
      }
      setLoading(false)
      return
    }

    // Staff: the students they may see + existing cards for this semester
    let studentList: Student[] = []
    let mineOnly: Set<string> | null = null
    if (isAdmin || profile!.role === 'leerlingenbegeleiding') {
      const { data, error } = await supabase.from('profiles')
        .select('id, first_name, last_name')
        .eq('tenant_id', tid).eq('role', 'student').eq('is_active', true).order('last_name')
      if (error) { console.error(error); setLoadErr(error); setLoading(false); return }
      studentList = data ?? []
    } else {
      // teacher: students in classes they teach (active year)
      const { data: ct, error: ctErr } = await supabase.from('class_teachers').select('class_id').eq('teacher_id', profile!.id)
      if (ctErr) { console.error(ctErr); setLoadErr(ctErr); setLoading(false); return }
      const classIds = ct?.map(r => r.class_id) ?? []
      const { data: cls, error: clsErr } = classIds.length
        ? await supabase.from('classes').select('id').in('id', classIds).eq('school_year_id', yr.id).eq('is_archived', false)
        : { data: [] as any[], error: null }
      if (clsErr) { console.error(clsErr); setLoadErr(clsErr); setLoading(false); return }
      const yearClassIds = cls?.map((c: any) => c.id) ?? []
      mineOnly = new Set(yearClassIds)
      const { data: cs, error: csErr } = yearClassIds.length
        ? await supabase.from('class_students').select('student_id').in('class_id', yearClassIds)
        : { data: [] as any[], error: null }
      if (csErr) { console.error(csErr); setLoadErr(csErr); setLoading(false); return }
      const studentIds = Array.from(new Set((cs ?? []).map((r: any) => r.student_id)))
      const { data: profs, error: profsErr } = studentIds.length
        ? await supabase.from('profiles').select('id, first_name, last_name').in('id', studentIds).eq('is_active', true).order('last_name')
        : { data: [] as any[], error: null }
      if (profsErr) { console.error(profsErr); setLoadErr(profsErr); setLoading(false); return }
      studentList = profs ?? []
    }
    setMyClasses(mineOnly)

    // Lesdoelen: does the school use them, and which classes have them this semester?
    let pupilsWithGoals = new Set<string>()
    try {
      const allGoals = await readAll<{ class_id: string; semester: number }>([tid], (ids, from, to) => supabase.from('rapport_goals')
        .select('class_id, semester').in('tenant_id', ids).order('id').range(from, to))
      setHasGoals(allGoals.length > 0)
      const semClassIds = Array.from(new Set(allGoals.filter(g => g.semester === semester).map(g => g.class_id)))
        .filter(id => !mineOnly || mineOnly.has(id))
      const cls = await readAll<{ id: string; name: string; school_year_id: string }>(semClassIds, (ids, from, to) => supabase.from('classes')
        .select('id, name, school_year_id').in('id', ids).order('id').range(from, to))
      const yearCls = cls.filter(c => c.school_year_id === yr.id).sort((a, b) => a.name.localeCompare(b.name, 'nl', { numeric: true }))
      setGoalClasses(yearCls)
      const cs = await readAll<{ student_id: string }>(yearCls.map(c => c.id), (ids, from, to) => supabase.from('class_students')
        .select('student_id').in('class_id', ids).order('id').range(from, to))
      pupilsWithGoals = new Set(cs.map(r => r.student_id))
      // Dagelijks werk: every pupil of a class with lesdoelen has a rapport, no
      // "generate" step (migration 59 makes what is missing; admin: every class,
      // teacher: their own). A failure here only means the list may be short.
      // The same call also removes empty lines that can never be filled in (a
      // pupil who left the class, a class whose goals were deleted: migration
      // 60), so it also runs for a class on a draft that has no goals any more.
      if (kind === 'doelen' && ['admin', 'teacher'].includes(profile!.role)) {
        const draftIds = (await readAll<{ id: string }>([tid], (ids, from, to) => supabase.from('rapport_cards')
          .select('id').in('tenant_id', ids).eq('school_year_id', yr.id).eq('semester', semester)
          .eq('kind', 'doelen').eq('status', 'draft').order('id').range(from, to))).map(r => r.id)
        const onDrafts = await readAll<{ class_id: string }>(draftIds, (ids, from, to) => supabase.from('rapport_lines')
          .select('class_id').in('rapport_card_id', ids).order('id').range(from, to))
        const withGoals = new Set(yearCls.map(c => c.id))
        const stale = Array.from(new Set(onDrafts.map(l => l.class_id)))
          .filter(id => !withGoals.has(id) && (!mineOnly || mineOnly.has(id)))
        for (const c of [...yearCls, ...stale.map(id => ({ id }))]) {
          const { error } = await supabase.rpc('rapport_doelen_ensure', { p_class: c.id, p_semester: semester })
          if (error) { console.error(error); setErr('Niet alle rapporten dagelijks werk konden worden aangemaakt. Probeer de pagina opnieuw te laden.') }
        }
      }
    } catch (e) { console.error(e); setLoadErr(e); setLoading(false); return }
    // On "Dagelijks werk" only the pupils who have a subject with lesdoelen.
    setStudents(kind === 'doelen' ? studentList.filter(s => pupilsWithGoals.has(s.id)) : studentList)

    const { data: cardRows, error: cardErr } = await supabase.from('rapport_cards')
      .select('id, student_id, status, mode, kind').eq('tenant_id', tid).eq('school_year_id', yr.id).eq('semester', semester)
      .eq('kind', kind)
    if (cardErr) { console.error(cardErr); setLoadErr(cardErr); setLoading(false); return }
    const map: Record<string, CardRow> = {}
    ;(cardRows ?? []).forEach((c: any) => { map[c.student_id] = c })
    setCards(map)

    // Progress of the mark-mode and dagelijks werk drafts. Never blocks the page.
    const markDrafts = (cardRows ?? []).filter((c: any) => c.status === 'draft' && (c.mode === 'mark' || c.kind === 'doelen')).map((c: any) => c.id as string)
    setMarkLines([])
    if (markDrafts.length) {
      try {
        setMarkLines(await readAll<MarkLine>(markDrafts, (ids, from, to) => supabase.from('rapport_lines')
          .select('rapport_card_id, class_id, mark, comment, done_at').in('rapport_card_id', ids).order('id').range(from, to)))
      } catch (e) { console.error(e) }
    }
    setLoading(false)
  }

  // The admin's switch. Drafts follow it; published rapports keep what they had.
  async function changeMode(next: RapportMode) {
    if (next === mode) return
    const publishedCount = Object.values(cards).filter(c => c.status === 'published').length
    if (!await ask(next === 'mark'
      ? 'Op het rapport voortaan een beoordeling zetten (Uitstekend, Goed, Voldoende, Onvoldoende) in plaats van een score?\n\nConcepten gaan mee over; leerkrachten kiezen per vak een beoordeling. ' +
        'Bij Voldoende en Onvoldoende is commentaar verplicht.' + (publishedCount ? ' Gepubliceerde rapporten blijven zoals ze zijn.' : '')
      : 'Op het rapport voortaan weer de score uit de puntenlijst zetten?\n\nConcepten gaan mee over. Al gekozen beoordelingen blijven bewaard, maar staan niet op het rapport.' +
        (publishedCount ? ' Gepubliceerde rapporten blijven zoals ze zijn.' : ''))) return
    setModeBusy(true); setErr(null)
    const { error } = await getSupabase().rpc('set_rapport_mode', { p_mode: next })
    setModeBusy(false)
    if (error) { console.error(error); setErr(`Instelling wijzigen mislukt: ${error.message}`); return }
    await loadData()
  }

  // The day semester 2 starts (migration 62): each rapport then counts only the
  // homework and tests of its own semester. Drafts keep their scores until
  // "Scores bijwerken"; the message says so.
  async function saveSemesterStart(date: string | null) {
    if (!year) return
    setErr(null); setStartMsg('')
    if (date && (date <= year.start_date || date > year.end_date)) {
      setErr(`Kies een dag binnen het schooljaar (${formatDate(year.start_date)} tot ${formatDate(year.end_date)}).`)
      return
    }
    setStartBusy(true)
    const { data, error } = await getSupabase().from('school_years')
      .update({ semester2_start: date }).eq('id', year.id).select('semester2_start')
    setStartBusy(false)
    // RLS refuses with zero rows, not an error.
    if (error || !data?.length) { if (error) console.error(error); setErr('De startdatum opslaan is mislukt. Probeer het opnieuw.'); return }
    setYear({ ...year, semester2_start: date })
    setStartDraft(null)
    setStartMsg(date ? 'Opgeslagen.' : 'Startdatum gewist.')
  }

  // "2/3 afgerond" for a mark-mode draft; a teacher counts only their own subjects.
  function progress(cardId: string): { done: number; total: number } | null {
    const mine = markLines.filter(l => l.rapport_card_id === cardId && (!myClasses || myClasses.has(l.class_id)))
    return mine.length ? { done: mine.filter(l => l.done_at).length, total: mine.length } : null
  }

  // ── Generation (admin) — builds a draft card + one line per subject, scores
  //    auto-filled by lib/rapport (the same average as the Puntenlijst). ──────
  async function generateForStudent(studentId: string): Promise<string> {
    const supabase = getSupabase()
    const tid = profile!.tenant_id
    if (!year) throw new Error('geen actief schooljaar')

    // Work the scores out before writing anything. (Dagelijks werk rapports
    // are made by migration 59's rapport_doelen_ensure, never here.)
    const { level, lines: computed } = kind === 'eind'
      ? await computeYearLines(studentId, year.id)
      : await computeRapportLines(studentId, year.id, semester)
    const lines = computed.map(l => ({ ...l, comment: '' }))

    const { data: card, error } = await supabase.from('rapport_cards').insert({
      tenant_id: tid, student_id: studentId, school_year_id: year.id, semester, kind,
      status: 'draft', level_snapshot: level, generated_by: profile!.id,
    }).select('id').single()
    if (error) throw new Error(`rapport aanmaken mislukt: ${error.message}`)

    const { error: lerr } = await supabase.from('rapport_lines')
      .insert(lines.map(l => ({ ...l, rapport_card_id: card.id })))
    if (lerr) {
      // The card and its lines are two inserts. An empty card would block a
      // retry (one card per pupil per semester), so take it back out.
      const { data: gone, error: goneErr } = await supabase.from('rapport_cards').delete().eq('id', card.id).select('id')
      if (goneErr || !gone?.length) {
        throw new Error(`vakken opslaan mislukt (${lerr.message}); er staat nu een leeg rapport, verwijder het en probeer opnieuw`)
      }
      throw new Error(`vakken opslaan mislukt: ${lerr.message}`)
    }
    return card.id
  }

  // Text for the dialog, '' when there is nothing to say. A failed check says so.
  async function yearNotes(list: Student[]): Promise<string> {
    let notes: string[]
    try { notes = await yearWarnings(list.map(s => ({ id: s.id, name: `${s.first_name} ${s.last_name}` })), year!, mode) }
    catch (e) { console.error(e); notes = ['Kon de rapporten van semester 1 en 2 niet nakijken.'] }
    return notes.map(n => `\n\nLet op: ${n}`).join('')
  }

  async function handleGenerate(studentId: string) {
    setBusy(studentId); setErr(null); setBulkReport(null)
    try {
      if (kind === 'eind') {
        const notes = await yearNotes(students.filter(s => s.id === studentId))
        if (notes && !await ask(`Eindrapport aanmaken?${notes}`)) { setBusy(null); return }
      }
      const cardId = await generateForStudent(studentId)
      router.push(`/rapporten/${cardId}`)
    } catch (e: any) {
      const s = students.find(x => x.id === studentId)
      const who = s ? `${s.first_name} ${s.last_name}` : 'Deze leerling'
      setErr(e instanceof SkipError ? `${who} ${e.message}.` : `Genereren mislukt: ${e.message || 'onbekende fout'}`)
      setBusy(null)
    }
  }

  async function handleBulk() {
    const notes = kind === 'eind' ? await yearNotes(students.filter(s => !cards[s.id])) : ''
    if (!await ask(kind === 'eind'
      ? 'Eindrapporten aanmaken voor alle leerlingen? Dit kan zodra hun rapporten van semester 1 en 2 gepubliceerd zijn.' +
        (mode === 'mark' ? ' Daarna kiest elke leerkracht per vak een beoordeling voor het jaar.' : ' Het eindresultaat is het gemiddelde van de twee semesters.') + notes
      : mode === 'mark'
      ? 'Rapporten aanmaken voor alle leerlingen zonder rapport? Daarna kiest elke leerkracht per vak een beoordeling.'
      : 'Rapporten aanmaken voor alle leerlingen zonder rapport? Scores worden automatisch ingevuld (aanpasbaar).')) return
    // A pupil without classes this year is expected (skipped); anything else is
    // an error the admin has to see. These used to be swallowed without a trace.
    await runBulk('aangemaakt', students.filter(s => !cards[s.id]), s => generateForStudent(s.id))
  }

  const drafts = students.filter(s => cards[s.id]?.status === 'draft')

  // Scores on a card are a snapshot from the day it was made. Run this after the
  // last grades are in, before teachers write their comments.
  async function handleRecalcAll() {
    if (!year) return
    if (!await ask(
      `De scores van ${drafts.length} ${drafts.length === 1 ? 'concept' : 'concepten'} opnieuw berekenen uit de ${kind === 'eind' ? 'rapporten van semester 1 en 2' : 'puntenlijst'}?

` +
      'Commentaar blijft staan. Een score die iemand met de hand heeft aangepast, wordt overschreven. ' +
      'Gepubliceerde rapporten veranderen niet.'
    )) return
    await runBulk('bijgewerkt', drafts, s => recalculateCard({
      id: cards[s.id].id, student_id: s.id, school_year_id: year.id, semester, status: 'draft', kind,
    }))
  }

  async function handlePublishAll() {
    if (kind === 'doelen') return handlePublishAllDoelen()
    // An eindrapport is a copy of the two semesters; one that no longer matches stays concept.
    let outdated = new Set<string>()
    if (kind === 'eind') {
      try { outdated = await outdatedYearCards(drafts.map(s => ({ id: cards[s.id].id, student_id: s.id })), year!.id) }
      catch (e) { console.error(e); setErr('Kon niet nakijken of de eindrapporten nog kloppen met semester 1 en 2. Probeer het opnieuw.'); return }
      if (outdated.size === drafts.length) {
        setErr('Deze eindrapporten kloppen niet meer met de rapporten van semester 1 en 2. Klik eerst op "Scores bijwerken".')
        return
      }
    }
    const old = outdated.size ? `\n\nLet op: ${outdated.size} ${outdated.size === 1 ? 'eindrapport klopt' : 'eindrapporten kloppen'} niet meer met semester 1 en 2 en ${outdated.size === 1 ? 'blijft' : 'blijven'} concept. Klik daarvoor op "Scores bijwerken".` : ''
    const checkOld = (id: string) => { if (outdated.has(id)) throw new SkipError('klopt niet meer met semester 1 en 2') }
    if (drafts.some(s => cards[s.id].mode === 'mark')) return handlePublishAllMarks(old, checkOld)
    // Say how many still have an empty score: publishing is when families see it.
    const { data: empty, error: emptyErr } = await getSupabase().from('rapport_lines')
      .select('rapport_card_id').in('rapport_card_id', drafts.map(s => cards[s.id].id)).is('result', null)
    if (emptyErr) console.error(emptyErr)
    const emptyCards = new Set((empty ?? []).map((r: any) => r.rapport_card_id)).size
    // Scores worked out without a part of the puntenverdeling (usually the exam).
    let partialCards = 0, partialErr = false
    try {
      // (An eindrapport takes over the semester results; they were checked there.)
      if (kind === 'cijfer') partialCards = countIncompleteCards(await findMissingParts(drafts.map(s => ({ id: cards[s.id].id, student_id: s.id, school_year_id: year!.id, semester }))))
    } catch (e) { console.error(e); partialErr = true }
    // A score that came in after the rapporten were made is not on them yet.
    let changed: string[] = [], changedErr = false
    if (kind === 'cijfer') {
      setBulk(true)
      try {
        const found = await outdatedScores(drafts.map(s => ({ id: cards[s.id].id, student_id: s.id, school_year_id: year!.id, semester })),
          done => setBulkProgress({ done, total: drafts.length }))
        changed = drafts.filter(s => found.has(cards[s.id].id)).map(s => `${s.first_name} ${s.last_name}`)
      } catch (e) { console.error(e); changedErr = true }
      setBulk(false); setBulkProgress(null)
    }
    if (!await ask(
      `${drafts.length} ${drafts.length === 1 ? 'rapport' : 'rapporten'} publiceren? Leerlingen en ouders zien ze dan meteen.` +
      // Without this the warning below silently vanished on a failed check.
      (emptyErr ? `\n\nLet op: kon niet controleren of er vakken zonder score zijn.` : '') +
      (emptyCards ? `

Let op: ${emptyCards} ${emptyCards === 1 ? 'rapport heeft' : 'rapporten hebben'} nog een vak zonder score.` : '') +
      (partialCards ? `

Let op: ${partialCards} ${partialCards === 1 ? 'rapport heeft' : 'rapporten hebben'} een vak met een onvolledige score: berekend zonder een onderdeel van de puntenverdeling (bv. het examen ontbreekt nog). Open het rapport om te zien welk.` : '') +
      (partialErr ? `\n\nLet op: kon niet controleren of er onvolledige scores zijn.` : '') +
      (changed.length ? `\n\nLet op: bij ${changed.length} ${changed.length === 1 ? 'leerling' : 'leerlingen'} is een score anders dan in de Puntenlijst nu (${changed.slice(0, 8).join(', ')}${changed.length > 8 ? ', …' : ''}). Niet met de hand aangepast? Annuleer en klik eerst op "Scores bijwerken".` : '') +
      (changedErr ? `\n\nLet op: kon niet nakijken of de scores nog kloppen met de Puntenlijst.` : '') + old
    )) return
    await runBulk('gepubliceerd', drafts, async s => {
      checkOld(s.id)
      const { data, error } = await getSupabase().from('rapport_cards').update({
        status: 'published', published_by: profile!.id, published_at: new Date().toISOString(),
      }).eq('id', cards[s.id].id).eq('status', 'draft').select('id')
      if (error) throw new Error(error.message)
      // RLS refuses with zero rows, not an error.
      if (!data?.length) throw new Error('niet toegestaan')
    })
  }

  // Mark mode: a rapport with a subject without a mark, or Voldoende/Onvoldoende
  // without a comment, is not published (the database refuses it too); the rest is.
  async function handlePublishAllMarks(old: string, checkOld: (id: string) => void) {
    const notReady = new Set(markLines.filter(l => lineProblem(l)).map(l => l.rapport_card_id))
    const notDone = new Set(markLines.filter(l => !l.done_at).map(l => l.rapport_card_id))
    const ready = drafts.filter(s => !notReady.has(cards[s.id].id))
    const waiting = drafts.length - ready.length
    const open = ready.filter(s => notDone.has(cards[s.id].id)).length
    if (!ready.length) {
      setErr(`Geen enkel concept is klaar om te publiceren: elk heeft nog een vak zonder beoordeling of zonder verplicht commentaar.`)
      return
    }
    if (!await ask(
      `${ready.length} ${ready.length === 1 ? 'rapport' : 'rapporten'} publiceren? Leerlingen en ouders zien ze dan meteen.` +
      (waiting ? `\n\n${waiting} ${waiting === 1 ? 'rapport is' : 'rapporten zijn'} nog niet klaar (vak zonder beoordeling of zonder verplicht commentaar) en ${waiting === 1 ? 'blijft' : 'blijven'} concept.` : '') +
      (open ? `\n\nLet op: bij ${open} ${open === 1 ? 'rapport is' : 'rapporten is'} nog niet elk vak afgerond door de leerkracht.` : '') + old
    )) return
    await runBulk('gepubliceerd', drafts, async s => {
      checkOld(s.id)
      if (notReady.has(cards[s.id].id)) throw new SkipError('nog niet klaar')
      const { data, error } = await getSupabase().from('rapport_cards').update({
        status: 'published', published_by: profile!.id, published_at: new Date().toISOString(),
      }).eq('id', cards[s.id].id).eq('status', 'draft').select('id')
      if (error) throw new Error(isNotReadyError(error.message) ? 'nog niet klaar (vak zonder beoordeling of commentaar)' : error.message)
      if (!data?.length) throw new Error('niet toegestaan')
    })
  }

  // Dagelijks werk: the database refuses a rapport with a goal without a mark,
  // an Onvoldoende without a comment or a subject without its general comment.
  async function handlePublishAllDoelen() {
    const open = drafts.filter(s => {
      const p = progress(cards[s.id].id)
      return p && p.done < p.total
    }).length
    if (!await ask(
      `${drafts.length} ${drafts.length === 1 ? 'rapport' : 'rapporten'} dagelijks werk publiceren? Leerlingen en ouders zien ze dan meteen.` +
      `\n\nRapporten die nog niet klaar zijn (lesdoel zonder beoordeling, Onvoldoende zonder commentaar of geen algemeen commentaar) blijven concept.` +
      (open ? `\n\nBij ${open} ${open === 1 ? 'rapport is' : 'rapporten is'} nog niet elk vak afgerond door de leerkracht.` : '')
    )) return
    await runBulk('gepubliceerd', drafts, async s => {
      const { data, error } = await getSupabase().from('rapport_cards').update({
        status: 'published', published_by: profile!.id, published_at: new Date().toISOString(),
      }).eq('id', cards[s.id].id).eq('status', 'draft').select('id')
      if (error) {
        if (isNotReadyError(error.message)) throw new SkipError('nog niet klaar')
        throw new Error(error.message)
      }
      if (!data?.length) throw new Error('niet toegestaan')
    })
  }

  async function runBulk(verb: string, todo: Student[], one: (s: Student) => Promise<unknown>) {
    setBulk(true); setErr(null); setBulkReport(null)
    const report: BulkReport = { verb, made: 0, skipped: [], failed: [] }
    for (let i = 0; i < todo.length; i++) {
      const s = todo[i]
      setBulkProgress({ done: i, total: todo.length })
      const name = `${s.first_name} ${s.last_name}`
      try { await one(s); report.made++ }
      catch (e: any) {
        if (e instanceof SkipError) report.skipped.push(`${name} (${e.message})`)
        else report.failed.push(`${name}: ${e.message || 'onbekende fout'}`)
      }
    }
    setBulkProgress(null)
    setBulk(false)
    await loadData()
    setBulkReport(report)
  }

  if (profileLoading || loading) return <PageLoader />
  if (loadErr) return (
    <div className="animate-slide-up">
      <div className="mb-6"><h1 className="page-title">Rapporten</h1></div>
      <LoadError error={loadErr} onRetry={loadData} retrying={loading} />
    </div>
  )

  const pupilBadge = (c: CardRow) => {
    if (!mySeen || !c.published_at) return null
    const seen = seenFor({ id: c.id, published_at: c.published_at }, mySeen)
    return seen
      ? <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 bg-gray-100 px-2 py-0.5 rounded-lg whitespace-nowrap"><CheckCircle2 size={12} /> Bekeken op {new Date(seen.seen_at).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' })}</span>
      : <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-lg whitespace-nowrap"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden /> Nog te bekijken</span>
  }
  const statusBadge = (status: 'draft' | 'published') => status === 'published'
    ? <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700 bg-green-100 px-2 py-0.5 rounded-lg"><CheckCircle2 size={12} /> Gepubliceerd</span>
    : <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 bg-amber-100 px-2 py-0.5 rounded-lg"><PencilLine size={12} /> Concept</span>

  return (
    <div className="animate-slide-up">
      <div className="mb-6 flex items-center gap-4">
        <div className="w-12 h-12 rounded-xl bg-primary-100 text-primary-700 flex items-center justify-center">
          <FileText size={22} />
        </div>
        <div>
          <h1 className="page-title">Rapporten</h1>
          <p className="page-subtitle">{year ? year.name : 'Geen actief schooljaar'}</p>
        </div>
      </div>

      {!year ? (
        <div className="card p-8 text-center text-gray-400 text-sm">Er is geen actief schooljaar ingesteld.</div>
      ) : (
        <>
          {/* Semester toggle */}
          <div className="flex items-center gap-2 mb-4">
            {([1, 2] as const).map(s => (
              <button key={s} onClick={() => { setSemester(s); if (s === 1 && kind === 'eind') setKind('cijfer') }}
                className={semester === s ? 'btn-primary text-sm' : 'btn-secondary text-sm'}>
                Semester {s}
              </button>
            ))}
          </div>

          {err && <div className="mb-4 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{err}</div>}

          {!isStaff ? (
            /* ── Student view: own published rapports (both kinds) ── */
            myCards.length === 0 ? (
              <div className="card p-8 text-center text-gray-400 text-sm">Nog geen rapport beschikbaar voor semester {semester}.</div>
            ) : (
              <div className="card divide-y divide-border">
                {myCards.map(c => (
                  <Link key={c.id} href={`/rapporten/${c.id}`} className="flex items-center justify-between px-4 py-3 hover:bg-gray-50 transition-colors">
                    <span className="font-medium text-gray-800">{cardTitle({ kind: c.kind ?? 'cijfer', semester })}</span>
                    {/* "Gepubliceerd" meant nothing to a pupil (they only ever see
                        published ones). Now: still to look at, or when they confirmed. */}
                    <span className="flex items-center gap-2">{pupilBadge(c)}<ChevronRight size={16} className="text-gray-300" /></span>
                  </Link>
                ))}
              </div>
            )
          ) : (
            /* ── Staff view: student list + generate/open ── */
            <>
              {(hasGoals || kind === 'doelen' || semester === 2) && (
                <div role="radiogroup" aria-label="Soort rapport" className="inline-flex rounded-lg border border-border overflow-hidden mb-4">
                  {(['cijfer', 'doelen', 'eind'] as const).filter(k => k === 'cijfer' || (k === 'eind' ? semester === 2 : hasGoals || kind === 'doelen')).map(k => (
                    <button key={k} type="button" role="radio" aria-checked={kind === k} disabled={bulkRunning}
                      onClick={() => { setBulkReport(null); setErr(null); setKind(k) }}
                      className={`text-sm px-3 py-1.5 ${kind === k ? 'bg-primary-600 text-white font-medium' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
                      {KIND_LABEL[k]}
                    </button>
                  ))}
                </div>
              )}

              {kind === 'doelen' && (
                <div className="card px-4 py-3 mb-4">
                  <div className="flex items-center gap-2 text-sm font-medium text-gray-800 mb-1"><ListChecks size={15} className="text-primary-600" /> Beoordelen per lesdoel</div>
                  {goalClasses.length === 0 ? (
                    <p className="text-xs text-gray-500">Geen klassen met lesdoelen in semester {semester}. Lesdoelen vul je in op de klaspagina → Lesdoelen.</p>
                  ) : (
                    <>
                      <p className="text-xs text-gray-500 mb-2">Elke leerling van een klas met lesdoelen krijgt vanzelf een rapport dagelijks werk. Leerkrachten beoordelen per klas:</p>
                      <div className="flex flex-wrap gap-2">
                        {goalClasses.map(c => (
                          <Link key={c.id} href={`/klassen/${c.id}/lesdoelen`} className="btn-secondary text-xs">{c.name}</Link>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {kind === 'eind' && (
                <div className="card px-4 py-3 mb-4 text-xs text-gray-500">
                  <p className="text-sm font-medium text-gray-800 mb-1">Het hele jaar op één rapport</p>
                  Per vak: semester 1, semester 2 en het eindresultaat.{' '}
                  {mode === 'mark'
                    ? 'De leerkracht kiest de beoordeling voor het jaar.'
                    : 'Het eindresultaat is het gemiddelde van de twee semesters. Heeft een vak maar één semester, dan telt dat.'}{' '}
                  Kan pas als de semesterrapporten van de leerling gepubliceerd zijn. Een leerling zonder rapport van semester 1 krijgt alleen semester 2.
                </div>
              )}

              {profile!.role === 'admin' && kind === 'cijfer' && (
                <div className="card px-4 py-3 mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <span className="text-sm font-medium text-gray-800">Op het rapport</span>
                  <div role="radiogroup" aria-label="Wat staat er op het rapport" className="inline-flex rounded-lg border border-border overflow-hidden">
                    {([['score', 'Scores (%)'], ['mark', 'Beoordelingen']] as const).map(([k, label]) => (
                      <button key={k} type="button" role="radio" aria-checked={mode === k}
                        disabled={modeBusy || bulkRunning} onClick={() => changeMode(k)}
                        className={`text-sm px-3 py-1.5 ${mode === k ? 'bg-primary-600 text-white font-medium' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                  {modeBusy && <Loader2 size={14} className="animate-spin text-gray-400" />}
                  <span className="text-xs text-gray-500 basis-full">
                    {mode === 'mark'
                      ? 'Uitstekend, Goed, Voldoende of Onvoldoende per vak. Bij Voldoende en Onvoldoende is commentaar verplicht. Geldt voor concepten en nieuwe rapporten.'
                      : 'Het percentage uit de puntenlijst per vak. Geldt voor concepten en nieuwe rapporten.'}
                  </span>
                </div>
              )}

              {profile!.role === 'admin' && kind === 'cijfer' && (
                <div className="card px-4 py-3 mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <label htmlFor="sem2-start" className="text-sm font-medium text-gray-800">Semester 2 begint op</label>
                  <div className="flex items-center gap-2">
                    <input id="sem2-start" type="date" className="input text-sm py-1.5 w-auto"
                      min={year.start_date} max={year.end_date} disabled={startBusy || bulkRunning}
                      value={startDraft ?? year.semester2_start ?? ''} onChange={e => { setStartDraft(e.target.value); setStartMsg('') }} />
                    {startDraft !== null && startDraft !== (year.semester2_start ?? '') && (
                      <button type="button" className="btn-primary text-sm" disabled={startBusy}
                        onClick={() => saveSemesterStart(startDraft || null)}>
                        {startBusy ? <Loader2 size={14} className="animate-spin" /> : startDraft ? 'Opslaan' : 'Wissen'}
                      </button>
                    )}
                  </div>
                  {startMsg && <span role="status" className="text-sm text-green-700">{startMsg}</span>}
                  <span className={`text-xs basis-full ${!year.semester2_start && semester === 2 ? 'text-amber-700' : 'text-gray-500'}`}>
                    {year.semester2_start
                      ? 'Elk rapport telt alleen huiswerk en toetsen van zijn eigen semester. Datum gewijzigd? Klik in elk semester op "Scores bijwerken" voor de concepten.'
                      : 'Nog niet ingevuld: huiswerk en toetsen van het hele jaar tellen mee op beide rapporten.'}
                  </span>
                </div>
              )}

              {profile!.role === 'admin' && kind === 'cijfer' && (
                <ReadyCheck key={semester} tenantId={profile!.tenant_id!} yearId={year.id} semester={semester} />
              )}

              {isAdmin && (
                <div className="flex flex-wrap items-center gap-2 mb-4">
                  {bulkProgress && (
                    <span className="text-sm text-gray-600 flex items-center gap-1.5">
                      <Loader2 size={14} className="animate-spin" /> Bezig… {bulkProgress.done} van {bulkProgress.total}
                    </span>
                  )}
                  {!bulkRunning && kind !== 'doelen' && students.some(s => !cards[s.id]) && (
                    <button onClick={handleBulk} className="btn-secondary text-sm flex items-center gap-1.5">
                      <Sparkles size={14} /> Genereer voor alle leerlingen zonder rapport
                    </button>
                  )}
                  {!bulkRunning && drafts.length > 0 && kind !== 'doelen' && (
                    <button onClick={handleRecalcAll} className="btn-secondary text-sm flex items-center gap-1.5"
                      title={kind === 'eind' ? 'Neem de resultaten van semester 1 en 2 opnieuw over' : 'Haal de scores van alle concepten opnieuw uit de puntenlijst'}>
                      <RefreshCw size={14} /> Scores bijwerken ({drafts.length})
                    </button>
                  )}
                  {!bulkRunning && drafts.length > 0 && (
                    <button onClick={handlePublishAll} className="btn-secondary text-sm flex items-center gap-1.5">
                      <CheckCircle2 size={14} /> Alles publiceren ({drafts.length})
                    </button>
                  )}
                  {!bulkRunning && Object.values(cards).some(c => c.status === 'published') && (
                    <Link href="/rapporten/bekeken" className="btn-secondary text-sm flex items-center gap-1.5">
                      <Eye size={14} /> Wie heeft het bekeken?
                    </Link>
                  )}
                  {!bulkRunning && Object.keys(cards).length > 0 && (
                    <a href={`/afdrukken/rapporten?semester=${semester}&kind=${kind}`} target="_blank" rel="noopener"
                      className="btn-secondary text-sm flex items-center gap-1.5">
                      <Printer size={14} /> Afdrukken
                    </a>
                  )}
                </div>
              )}

              {profile!.role === 'leerlingenbegeleiding' && Object.values(cards).some(c => c.status === 'published') && (
                <div className="mb-4">
                  <Link href="/rapporten/bekeken" className="btn-secondary text-sm inline-flex items-center gap-1.5">
                    <Eye size={14} /> Wie heeft het bekeken?
                  </Link>
                </div>
              )}

              {bulkReport && (
                <div className={`mb-4 text-sm rounded-lg px-3 py-2 border ${bulkReport.failed.length
                  ? 'text-red-700 bg-red-50 border-red-200'
                  : 'text-green-800 bg-green-50 border-green-200'}`}>
                  <p className="font-medium">
                    {bulkReport.made} {bulkReport.made === 1 ? 'rapport' : 'rapporten'} {bulkReport.verb}
                    {bulkReport.failed.length > 0 && `, ${bulkReport.failed.length} mislukt`}
                    {bulkReport.skipped.length > 0 && `, ${bulkReport.skipped.length} overgeslagen`}.
                  </p>
                  {bulkReport.failed.length > 0 && (
                    <>
                      <p className="mt-1">Niet gelukt (probeer deze leerlingen opnieuw):</p>
                      <ul className="list-disc pl-5 mt-0.5">{bulkReport.failed.map(f => <li key={f}>{f}</li>)}</ul>
                    </>
                  )}
                  {bulkReport.skipped.length > 0 && (
                    <>
                      <p className="mt-1 text-gray-600">Overgeslagen:</p>
                      <ul className="list-disc pl-5 mt-0.5 text-gray-600">{bulkReport.skipped.map(f => <li key={f}>{f}</li>)}</ul>
                    </>
                  )}
                </div>
              )}

              {students.length === 0 ? (
                <div className="card p-8 text-center text-gray-400 text-sm">Geen leerlingen gevonden.</div>
              ) : (
                <div className="card divide-y divide-border">
                  {students.map(s => {
                    const card = cards[s.id]
                    return (
                      <div key={s.id} className="flex items-center justify-between px-4 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center text-xs font-medium">
                            {s.first_name[0]}{s.last_name[0]}
                          </div>
                          <span className="font-medium text-gray-800 text-sm">{s.first_name} {s.last_name}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          {card ? (
                            <>
                              {(() => {
                                const p = card.status === 'draft' ? progress(card.id) : null
                                return p ? <span className={`text-xs ${p.done === p.total ? 'text-green-700' : 'text-gray-500'}`}>{p.done}/{p.total} afgerond</span> : null
                              })()}
                              {statusBadge(card.status)}
                              <Link href={`/rapporten/${card.id}`} className="btn-secondary text-xs">Openen</Link>
                            </>
                          ) : isAdmin && kind !== 'doelen' ? (
                            <button onClick={() => handleGenerate(s.id)} disabled={busy === s.id}
                              className="btn-primary text-xs flex items-center gap-1.5">
                              {busy === s.id ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} Genereren
                            </button>
                          ) : (
                            <span className="text-xs text-gray-400">{kind === 'doelen' ? 'Geen rapport' : 'Nog niet aangemaakt'}</span>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
