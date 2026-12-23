'use client'

import { ask } from '@/lib/ask'
import { useEffect, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { getSupabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import { ScrollX } from '@/components/ui/ScrollX'
import { ArrowLeft, GraduationCap, Plus, X, Check, Pencil, Loader2, SlidersHorizontal, Target } from 'lucide-react'
import { format } from 'date-fns'
import Link from 'next/link'
import StudentScores from '@/components/features/scores/StudentScores'
import { computeResult, type GradeCategory } from '@/lib/grading'
import { semester2Start } from '@/lib/rapport'
import { currentSemester } from '@/lib/semester'

/** Key of a beoordeling in catScoreMap: one per part and semester (migration 65). */
const catKey = (categoryId: string, semester: number) => `${categoryId}:${semester}`

// Route entry: students get the read-only self-scoped view; staff get the full
// editable gradebook below.
export default function ScoresPage() {
  const { profile, loading } = useProfile()
  if (loading) return <PageLoader />
  if (profile?.role === 'student') return <StudentScores />
  return <StaffScoresPage />
}

function StaffScoresPage() {
  const { klasId } = useParams()
  const { profile, loading: profileLoading } = useProfile()
  const router = useRouter()

  const [klas, setKlas]               = useState<any>(null)
  const [students, setStudents]       = useState<any[]>([])
  const [assignments, setAssignments] = useState<any[]>([])
  const [scoreMap, setScoreMap]       = useState<Record<string, Record<string, { status: string; score: number | null }>>>({})
  const [examScores, setExamScores]   = useState<any[]>([])
  const [loading, setLoading]         = useState(true)
  const [loadErr, setLoadErr]         = useState<unknown>(null)

  // Manual test columns (in-class tests / offline homework — migration 16)
  const [tests, setTests]             = useState<any[]>([])
  const [testScoreMap, setTestScoreMap] = useState<Record<string, Record<string, { id: string; score: number }>>>({})
  const [showNewTest, setShowNewTest] = useState(false)
  const [newTest, setNewTest]         = useState({ title: '', max_score: '20', test_date: new Date().toISOString().slice(0, 10) })
  const [creatingTest, setCreatingTest] = useState(false)
  const [editingTestCell, setEditingTestCell] = useState<{ studentId: string; testId: string } | null>(null)
  const [editTestScore, setEditTestScore]     = useState('')

  // Handmatige beoordelingen (migration 34): the categories a class grades by
  // judgement rather than by points -- progressie, tajweed, inzet.
  // Doelen per leerling (migratie 38): waar begon hij, waar moet hij naartoe,
  // waar staat hij nu. Alleen het actieve doel wordt getoond.
  const [goals, setGoals]               = useState<Record<string, any>>({})
  const [savingGoal, setSavingGoal]     = useState<string | null>(null)
  const [allCats, setAllCats]           = useState<GradeCategory[]>([])
  const [manualCats, setManualCats]     = useState<any[]>([])
  const [catScoreMap, setCatScoreMap]   = useState<Record<string, Record<string, { score: number; max_score: number }>>>({})
  const [catSem, setCatSem]             = useState<1 | 2>(1)
  const [savingCat, setSavingCat]       = useState<string | null>(null)

  // Inline edit state for exam card
  const [editingCell, setEditingCell] = useState<{ studentId: string; semester: 1 | 2 } | null>(null)
  const [editScore, setEditScore]     = useState('')
  const [editMaxScore, setEditMaxScore] = useState('20')
  const [savingCell, setSavingCell]   = useState(false)
  // Set right after an exam mark is saved in a class whose weighting has no
  // Examen part: the mark is stored but counts nowhere, so ask once whether it
  // should. "Nee" is remembered per class in this browser so it doesn't nag.
  const [askExamCounts, setAskExamCounts] = useState(false)
  // Surfaces failed/invalid score writes. Before this, every write path here
  // closed its cell regardless of the result, so a refused save looked identical
  // to a successful one until the page was reloaded.
  const [saveErr, setSaveErr]         = useState('')
  const scoreInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!profile || !klasId) return
    if (!['teacher', 'admin', 'super_admin'].includes(profile.role)) {
      router.push('/klassen')
      return
    }
    loadData()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [profile, klasId])

  // Focus score input when edit cell opens
  useEffect(() => {
    if (editingCell) scoreInputRef.current?.focus()
  }, [editingCell])

  async function loadData() {
    const supabase = getSupabase()
    setLoading(true)
    setLoadErr(null)

    const [{ data: k, error: kErr }, { data: studentRows, error: sErr }, { data: a, error: aErr }, { data: exams, error: eErr }] = await Promise.all([
      supabase.from('classes').select('id, name, color, school_year_id').eq('id', klasId).single(),
      supabase.from('class_students')
        .select('profiles!class_students_student_id_fkey(id, first_name, last_name)')
        .eq('class_id', klasId),
      supabase.from('assignments')
        .select('id, title, max_score')
        .eq('class_id', klasId)
        .eq('is_published', true)
        .order('due_date', { ascending: true }),
      supabase.from('exam_scores')
        .select('*')
        .eq('class_id', klasId),
    ])

    const firstErr = kErr || sErr || aErr || eErr
    if (firstErr) { console.error(firstErr); setLoadErr(firstErr); setLoading(false); return }

    const studentList = studentRows?.map((r: any) => r.profiles).filter(Boolean) ?? []
    studentList.sort((a: any, b: any) => a.last_name.localeCompare(b.last_name))
    const assignmentList = a ?? []

    setKlas(k)
    setStudents(studentList)
    setAssignments(assignmentList)
    setExamScores(exams ?? [])

    const { data: catRows, error: catRowsErr } = await supabase
      .from('grade_categories').select('id, name, source, weight, sort_order')
      .eq('class_id', klasId).order('sort_order')
    if (catRowsErr) { console.error(catRowsErr); setLoadErr(catRowsErr); setLoading(false); return }
    const cats = (catRows ?? []).map((c: any) => ({ ...c, weight: Number(c.weight) }))
    setAllCats(cats)
    const manual = cats.filter((c: any) => c.source === 'handmatig')
    setManualCats(manual)
    if (manual.length) {
      try { setCatSem(currentSemester(await semester2Start(k!.school_year_id))) }
      catch (e) { console.error(e); setLoadErr(e); setLoading(false); return }
      const { data: cs, error: csErr } = await supabase
        .from('category_scores').select('category_id, student_id, semester, score, max_score')
        .in('category_id', manual.map((c: any) => c.id))
      if (csErr) { console.error(csErr); setLoadErr(csErr); setLoading(false); return }
      const cm: Record<string, Record<string, { score: number; max_score: number }>> = {}
      cs?.forEach((r: any) => {
        if (!cm[r.student_id]) cm[r.student_id] = {}
        cm[r.student_id][catKey(r.category_id, r.semester)] = { score: Number(r.score), max_score: Number(r.max_score) }
      })
      setCatScoreMap(cm)
    } else {
      setCatScoreMap({})
    }

    const { data: goalRows, error: goalRowsErr } = await supabase
      .from('student_goals')
      .select('id, student_id, start_point, target_point, current_point, progress, status')
      .eq('class_id', klasId).eq('status', 'actief')
    if (goalRowsErr) { console.error(goalRowsErr); setLoadErr(goalRowsErr); setLoading(false); return }
    const gm: Record<string, any> = {}
    goalRows?.forEach((g: any) => { gm[g.student_id] = g })
    setGoals(gm)

    const { data: testRows, error: testRowsErr } = await supabase
      .from('class_tests').select('*')
      .eq('class_id', klasId)
      .order('test_date', { ascending: true })
    if (testRowsErr) { console.error(testRowsErr); setLoadErr(testRowsErr); setLoading(false); return }
    setTests(testRows ?? [])
    if (testRows?.length) {
      const { data: ts, error: tsErr } = await supabase
        .from('test_scores').select('id, test_id, student_id, score')
        .in('test_id', testRows.map((t: any) => t.id))
      if (tsErr) { console.error(tsErr); setLoadErr(tsErr); setLoading(false); return }
      const m: Record<string, Record<string, { id: string; score: number }>> = {}
      ts?.forEach((r: any) => {
        if (!m[r.student_id]) m[r.student_id] = {}
        m[r.student_id][r.test_id] = { id: r.id, score: Number(r.score) }
      })
      setTestScoreMap(m)
    }

    if (studentList.length && assignmentList.length) {
      const { data: subs, error: subsErr } = await supabase
        .from('submissions')
        .select('id, student_id, assignment_id, status')
        .in('assignment_id', assignmentList.map((x: any) => x.id))
      if (subsErr) { console.error(subsErr); setLoadErr(subsErr); setLoading(false); return }

      // The ids go into the URL, and somewhere between 300 and 400 of them the
      // request is refused outright (measured 2026-10-22). Without the chunks
      // and the error check, a busy class would show every grade as empty.
      const subIds = subs?.map((s: any) => s.id) ?? []
      const feedbacks: any[] = []
      for (let i = 0; i < subIds.length; i += 200) {
        const { data, error: fbErr } = await supabase
          .from('submission_feedback').select('submission_id, score')
          .in('submission_id', subIds.slice(i, i + 200))
        if (fbErr) { console.error(fbErr); setLoadErr(fbErr); setLoading(false); return }
        feedbacks.push(...(data ?? []))
      }

      const fbMap: Record<string, number | null> = {}
      feedbacks?.forEach((f: any) => { fbMap[f.submission_id] = f.score ?? null })

      const map: Record<string, Record<string, { status: string; score: number | null }>> = {}
      subs?.forEach((s: any) => {
        if (!map[s.student_id]) map[s.student_id] = {}
        map[s.student_id][s.assignment_id] = {
          status: s.status,
          score:  fbMap[s.id] ?? null,
        }
      })
      setScoreMap(map)
    }

    setLoading(false)
  }

  if (profileLoading || loading) return <PageLoader />
  if (loadErr) return (
    <div className="animate-slide-up">
      <div className="mb-6">
        <Link href={`/klassen/${klasId}`} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4 transition-colors">
          <ArrowLeft size={15}/> Terug naar klas
        </Link>
      </div>
      <LoadError error={loadErr} onRetry={loadData} retrying={loading} />
    </div>
  )
  if (!klas) return null

  // ── helpers ──────────────────────────────────────────────────────────

  // The Gem. column, the pupil's own "Mijn punten" and the rapport all run
  // through lib/grading, so a class with a weighting can never show a teacher
  // one number here and a different one on the report card.
  function studentAvg(studentId: string): number | null {
    let hwEarned = 0, hwMax = 0
    for (const a of assignments) {
      const score = scoreMap[studentId]?.[a.id]?.score
      if (score === null || score === undefined || !a.max_score) continue
      hwEarned += score
      hwMax    += a.max_score
    }
    let tEarned = 0, tMax = 0
    for (const t of tests) {
      const ts = testScoreMap[studentId]?.[t.id]
      if (!ts || !t.max_score) continue
      tEarned += ts.score
      tMax    += Number(t.max_score)
    }
    // Both semesters pooled: this column is the year so far, where a rapport
    // line is one semester.
    let eEarned = 0, eMax = 0
    for (const ex of examScores) {
      if (ex.student_id !== studentId || !ex.max_score) continue
      eEarned += Number(ex.score)
      eMax    += Number(ex.max_score)
    }
    const handmatig: Record<string, { earned: number; max: number }> = {}
    for (const c of manualCats) {
      for (const sem of [1, 2]) {
        const cs = catScoreMap[studentId]?.[catKey(c.id, sem)]
        if (!cs) continue
        const sofar = handmatig[c.id] ?? { earned: 0, max: 0 }
        handmatig[c.id] = { earned: sofar.earned + cs.score, max: sofar.max + cs.max_score }
      }
    }
    return computeResult(allCats, {
      huiswerk: { earned: hwEarned, max: hwMax },
      toetsen:  { earned: tEarned,  max: tMax },
      examen:   { earned: eEarned,  max: eMax },
      handmatig,
    }).result
  }

  // One active goal per pupil per class. No unique constraint in the database
  // (a finished goal stays as history), so insert the first time and update
  // after that, keyed by what we loaded.
  async function saveGoal(studentId: string, field: string, raw: string) {
    const existing = goals[studentId]
    const value = raw.trim()
    let patch: any = { [field]: value === '' ? null : value }
    if (field === 'progress') {
      const n = value === '' ? null : parseInt(value, 10)
      if (n !== null && (isNaN(n) || n < 0 || n > 100)) {
        setSaveErr('Voortgang moet een getal tussen 0 en 100 zijn.')
        return
      }
      patch = { progress: n }
    }
    setSaveErr('')
    setSavingGoal(`${studentId}:${field}`)
    const supabase = getSupabase()
    if (existing) {
      const { error } = await supabase.from('student_goals').update(patch).eq('id', existing.id)
      if (error) { console.error(error); setSaveErr('Opslaan van het doel is mislukt.') }
      else setGoals(prev => ({ ...prev, [studentId]: { ...prev[studentId], ...patch } }))
    } else {
      const { data, error } = await supabase.from('student_goals').insert({
        tenant_id: profile!.tenant_id, class_id: klasId as string, student_id: studentId,
        created_by: profile!.id, status: 'actief', ...patch,
      }).select().single()
      if (error) { console.error(error); setSaveErr('Opslaan van het doel is mislukt.') }
      else setGoals(prev => ({ ...prev, [studentId]: data }))
    }
    setSavingGoal(null)
  }

  function testAvg(testId: string) {
    const scores = students
      .map((s: any) => testScoreMap[s.id]?.[testId]?.score)
      .filter((s): s is number => s !== null && s !== undefined)
    if (!scores.length) return null
    return scores.reduce((a, b) => a + b, 0) / scores.length
  }

  async function createTest() {
    const max = parseFloat(newTest.max_score)
    if (!newTest.title.trim() || isNaN(max) || max <= 0) return
    setCreatingTest(true)
    const { data, error } = await getSupabase().from('class_tests').insert({
      class_id: klasId as string,
      title: newTest.title.trim(),
      max_score: max,
      test_date: newTest.test_date,
      created_by: profile!.id,
    }).select().single()
    if (error || !data) {
      console.error(error)
      setSaveErr('Toets kon niet worden aangemaakt. Probeer het opnieuw.')
      setCreatingTest(false)
      return
    }
    setSaveErr('')
    setTests(prev => [...prev, data].sort((a, b) => a.test_date.localeCompare(b.test_date)))
    setNewTest({ title: '', max_score: '20', test_date: format(new Date(), 'yyyy-MM-dd') })
    setShowNewTest(false)
    setCreatingTest(false)
  }

  async function deleteTest(testId: string) {
    if (!await ask('Toets en alle scores verwijderen?')) return
    const { error } = await getSupabase().from('class_tests').delete().eq('id', testId)
    if (error) {
      console.error(error)
      setSaveErr('Toets verwijderen mislukt.')
      return
    }
    setSaveErr('')
    setTests(prev => prev.filter(t => t.id !== testId))
  }

  async function saveTestScore(studentId: string, test: any) {
    const score = parseFloat(editTestScore)
    // Was a bare `return` with no feedback: an out-of-range or non-numeric entry
    // just closed the cell and the teacher never learned why nothing changed.
    if (isNaN(score) || score < 0 || score > Number(test.max_score)) {
      setSaveErr(`Geef een score tussen 0 en ${test.max_score}.`)
      return
    }
    const { data, error } = await getSupabase().from('test_scores').upsert(
      { test_id: test.id, student_id: studentId, score },
      { onConflict: 'test_id,student_id' }
    ).select().single()
    // setEditingTestCell(null) used to run unconditionally, so on a DB error the
    // cell closed showing the OLD value as though the new one had been saved.
    if (error || !data) {
      console.error(error)
      setSaveErr('Score kon niet worden opgeslagen. Probeer het opnieuw.')
      return
    }
    setSaveErr('')
    setTestScoreMap(prev => ({
      ...prev,
      [studentId]: { ...(prev[studentId] ?? {}), [test.id]: { id: data.id, score: Number(data.score) } },
    }))
    setEditingTestCell(null)
  }

  async function deleteTestScore(studentId: string, testId: string) {
    const existing = testScoreMap[studentId]?.[testId]
    if (!existing) return
    const { error } = await getSupabase().from('test_scores').delete().eq('id', existing.id)
    if (error) {
      console.error(error)
      setSaveErr('Score verwijderen mislukt.')
      return
    }
    setSaveErr('')
    setTestScoreMap(prev => {
      const mine = { ...(prev[studentId] ?? {}) }
      delete mine[testId]
      return { ...prev, [studentId]: mine }
    })
  }

  function assignmentAvg(assignmentId: string) {
    const scores = students
      .map((s: any) => scoreMap[s.id]?.[assignmentId]?.score)
      .filter((s): s is number => s !== null && s !== undefined)
    if (!scores.length) return null
    return scores.reduce((a, b) => a + b, 0) / scores.length
  }

  function fmt(n: number | null, max?: number | null) {
    if (n === null) return null
    return max ? `${Math.round(n * 10) / 10}/${max}` : `${Math.round(n * 10) / 10}`
  }

  function scoreColor(score: number | null, max: number | null) {
    if (score === null || !max) return ''
    const pct = score / max
    if (pct >= 0.7) return 'bg-green-100 text-green-700'
    if (pct >= 0.5) return 'bg-amber-100 text-amber-700'
    return 'bg-red-100 text-red-700'
  }

  // One mark per pupil per category. Blank clears it, which matters: a category
  // with no mark is skipped and its weight redistributed, so "leeg" is a real
  // state and not the same as a zero.
  async function saveCategoryScore(studentId: string, cat: any, semester: 1 | 2, raw: string) {
    const mapKey = catKey(cat.id, semester)
    const key = `${studentId}:${mapKey}`
    const max = catScoreMap[studentId]?.[mapKey]?.max_score ?? 10
    setSavingCat(key); setSaveErr(null)

    if (raw.trim() === '') {
      const { error } = await getSupabase().from('category_scores')
        .delete().eq('category_id', cat.id).eq('student_id', studentId).eq('semester', semester)
      setSavingCat(null)
      if (error) { setSaveErr('Beoordeling verwijderen mislukt.'); return }
      setCatScoreMap(prev => {
        const next = { ...prev, [studentId]: { ...(prev[studentId] ?? {}) } }
        delete next[studentId][mapKey]
        return next
      })
      return
    }

    const score = Number(raw.replace(',', '.'))
    if (!Number.isFinite(score) || score < 0 || score > max) {
      setSavingCat(null)
      setSaveErr(`Geef een cijfer tussen 0 en ${max}.`)
      return
    }
    const { error } = await getSupabase().from('category_scores').upsert(
      { category_id: cat.id, student_id: studentId, semester, score, max_score: max },
      { onConflict: 'category_id,student_id,semester' },
    )
    setSavingCat(null)
    if (error) { setSaveErr('Beoordeling opslaan mislukt.'); return }
    setCatScoreMap(prev => ({
      ...prev, [studentId]: { ...(prev[studentId] ?? {}), [mapKey]: { score, max_score: max } },
    }))
  }

  function getExam(studentId: string, semester: 1 | 2) {
    return examScores.find(e => e.student_id === studentId && e.semester === semester) ?? null
  }

  function openEdit(studentId: string, semester: 1 | 2, existing?: any) {
    setEditingCell({ studentId, semester })
    setEditScore(existing ? String(existing.score) : '')
    setEditMaxScore(existing ? String(existing.max_score) : '20')
  }

  async function saveExamScore(studentId: string, semester: 1 | 2) {
    const score    = parseFloat(editScore)
    const maxScore = parseFloat(editMaxScore)
    if (isNaN(score) || isNaN(maxScore) || maxScore <= 0 || score < 0 || score > maxScore) {
      setSaveErr('Geef een geldige score (0 t/m het maximum).')
      return
    }
    setSavingCell(true)
    const { data, error } = await getSupabase()
      .from('exam_scores')
      .upsert(
        { class_id: klasId as string, student_id: studentId, semester, score, max_score: maxScore },
        { onConflict: 'class_id,student_id,semester' }
      )
      .select()
      .single()
    setSavingCell(false)
    // Same pattern as saveTestScore: the cell used to close unconditionally, so
    // a refused write was indistinguishable from a successful one.
    if (error || !data) {
      console.error(error)
      setSaveErr('Punt kon niet worden opgeslagen. Probeer het opnieuw.')
      return
    }
    setSaveErr('')
    setExamScores(prev => [
      ...prev.filter(e => !(e.student_id === studentId && e.semester === semester)),
      data,
    ])
    setEditingCell(null)
    if (!allCats.some(c => c.source === 'examen') && !examDeclined()) setAskExamCounts(true)
  }

  const examDeclinedKey = `mc:exam-not-counted:${klasId}`
  function examDeclined() {
    try { return localStorage.getItem(examDeclinedKey) === '1' } catch { return false }
  }
  function declineExamCounts() {
    try { localStorage.setItem(examDeclinedKey, '1') } catch { /* private window: just ask again next time */ }
    setAskExamCounts(false)
  }

  async function deleteExamScore(studentId: string, semester: 1 | 2) {
    if (!await ask('Dit punt verwijderen?')) return
    const { error } = await getSupabase()
      .from('exam_scores')
      .delete()
      .eq('class_id', klasId as string)
      .eq('student_id', studentId)
      .eq('semester', semester)
    if (error) {
      console.error(error)
      setSaveErr('Punt verwijderen mislukt.')
      return
    }
    setSaveErr('')
    setExamScores(prev => prev.filter(e => !(e.student_id === studentId && e.semester === semester)))
  }

  // ── render ────────────────────────────────────────────────────────────

  return (
    <div className="animate-slide-up">
      <div className="mb-6">
        <Link href={`/klassen/${klasId}`}
          className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4 transition-colors">
          <ArrowLeft size={15}/> Terug naar klas
        </Link>
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl flex items-center justify-center text-white font-bold text-xl"
            style={{ backgroundColor: klas.color }}>
            {klas.name[0]}
          </div>
          <div>
            <h1 className="page-title">{klas.name} — Puntenlijst</h1>
            <p className="page-subtitle">{students.length} leerlingen · {assignments.length} opdrachten</p>
          </div>
        </div>
      </div>

      {saveErr && (
        <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-start justify-between gap-3">
          <span>{saveErr}</span>
          <button onClick={() => setSaveErr('')} aria-label="Melding sluiten" className="text-red-400 hover:text-red-600 flex-shrink-0">
            <X size={15} />
          </button>
        </div>
      )}

      {/* ── Add manual test column (in-class test / offline homework) ── */}
      {students.length > 0 && (
        <div className="mb-4">
          {showNewTest ? (
            <div className="card p-4 flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[180px]">
                <label className="label">Titel</label>
                <input type="text" value={newTest.title}
                  onChange={e => setNewTest(p => ({ ...p, title: e.target.value }))}
                  placeholder="Bv. Toets hoofdstuk 3 / Huiswerk week 12" className="input" />
              </div>
              <div className="w-24">
                <label className="label">Max</label>
                <input type="number" min="1" value={newTest.max_score}
                  onChange={e => setNewTest(p => ({ ...p, max_score: e.target.value }))} className="input" />
              </div>
              <div className="w-40">
                <label className="label">Datum</label>
                <input type="date" value={newTest.test_date}
                  onChange={e => setNewTest(p => ({ ...p, test_date: e.target.value }))} className="input" />
              </div>
              <div className="flex gap-2">
                <button onClick={createTest} disabled={creatingTest || !newTest.title.trim()}
                  className="btn-primary text-sm flex items-center gap-1.5">
                  {creatingTest ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Toevoegen
                </button>
                <button onClick={() => setShowNewTest(false)} className="btn-secondary text-sm">Annuleren</button>
              </div>
            </div>
          ) : (
            <button onClick={() => setShowNewTest(true)}
              className="btn-secondary text-sm flex items-center gap-1.5">
              <Plus size={14} /> Toets of mondelinge opdracht toevoegen
            </button>
          )}
        </div>
      )}

      {/* ── Homework grades grid ─────────────────────────────────────── */}
      {(assignments.length === 0 && tests.length === 0) || students.length === 0 ? (
        <div className="card p-8 text-center text-sm">
          {students.length === 0 ? (
            <span className="text-gray-400">Nog geen leerlingen ingeschreven.</span>
          ) : (
            <>
              <p className="text-gray-500">Nog geen opdrachten of toetsen voor deze klas.</p>
              {/* Zonder deze zin is dit een doodlopend scherm: je ziet een lege
                  tabel en niets vertelt je dat je eerst zelf een kolom maakt. */}
              <p className="text-gray-400 mt-1">
                Maak hierboven een toets of mondelinge opdracht aan om punten te kunnen invullen.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <ScrollX scrollToEndKey={tests.length}>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-gray-50/60">
                  <th className="text-left px-4 py-3 font-medium text-gray-600 min-w-[160px] sticky left-0 bg-gray-50 z-10">
                    Leerling
                  </th>
                  {assignments.map((a: any) => (
                    <th key={a.id} className="px-3 py-3 font-medium text-gray-600 text-center min-w-[120px]">
                      <Link href={`/huiswerk/${a.id}`}
                        className="hover:text-primary-600 transition-colors line-clamp-2 block text-xs leading-snug">
                        {a.title}
                      </Link>
                      {a.max_score && (
                        <span className="text-xs font-normal text-gray-400">/{a.max_score}</span>
                      )}
                    </th>
                  ))}
                  {tests.map((t: any) => (
                    <th key={t.id} className="px-3 py-3 font-medium text-gray-600 text-center min-w-[120px] bg-amber-50/50">
                      <span className="line-clamp-2 block text-xs leading-snug" title={t.test_date}>{t.title}</span>
                      <span className="text-xs font-normal text-gray-400">/{t.max_score}</span>
                      <button onClick={() => deleteTest(t.id)}
                        className="block mx-auto mt-0.5 text-gray-300 hover:text-red-400 transition-colors"
                        title="Toets verwijderen">
                        <X size={11} />
                      </button>
                    </th>
                  ))}
                  <th className="px-4 py-3 font-medium text-gray-600 text-center min-w-[80px] border-l border-border"
                      title={allCats.length
                        ? 'Gewogen volgens de puntenverdeling van deze klas'
                        : 'Gemiddelde over huiswerk en toetsen'}>
                    Gem.
                    {allCats.length > 0 && (
                      <span className="block text-[10px] font-normal text-gray-400">gewogen</span>
                    )}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {students.map((s: any) => {
                  const avg = studentAvg(s.id)
                  return (
                    <tr key={s.id} className="hover:bg-gray-50/50 transition-colors">
                      <td className="px-4 py-3 sticky left-0 bg-white hover:bg-gray-50 z-10">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center text-xs font-medium flex-shrink-0">
                            {s.first_name[0]}{s.last_name[0]}
                          </div>
                          <span className="font-medium text-gray-800 truncate">{s.first_name} {s.last_name}</span>
                        </div>
                      </td>
                      {assignments.map((a: any) => {
                        const entry = scoreMap[s.id]?.[a.id]
                        if (!entry) {
                          return (
                            <td key={a.id} className="px-3 py-3 text-center">
                              <span className="text-gray-300 text-xs">—</span>
                            </td>
                          )
                        }
                        if (entry.score !== null) {
                          return (
                            <td key={a.id} className="px-3 py-3 text-center">
                              <span className={`inline-block px-2 py-0.5 rounded-lg text-xs font-medium ${scoreColor(entry.score, a.max_score)}`}>
                                {fmt(entry.score, a.max_score)}
                              </span>
                            </td>
                          )
                        }
                        return (
                          <td key={a.id} className="px-3 py-3 text-center">
                            <span className="inline-block px-2 py-0.5 rounded-lg text-xs bg-blue-50 text-blue-500">
                              Ingediend
                            </span>
                          </td>
                        )
                      })}
                      {tests.map((t: any) => {
                        const ts = testScoreMap[s.id]?.[t.id]
                        const isEditing = editingTestCell?.studentId === s.id && editingTestCell?.testId === t.id
                        return (
                          <td key={t.id} className="px-3 py-2 text-center bg-amber-50/30">
                            {isEditing ? (
                              <div className="flex items-center gap-1 justify-center">
                                <input
                                  type="number" autoFocus min="0" max={t.max_score}
                                  value={editTestScore}
                                  onChange={e => setEditTestScore(e.target.value)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') saveTestScore(s.id, t)
                                    if (e.key === 'Escape') setEditingTestCell(null)
                                  }}
                                  className="input w-16 text-center text-xs py-1"
                                  placeholder={`/${t.max_score}`}
                                />
                                <button onClick={() => saveTestScore(s.id, t)}
                                  className="text-green-600 hover:text-green-700 p-0.5" title="Opslaan (Enter)">
                                  <Check size={13} />
                                </button>
                                <button onClick={() => setEditingTestCell(null)}
                                  className="text-gray-400 hover:text-gray-600 p-0.5" title="Annuleren (Esc)">
                                  <X size={13} />
                                </button>
                              </div>
                            ) : ts ? (
                              <div className="flex items-center gap-1 justify-center group">
                                <span className={`inline-block px-2 py-0.5 rounded-lg text-xs font-medium ${scoreColor(ts.score, Number(t.max_score))}`}>
                                  {fmt(ts.score, Number(t.max_score))}
                                </span>
                                <button
                                  onClick={() => { setEditingTestCell({ studentId: s.id, testId: t.id }); setEditTestScore(String(ts.score)) }}
                                  className="text-gray-400 hover:text-gray-500 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 transition-opacity p-0.5"
                                  title="Bewerken">
                                  <Pencil size={11} />
                                </button>
                                <button onClick={() => deleteTestScore(s.id, t.id)}
                                  className="text-gray-400 hover:text-red-400 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 transition-opacity p-0.5"
                                  title="Verwijderen">
                                  <X size={11} />
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => { setEditingTestCell({ studentId: s.id, testId: t.id }); setEditTestScore('') }}
                                className="mx-auto flex h-8 w-14 items-center justify-center rounded-lg border border-dashed border-gray-300 text-gray-400 transition-colors hover:border-amber-400 hover:bg-amber-50 hover:text-amber-600"
                                title="Score invoeren"
                                aria-label={`Score invoeren voor ${s.first_name} ${s.last_name}`}>
                                <Plus size={13} />
                              </button>
                            )}
                          </td>
                        )
                      })}
                      <td className="px-4 py-3 text-center border-l border-border">
                        {avg !== null ? (
                          <span className="text-xs font-semibold text-gray-700">
                            {Math.round(avg * 10) / 10}%
                          </span>
                        ) : (
                          <span className="text-gray-300 text-xs">—</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-border bg-gray-50/60">
                  <td className="px-4 py-3 text-xs font-semibold text-gray-500 sticky left-0 bg-gray-50 z-10">
                    Klasgemiddelde
                  </td>
                  {assignments.map((a: any) => {
                    const avg = assignmentAvg(a.id)
                    return (
                      <td key={a.id} className="px-3 py-3 text-center">
                        {avg !== null ? (
                          <span className={`inline-block px-2 py-0.5 rounded-lg text-xs font-semibold ${scoreColor(avg, a.max_score)}`}>
                            {fmt(avg, a.max_score)}
                          </span>
                        ) : (
                          <span className="text-gray-300 text-xs">—</span>
                        )}
                      </td>
                    )
                  })}
                  {tests.map((t: any) => {
                    const avg = testAvg(t.id)
                    return (
                      <td key={t.id} className="px-3 py-3 text-center bg-amber-50/30">
                        {avg !== null ? (
                          <span className={`inline-block px-2 py-0.5 rounded-lg text-xs font-semibold ${scoreColor(avg, Number(t.max_score))}`}>
                            {fmt(avg, Number(t.max_score))}
                          </span>
                        ) : (
                          <span className="text-gray-300 text-xs">—</span>
                        )}
                      </td>
                    )
                  })}
                  <td className="px-4 py-3 border-l border-border"/>
                </tr>
              </tfoot>
            </table>
          </ScrollX>
        </div>
      )}

      {/* ── Beoordelingen card (handmatige categorieën uit de puntenverdeling) ── */}
      {students.length > 0 && manualCats.length > 0 && (
        <div className="card overflow-hidden mt-6">
          <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-border bg-primary-50/60">
            <SlidersHorizontal size={16} className="text-primary-600 flex-shrink-0"/>
            <h2 className="font-semibold text-sm text-gray-800">Beoordelingen</h2>
            <span className="text-xs text-gray-500 order-last w-full sm:order-none sm:w-auto sm:ml-1">
              Uit de puntenverdeling van deze klas. Leeg laten = telt nog niet mee.
            </span>
            <div role="radiogroup" aria-label="Semester van de beoordelingen" className="ml-auto flex flex-shrink-0 rounded-lg border border-border overflow-hidden bg-white">
              {([1, 2] as const).map(s => (
                <button key={s} role="radio" aria-checked={catSem === s} aria-label={`Semester ${s}`} onClick={() => setCatSem(s)}
                  className={`px-3 py-2 text-xs font-medium ${catSem === s ? 'bg-primary-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>
                  S{s}
                </button>
              ))}
            </div>
          </div>
          <ScrollX>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-gray-50/40">
                  <th className="text-left px-4 py-3 font-medium text-gray-600 min-w-[130px] sm:min-w-[160px] sticky left-0 bg-gray-50 z-10">Leerling</th>
                  {manualCats.map((c: any) => (
                    <th key={c.id} className="px-4 py-3 font-medium text-gray-600 text-center min-w-[120px]">
                      {c.name}
                      <span className="block text-[11px] font-normal text-gray-400">
                        op 10 · {Number(c.weight)}%
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {students.map((s: any) => (
                  <tr key={s.id} className="hover:bg-gray-50/50 transition-colors">
                    <td className="px-4 py-3 text-gray-800 sticky left-0 bg-white z-10">{s.first_name} {s.last_name}</td>
                    {manualCats.map((c: any) => {
                      const cur = catScoreMap[s.id]?.[catKey(c.id, catSem)]
                      const busy = savingCat === `${s.id}:${catKey(c.id, catSem)}`
                      return (
                        <td key={c.id} className="px-4 py-2 text-center">
                          <div className="inline-flex items-center gap-1">
                            <input
                              key={catSem} type="text" inputMode="decimal"
                              aria-label={`${c.name} van ${s.first_name} ${s.last_name}, semester ${catSem}`}
                              defaultValue={cur ? String(cur.score) : ''}
                              onBlur={e => {
                                const v = e.target.value
                                const same = cur ? String(cur.score) === v.trim() : v.trim() === ''
                                if (!same) saveCategoryScore(s.id, c, catSem, v)
                              }}
                              placeholder="—"
                              className="input text-sm w-16 text-center py-1"
                            />
                            {busy && <Loader2 size={12} className="animate-spin text-gray-400"/>}
                          </div>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollX>
        </div>
      )}

      {/* ── Doelen card (migratie 38) ────────────────────────────────── */}
      {students.length > 0 && (
        <div className="card overflow-hidden mt-6">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-border bg-blue-50/60">
            <Target size={16} className="text-blue-600"/>
            <h2 className="font-semibold text-sm text-gray-800">Doelen</h2>
            <span className="text-xs text-gray-400 ml-1">
              Waar begon de leerling, waar moet hij naartoe, waar staat hij nu. De leerling en zijn ouders zien dit.
            </span>
          </div>
          <ScrollX>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-gray-50/40">
                  <th className="text-left px-4 py-3 font-medium text-gray-600 min-w-[130px] sm:min-w-[160px] sticky left-0 bg-gray-50 z-10">Leerling</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-600 min-w-[140px]">Begonnen bij</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-600 min-w-[140px]">Doel</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-600 min-w-[140px]">Nu</th>
                  <th className="px-4 py-3 font-medium text-gray-600 text-center min-w-[110px]">
                    Voortgang
                    <span className="block text-[11px] font-normal text-gray-400">% · optioneel</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {students.map((s: any) => {
                  const g = goals[s.id]
                  const cell = (field: string, placeholder: string) => (
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          defaultValue={g?.[field] ?? ''}
                          onBlur={e => {
                            const v = e.target.value
                            if ((g?.[field] ?? '') !== v.trim()) saveGoal(s.id, field, v)
                          }}
                          placeholder={placeholder}
                          className="input text-sm w-full py-1"
                        />
                        {savingGoal === `${s.id}:${field}` && <Loader2 size={12} className="animate-spin text-gray-400"/>}
                      </div>
                    </td>
                  )
                  return (
                    <tr key={s.id} className="hover:bg-gray-50/50 transition-colors">
                      <td className="px-4 py-3 text-gray-800 sticky left-0 bg-white z-10">{s.first_name} {s.last_name}</td>
                      {cell('start_point', 'bv. soera 1')}
                      {cell('target_point', 'bv. soera 10')}
                      {cell('current_point', 'bv. soera 4')}
                      <td className="px-4 py-2 text-center">
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="text" inputMode="numeric"
                            defaultValue={g?.progress ?? ''}
                            onBlur={e => {
                              const v = e.target.value
                              if (String(g?.progress ?? '') !== v.trim()) saveGoal(s.id, 'progress', v)
                            }}
                            placeholder="—"
                            className="input text-sm w-16 text-center py-1"
                          />
                          {savingGoal === `${s.id}:progress` && <Loader2 size={12} className="animate-spin text-gray-400"/>}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </ScrollX>
        </div>
      )}

      {/* ── Examenresultaten card ────────────────────────────────────── */}
      {students.length > 0 && (
        <div className="card overflow-hidden mt-6">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-border bg-amber-50/60">
            <GraduationCap size={16} className="text-amber-600"/>
            <h2 className="font-semibold text-sm text-gray-800">Examenresultaten</h2>
            <span className="text-xs text-gray-400 ml-1">Klik op <Plus size={11} className="inline"/> om een score in te voeren</span>
          </div>
          {/* Without an Examen part in the weighting, lib/grading leaves the exam
              out of Gem. and the rapport. Say so where the exam is typed in. */}
          {askExamCounts && !allCats.some(c => c.source === 'examen') && (
            <div role="alert" className="px-4 py-3 bg-amber-100 border-b border-amber-200 text-sm text-amber-900">
              <p className="font-medium">Het punt is opgeslagen, maar telt niet mee in het rapport.</p>
              <p className="text-xs mt-0.5 mb-2.5">
                Deze klas heeft geen onderdeel Examen in de puntenverdeling. Wil je dat het examen meetelt?
                Je ziet de nieuwe verdeling eerst, en niets verandert voor je op Opslaan klikt.
              </p>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => router.push(`/klassen/${klasId}/puntenverdeling?examen=1`)}
                  className="btn-primary text-xs py-1.5 px-3">
                  Ja, laat het examen meetellen
                </button>
                <button onClick={declineExamCounts} className="btn-secondary text-xs py-1.5 px-3">
                  Nee, niet meetellen
                </button>
              </div>
            </div>
          )}
          {!askExamCounts && !allCats.some(c => c.source === 'examen') && (
            <p className="px-4 py-2 text-xs text-amber-800 bg-amber-50 border-b border-amber-100">
              Het examen telt nu <strong>niet</strong> mee in het gemiddelde en het rapport, want de
              puntenverdeling van deze klas heeft geen onderdeel Examen.{' '}
              <Link href={`/klassen/${klasId}/puntenverdeling`} className="underline font-medium">
                Puntenverdeling instellen
              </Link>
              {' · '}
              <Link href="/hulp#examen" className="underline">Uitleg</Link>
            </p>
          )}
          <ScrollX>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-gray-50/40">
                  <th className="text-left px-4 py-3 font-medium text-gray-600 min-w-[130px] sm:min-w-[160px] sticky left-0 bg-gray-50 z-10">Leerling</th>
                  <th className="px-6 py-3 font-medium text-gray-600 text-center min-w-[160px]">Examen S1</th>
                  <th className="px-6 py-3 font-medium text-gray-600 text-center min-w-[160px]">Examen S2</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {students.map((s: any) => (
                  <tr key={s.id} className="hover:bg-gray-50/50 transition-colors">
                    {/* Sticky, like the points table: swiped to Examen S2 on a phone,
                        the names scrolled away and left rows of "+" (2026-11-01). */}
                    <td className="px-4 py-3 sticky left-0 bg-white z-10">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center text-xs font-medium flex-shrink-0">
                          {s.first_name[0]}{s.last_name[0]}
                        </div>
                        <span className="font-medium text-gray-800">{s.first_name} {s.last_name}</span>
                      </div>
                    </td>

                    {([1, 2] as const).map(sem => {
                      const exam      = getExam(s.id, sem)
                      const isEditing = editingCell?.studentId === s.id && editingCell?.semester === sem

                      return (
                        <td key={sem} className="px-4 py-2 text-center">
                          {isEditing ? (
                            /* ── inline edit ── */
                            <div className="flex items-center gap-1 justify-center">
                              <input
                                ref={scoreInputRef}
                                type="number"
                                value={editScore}
                                onChange={e => setEditScore(e.target.value)}
                                onKeyDown={e => { if (e.key === 'Enter') saveExamScore(s.id, sem); if (e.key === 'Escape') setEditingCell(null) }}
                                className="input w-16 text-center text-xs py-1"
                                placeholder="Score"
                                min="0"
                              />
                              <span className="text-gray-400 text-xs">/</span>
                              <input
                                type="number"
                                value={editMaxScore}
                                onChange={e => setEditMaxScore(e.target.value)}
                                onKeyDown={e => { if (e.key === 'Enter') saveExamScore(s.id, sem); if (e.key === 'Escape') setEditingCell(null) }}
                                className="input w-16 text-center text-xs py-1"
                                placeholder="Max"
                                min="1"
                              />
                              <button
                                onClick={() => saveExamScore(s.id, sem)}
                                disabled={savingCell}
                                className="text-green-600 hover:text-green-700 p-0.5 transition-colors"
                                title="Opslaan (Enter)"
                              >
                                {savingCell
                                  ? <Loader2 size={13} className="animate-spin"/>
                                  : <Check size={13}/>}
                              </button>
                              <button
                                onClick={() => setEditingCell(null)}
                                className="text-gray-400 hover:text-gray-600 p-0.5 transition-colors"
                                title="Annuleren (Esc)"
                              >
                                <X size={13}/>
                              </button>
                            </div>
                          ) : exam ? (
                            /* ── existing score ── */
                            <div className="flex items-center gap-1 justify-center group">
                              <span className={`inline-block px-2.5 py-0.5 rounded-lg text-xs font-semibold ${scoreColor(exam.score, exam.max_score)}`}>
                                {exam.score}/{exam.max_score}
                              </span>
                              <button
                                onClick={() => openEdit(s.id, sem, exam)}
                                className="text-gray-400 hover:text-gray-500 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 transition-opacity p-0.5"
                                title="Bewerken"
                              >
                                <Pencil size={11}/>
                              </button>
                              <button
                                onClick={() => deleteExamScore(s.id, sem)}
                                className="text-gray-400 hover:text-red-400 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 transition-opacity p-0.5"
                                title="Verwijderen"
                              >
                                <X size={11}/>
                              </button>
                            </div>
                          ) : (
                            /* ── empty cell ── */
                            <button
                              onClick={() => openEdit(s.id, sem)}
                              className="mx-auto flex h-8 w-14 items-center justify-center rounded-lg border border-dashed border-gray-300 text-gray-400 transition-colors hover:border-amber-400 hover:bg-amber-50 hover:text-amber-600"
                              title="Score invoeren"
                              aria-label={`Examenscore invoeren voor ${s.first_name} ${s.last_name}`}
                            >
                              <Plus size={13}/>
                            </button>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollX>
        </div>
      )}
    </div>
  )
}
