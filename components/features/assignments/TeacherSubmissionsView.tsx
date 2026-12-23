'use client'

import { useEffect, useState } from 'react'
import { parseScore } from '@/lib/parse-score'
import { supabase } from '@/lib/supabase/singleton'
import { CheckCircle2, Download, MessageSquare, Star, ChevronDown, ChevronUp, Loader2, ListChecks, Pencil, UserX } from 'lucide-react'
import { formatFileSize, getFileIcon, formatDateTime, cn } from '@/lib/utils'
import { SignedFileLink } from '@/components/SignedFileLink'

export interface RosterEntry {
  student_id: string
  first_name: string
  last_name: string
  /** The pupil's own task for a per-pupil assignment, e.g. "Surah al Qiyamah". */
  task_text: string | null
  /** null when the pupil handed in nothing. Gradeable all the same. */
  submission: any | null
}

interface Props {
  roster: RosterEntry[]
  studentCount: number
  assignmentId: string
  maxScore?: number
  /** True when assignment_students has rows for this task. Migration 31: no
   *  rows means the whole class, so this is NOT the same as "somebody has a
   *  task text" -- a row may exist with an empty task. */
  perStudent?: boolean
  /** False for paper or oral homework. Nobody uploads, so "Niets ingediend"
   *  next to every pupil is noise. */
  viaApp?: boolean
  /** Re-runs the parent's client-side loader. router.refresh() cannot: the
   *  detail page fetches in a useEffect, not in a server component. */
  onGraded?: () => void
}

// This list is built from the CLASS ROSTER, not from the submissions. A teacher
// who hears every pupil recite a surah in class gets no uploads at all, so an
// inbox of submissions showed him an empty page and no way to award a mark.
// Every pupil therefore appears, with their own task beside their name, whether
// or not they handed anything in.
/**
 * Did the pupil send anything? A row also exists when the TEACHER scored a
 * pupil who handed nothing in (migration 35); that row has no text and no
 * files, and used to show as "Ingediend" with the time the teacher scored it.
 */
function handedSomething(sub: any): boolean {
  if (!sub || sub.status === 'draft') return false
  return String(sub.text_content ?? '').trim() !== '' || (sub.submission_files?.length ?? 0) > 0
}

export default function TeacherSubmissionsView({ roster, studentCount, assignmentId, maxScore, perStudent, viaApp = true, onGraded }: Props) {
  const [expanded, setExpanded]   = useState<string | null>(null)
  const [feedbacks, setFeedbacks] = useState<Record<string, { score: string; comment: string }>>({})
  const [saving, setSaving]       = useState<string | null>(null)
  const [saved, setSaved]         = useState<Set<string>>(new Set())
  const [error, setError]         = useState('')
  // Opdracht per leerling, los van de punten: een leerkracht past een opdracht
  // aan zonder daarom een cijfer te willen zetten.
  const [tasks, setTasks]         = useState<Record<string, string>>({})
  const [savingTask, setSavingTask] = useState<string | null>(null)
  const [savedTask, setSavedTask]   = useState<Set<string>>(new Set())
  const [converting, setConverting] = useState(false)
  // Pupils with a task here who are no longer in the class. RLS refuses their
  // score, and the teacher used to see only "Opslaan mislukt".
  const [leftClass, setLeftClass] = useState<Set<string>>(new Set())
  const [rowErr, setRowErr]       = useState<Record<string, string>>({})

  const rosterKey = roster.map(r => r.student_id).join(',')
  useEffect(() => {
    let live = true
    ;(async () => {
      const ids = rosterKey ? rosterKey.split(',') : []
      if (!ids.length) return
      const { data: a, error: aErr } = await supabase.from('assignments').select('class_id').eq('id', assignmentId).maybeSingle()
      if (aErr || !a) { if (aErr) console.error(aErr); return }
      const inClass = new Set<string>()
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error: mErr } = await supabase.from('class_students').select('student_id')
          .eq('class_id', a.class_id).in('student_id', ids.slice(i, i + 200))
        if (mErr) { console.error(mErr); return }   // unknown: show no label rather than a wrong one
        for (const m of data ?? []) inClass.add(m.student_id)
      }
      if (live) setLeftClass(new Set(ids.filter(id => !inClass.has(id))))
    })()
    return () => { live = false }
  }, [assignmentId, rosterKey])

  const taskValue = (e: RosterEntry) => tasks[e.student_id] !== undefined ? tasks[e.student_id] : (e.task_text ?? '')

  async function saveTask(entry: RosterEntry) {
    setSavingTask(entry.student_id)
    setError('')
    const { data, error: err } = await supabase
      .from('assignment_students')
      .update({ task_text: taskValue(entry).trim() || null, updated_at: new Date().toISOString() })
      .eq('assignment_id', assignmentId)
      .eq('student_id', entry.student_id)
      .select('id')
    // Nul rijen zonder fout is hoe RLS hier weigert.
    if (err || !data?.length) {
      console.error(err)
      setError('De opdracht kon niet worden opgeslagen.')
      setSavingTask(null)
      return
    }
    setSavedTask(prev => new Set(prev).add(entry.student_id))
    setSavingTask(null)
    onGraded?.()
  }

  // Een taak voor de hele klas omzetten naar een taak per leerling.
  //
  // Voor ELKE leerling een rij, niet alleen voor degene die je wil aanpassen.
  // Migratie 31: zodra er ook maar een rij bestaat, zien enkel die leerlingen
  // de taak nog. Een rij voor een enkeling zou de taak dus stilzwijgend voor de
  // rest van de klas laten verdwijnen.
  async function convertToPerStudent() {
    setConverting(true)
    setError('')
    const rows = roster.map(r => ({ assignment_id: assignmentId, student_id: r.student_id, task_text: null }))
    const { error: err } = await supabase
      .from('assignment_students')
      .upsert(rows, { onConflict: 'assignment_id,student_id', ignoreDuplicates: true })
    if (err) {
      console.error(err)
      setError('Omzetten naar een opdracht per leerling is niet gelukt.')
      setConverting(false)
      return
    }
    setConverting(false)
    onGraded?.()
  }

  const handedIn = roster.filter(r => handedSomething(r.submission))
  const graded   = roster.filter(r => r.submission?.submission_feedback?.[0]?.score != null)
  const anyTasks = roster.some(r => r.task_text)

  // Not typed in yet = what is already saved. It used to start empty, so saving
  // a graded pupil again, or changing only the comment, wiped the score.
  const getFb = (id: string) => {
    if (feedbacks[id]) return feedbacks[id]
    const old = roster.find(r => r.student_id === id)?.submission?.submission_feedback?.[0]
    return { score: String(old?.score ?? ''), comment: old?.comment ?? '' }
  }

  // After a first score, open the next pupil who has none yet, so grading a
  // whole class is: type, Enter, type, Enter. Re-scoring someone stays put.
  function goToNext(current: string) {
    const i = roster.findIndex(r => r.student_id === current)
    const order = [...roster.slice(i + 1), ...roster.slice(0, i)]
    const next = order.find(r => r.submission?.submission_feedback?.[0]?.score == null && !saved.has(r.student_id)
      && !leftClass.has(r.student_id))   // no longer in the class: can't be scored
    window.setTimeout(() => {          // long enough to see "Opgeslagen!"
      setExpanded(next?.student_id ?? null)
      if (!next) return
      requestAnimationFrame(() => {
        const row = document.querySelector<HTMLElement>(`[data-grade-row="${next.student_id}"]`)
        const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        row?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
        row?.querySelector<HTMLInputElement>('input[data-score]')?.focus({ preventScroll: true })
      })
    }, 650)
  }

  async function saveFeedback(entry: RosterEntry) {
    const fb = getFb(entry.student_id)
    // Whole points only: that is how homework is stored (7,5 used to become 7 or 75).
    const points = parseScore(String(fb.score ?? ''))
    if (points !== null && (!Number.isInteger(points) || (maxScore && points > maxScore))) {
      setRowErr(prev => ({ ...prev, [entry.student_id]: Number.isNaN(points) ? 'Niet bewaard: dit is geen getal.'
        : maxScore && points > maxScore ? `Niet bewaard: het maximum is ${maxScore}.`
        : 'Niet bewaard: huiswerk krijgt hele punten. Rond af naar boven of naar beneden.' }))
      return
    }
    const firstScore = entry.submission?.submission_feedback?.[0]?.score == null && !saved.has(entry.student_id) && fb.score !== ''
    setSaving(entry.student_id)
    setError('')
    setRowErr(prev => { const n = { ...prev }; delete n[entry.student_id]; return n })
    try {
      const uid = (await supabase.auth.getUser()).data.user!.id
      let submissionId: string | undefined = entry.submission?.id

      // No submission row yet -- the pupil recited instead of uploading. Create
      // one so the mark has somewhere to live and flows on into the puntenlijst,
      // the weighted average and the rapport like any other homework score.
      // Migration 35 is what lets a teacher do this.
      if (!submissionId) {
        const { data: created, error: insErr } = await supabase
          .from('submissions')
          .upsert({ assignment_id: assignmentId, student_id: entry.student_id, status: 'graded' },
                  { onConflict: 'assignment_id,student_id' })
          .select('id')
          .single()
        if (insErr) throw insErr
        submissionId = created.id
      }

      const { error: fbErr } = await supabase.from('submission_feedback').upsert({
        ...(entry.submission?.submission_feedback?.[0]?.id
          ? { id: entry.submission.submission_feedback[0].id } : {}),
        submission_id: submissionId,
        teacher_id: uid,
        score: points,
        comment: fb.comment || null,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'submission_id' })
      if (fbErr) throw fbErr

      // Was ignored once: the feedback saved but the submission stayed
      // "submitted", so the teacher saw it as ungraded and the pupil never got
      // the badge.
      const { error: statusErr } = await supabase
        .from('submissions').update({ status: 'graded' }).eq('id', submissionId)
      if (statusErr) throw statusErr

      setSaved(prev => new Set(prev).add(entry.student_id))
      onGraded?.()
      if (firstScore) goToNext(entry.student_id)
    } catch (e: any) {
      // e.message is the raw English Postgres string; keep it in the console.
      console.error(e)
      // Next to the pupil, not at the top of the list where nobody looks.
      const refused = e?.code === '42501' || /row-level security/i.test(e?.message ?? '')
      setRowErr(prev => ({ ...prev, [entry.student_id]: refused
        ? `Niet bewaard: je kan geen punten meer geven aan ${entry.first_name}. Meestal zit de leerling niet meer in deze klas. Vraag het bestuur om de klas na te kijken.`
        : 'Niet bewaard. Kijk of je internet hebt en probeer het opnieuw.' }))
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className="card p-6">
      {/* flex-wrap: on a phone the progress bar ran off the right edge and the
          whole page scrolled sideways (2026-11-01). It now takes its own line. */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 mb-5 pb-5 border-b border-border">
        <div className="text-center">
          <div className="text-2xl font-semibold text-primary-600">{graded.length}</div>
          <div className="text-xs text-gray-500">Beoordeeld</div>
        </div>
        <div className="text-center">
          <div className="text-2xl font-semibold text-amber-500">{Math.max(0, roster.length - graded.length)}</div>
          <div className="text-xs text-gray-500">Nog te beoordelen</div>
        </div>
        {viaApp && (
          <div className="text-center">
            <div className="text-2xl font-semibold text-gray-900">{handedIn.length}</div>
            <div className="text-xs text-gray-500">Ingediend</div>
          </div>
        )}
        <div className="basis-full sm:basis-auto sm:flex-1 sm:ml-4 min-w-0">
          <div className="flex justify-between text-xs text-gray-500 mb-1">
            <span>Beoordeeld</span>
            <span>{roster.length > 0 ? Math.round((graded.length / roster.length) * 100) : 0}%</span>
          </div>
          <div className="w-full bg-gray-200 rounded-full h-2">
            <div className="bg-primary-500 h-2 rounded-full transition-all"
              style={{ width: roster.length > 0 ? `${(graded.length / roster.length) * 100}%` : '0%' }} />
          </div>
        </div>
      </div>

      <h2 className="font-semibold text-gray-900 mb-1">Leerlingen ({roster.length})</h2>
      <p className="text-xs text-gray-500 mb-4">
        {perStudent
          ? 'Klik op een leerling om zijn opdracht aan te passen en punten te geven.'
          : anyTasks
            ? 'Klik op een leerling om zijn opdracht te zien en punten te geven.'
            : 'Klik op een leerling om punten te geven. Dat kan ook als hij niets heeft ingediend.'}
      </p>

      {/* Deze taak geldt voor de hele klas. Wie hier een opdracht per leerling
          wil, krijgt eerst voor IEDEREEN een rij -- anders verdwijnt de taak
          voor de rest van de klas (migratie 31). */}
      {!perStudent && roster.length > 0 && (
        <div className="mb-4 rounded-xl border border-border bg-gray-50 px-3.5 py-3">
          <div className="flex items-start gap-2.5 flex-wrap">
            <ListChecks size={15} className="text-gray-400 mt-0.5 shrink-0" />
            <div className="flex-1 min-w-[12rem]">
              <p className="text-sm text-gray-700">Deze taak geldt voor de hele klas.</p>
              <p className="text-xs text-gray-500 mt-0.5">
                Wil je elke leerling een eigen opdracht geven — bv. een andere soera per leerling —
                zet ze dan om. Iedereen blijft de taak zien; je kan daarna per leerling invullen.
              </p>
            </div>
            <button onClick={convertToPerStudent} disabled={converting}
              className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5 shrink-0">
              {converting ? <Loader2 size={12} className="animate-spin" /> : <ListChecks size={12} />}
              Opdracht per leerling
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p>
      )}

      {roster.length === 0 ? (
        <p className="text-sm text-gray-400 text-center py-6">Geen leerlingen in deze klas.</p>
      ) : (
        <div className="space-y-2">
          {roster.map(entry => {
            const sub     = entry.submission
            const isOpen  = expanded === entry.student_id
            const hasFb   = sub?.submission_feedback?.[0]
            const isSaved = saved.has(entry.student_id)
            const didHand = handedSomething(sub)

            return (
              <div key={entry.student_id} data-grade-row={entry.student_id} className="border border-border rounded-xl overflow-hidden scroll-mt-24">
                <div
                  className="flex items-center gap-3 px-4 py-3.5 cursor-pointer hover:bg-gray-50 transition-colors"
                  onClick={() => setExpanded(isOpen ? null : entry.student_id)}
                >
                  <div className="w-8 h-8 bg-primary-100 text-primary-700 rounded-full flex items-center justify-center text-xs font-semibold flex-shrink-0">
                    {entry.first_name?.[0]}{entry.last_name?.[0]}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-sm text-gray-800">
                      {entry.first_name} {entry.last_name}
                    </div>
                    {/* The task on the collapsed row too: a teacher going down
                        the class one by one should not have to open each pupil. */}
                    {entry.task_text
                      ? <div className="text-xs text-gray-600 truncate">{entry.task_text}</div>
                      : viaApp && <div className="text-xs text-gray-400">
                          {didHand ? formatDateTime(sub.submitted_at) : 'Niets ingediend'}
                        </div>}
                    {leftClass.has(entry.student_id) && (
                      <span className="badge mt-1 bg-amber-100 text-amber-800 inline-flex items-center gap-1"><UserX size={11} /> Niet meer in deze klas</span>
                    )}
                  </div>
                  {viaApp && (didHand
                    ? sub.is_late
                      // Set by the database when the pupil handed in after the deadline (mig 43).
                      ? <span className="badge bg-red-100 text-red-700">Te laat ingediend</span>
                      : <span className="badge bg-blue-50 text-blue-700">Ingediend</span>
                    : <span className="badge bg-gray-100 text-gray-500">Niets ingediend</span>)}
                  {hasFb?.score != null && (
                    <span className="text-xs bg-primary-100 text-primary-700 px-2 py-0.5 rounded-full font-medium">
                      {hasFb.score}{maxScore ? `/${maxScore}` : ''} pt
                    </span>
                  )}
                  {isOpen ? <ChevronUp size={15} className="text-gray-400" /> : <ChevronDown size={15} className="text-gray-400" />}
                </div>

                {isOpen && (
                  <div className="px-4 pb-4 border-t border-border bg-gray-50/50">
                    {perStudent ? (
                      <div className="mt-4 rounded-xl border border-primary-200 bg-primary-50 p-3.5">
                        <label htmlFor={`taak-${entry.student_id}`}
                          className="text-xs font-semibold uppercase tracking-wide text-primary-700">
                          Opdracht van deze leerling
                        </label>
                        <textarea
                          id={`taak-${entry.student_id}`}
                          rows={2}
                          value={taskValue(entry)}
                          onChange={e => {
                            const v = e.target.value
                            setTasks(prev => ({ ...prev, [entry.student_id]: v }))
                            setSavedTask(prev => { const n = new Set(prev); n.delete(entry.student_id); return n })
                          }}
                          placeholder="Bv. soera 78, vers 1-20"
                          className="input w-full resize-none mt-1.5 bg-white text-sm"
                        />
                        <button
                          onClick={() => saveTask(entry)}
                          disabled={savingTask === entry.student_id}
                          className={cn('btn-primary text-xs py-1.5 px-3 mt-2',
                            savedTask.has(entry.student_id) && 'bg-green-600 hover:bg-green-700')}
                        >
                          {savingTask === entry.student_id
                            ? <><Loader2 size={12} className="animate-spin" /> Opslaan…</>
                            : savedTask.has(entry.student_id)
                              ? <><CheckCircle2 size={12} /> Opgeslagen!</>
                              : <><Pencil size={12} /> Opdracht opslaan</>}
                        </button>
                      </div>
                    ) : entry.task_text ? (
                      <div className="mt-4 rounded-xl border border-primary-200 bg-primary-50 p-3.5">
                        <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">
                          Opdracht van deze leerling
                        </p>
                        <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-gray-800">
                          {entry.task_text}
                        </p>
                      </div>
                    ) : null}

                    {sub?.text_content && (
                      <div className="mt-4">
                        <p className="text-xs font-medium text-gray-500 mb-1.5">Ingediende tekst</p>
                        <div className="p-3.5 bg-white border border-border rounded-xl text-sm text-gray-700 whitespace-pre-wrap">
                          {sub.text_content}
                        </div>
                      </div>
                    )}

                    {sub?.submission_files?.length > 0 && (
                      <div className="mt-4">
                        <p className="text-xs font-medium text-gray-500 mb-1.5">Bestanden ({sub.submission_files.length})</p>
                        <div className="space-y-2">
                          {sub.submission_files.map((f: any) => (
                            <SignedFileLink key={f.id} bucket="submission-files" path={f.file_url}
                              className="flex items-center gap-3 p-3 bg-white border border-border rounded-xl hover:border-primary-200 transition-colors group">
                              <span className="text-base">{getFileIcon(f.file_type)}</span>
                              <div className="flex-1 min-w-0">
                                <div className="text-sm font-medium text-gray-800 truncate">{f.file_name}</div>
                                {f.file_size && <div className="text-xs text-gray-400">{formatFileSize(f.file_size)}</div>}
                              </div>
                              <Download size={14} className="text-primary-600 group-hover:text-primary-700" />
                            </SignedFileLink>
                          ))}
                        </div>
                      </div>
                    )}

                    {leftClass.has(entry.student_id) ? (
                    <div className="mt-4 p-4 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-900">
                      <p className="font-medium flex items-center gap-1.5"><UserX size={14} /> {entry.first_name} zit niet meer in deze klas</p>
                      <p className="mt-1 text-amber-800">
                        Daarom kan je hier geen punten meer geven. Hoort {entry.first_name} nog in deze klas? Vraag het bestuur
                        om de leerling terug toe te voegen. Heeft de leerling misschien twee accounts? Laat het bestuur dan
                        nakijken met welk account hij of zij inlogt.
                      </p>
                    </div>
                    ) : (
                    <div className="mt-4 p-4 bg-white border border-border rounded-xl">
                      <p className="text-xs font-medium text-gray-700 mb-3 flex items-center gap-1.5">
                        <MessageSquare size={13} /> Punten en feedback
                      </p>
                      {/* Without a maximum the points are saved but count nowhere
                          (lib/grading skips them): found running the Hulp guide,
                          2026-11-01. Say so where the points are typed in. */}
                      {!maxScore && (
                        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 mb-3">
                          Dit huiswerk heeft geen max punten. De punten worden bewaard, maar tellen niet mee in
                          het gemiddelde en het rapport. Vul Max punten in via Bewerken.
                        </p>
                      )}

                      <div className="grid grid-cols-3 gap-3 mb-3">
                        <div className="col-span-1">
                          <label className="label text-xs">
                            {maxScore ? `Punten (max ${maxScore})` : 'Punten'}
                          </label>
                          <input
                            type="text" inputMode="decimal" data-score
                            value={feedbacks[entry.student_id]?.score !== undefined
                              ? feedbacks[entry.student_id].score
                              : String(hasFb?.score ?? '')}
                            onChange={e => setFeedbacks(prev => ({
                              ...prev, [entry.student_id]: { ...getFb(entry.student_id), score: e.target.value } }))}
                            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (getFb(entry.student_id).score !== '') saveFeedback(entry) } }}
                            enterKeyHint="next"
                            placeholder="0"
                            className="input"
                          />
                        </div>
                        <div className="col-span-2">
                          <label className="label text-xs">Commentaar</label>
                          <textarea
                            rows={2}
                            value={feedbacks[entry.student_id]?.comment !== undefined
                              ? feedbacks[entry.student_id].comment
                              : (hasFb?.comment ?? '')}
                            onChange={e => setFeedbacks(prev => ({
                              ...prev, [entry.student_id]: { ...getFb(entry.student_id), comment: e.target.value } }))}
                            placeholder="Optioneel commentaar voor de leerling…"
                            className="input resize-none"
                          />
                        </div>
                      </div>

                      <button
                        onClick={() => saveFeedback(entry)}
                        disabled={saving === entry.student_id}
                        className={cn('btn-primary text-xs py-2 px-4', isSaved && 'bg-green-600 hover:bg-green-700')}
                      >
                        {saving === entry.student_id
                          ? <><Loader2 size={13} className="animate-spin" /> Opslaan…</>
                          : isSaved
                            ? <><CheckCircle2 size={13} /> Opgeslagen!</>
                            : <><Star size={13} /> Punten opslaan</>
                        }
                      </button>
                      {roster.length > 1 && (
                        <span className="ml-3 hidden text-xs text-gray-400 sm:inline">
                          Of druk op Enter. Daarna gaat het verder naar de volgende leerling zonder punten.
                        </span>
                      )}
                      {rowErr[entry.student_id] && (
                        <p role="alert" className="mt-2.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{rowErr[entry.student_id]}</p>
                      )}
                    </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
