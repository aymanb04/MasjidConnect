'use client'

import { toast } from '@/lib/toast'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import { format } from 'date-fns'
import { nl } from 'date-fns/locale'
import { CheckCircle2, XCircle, Clock, FileCheck, ArrowLeft, Loader2, Users, ChevronRight, AlertTriangle, X } from 'lucide-react'
import type { AttendanceStatus } from '@/lib/types'
import { sortClasses, groupClasses, withoutGroup } from '@/lib/class-order'
import { ask } from '@/lib/ask'
import { draftsOf, dropDraft, findDraft, savedState, saveDraft } from '@/lib/attendance-draft'

// ─── Status config ────────────────────────────────────────────────────────────

// `solid`: the chosen status in the one-row switch on the marking screen.
// `short`: its label on a phone, where four full labels did not fit on one line.
const STATUS_OPTIONS: { value: AttendanceStatus; label: string; short: string; color: string; bg: string; solid: string; icon: typeof CheckCircle2 }[] = [
  { value: 'present',  label: 'Aanwezig',         short: 'Aanwezig', color: 'text-green-600',  bg: 'bg-green-50 border-green-200 hover:bg-green-100',  solid: 'bg-green-600 text-white', icon: CheckCircle2 },
  { value: 'absent',   label: 'Afwezig',           short: 'Afwezig',  color: 'text-red-500',   bg: 'bg-red-50 border-red-200 hover:bg-red-100',        solid: 'bg-red-600 text-white',   icon: XCircle },
  { value: 'late',     label: 'Te laat',           short: 'Te laat',  color: 'text-amber-500', bg: 'bg-amber-50 border-amber-200 hover:bg-amber-100',  solid: 'bg-amber-500 text-white', icon: Clock },
  { value: 'excused',  label: 'Verontschuldigd',   short: 'Veront.',  color: 'text-blue-500',  bg: 'bg-blue-50 border-blue-200 hover:bg-blue-100',    solid: 'bg-blue-600 text-white',  icon: FileCheck },
]

const STATUS_BADGE: Record<AttendanceStatus, { label: string; color: string }> = {
  present: { label: 'Aanwezig',       color: 'bg-green-100 text-green-700' },
  absent:  { label: 'Afwezig',        color: 'bg-red-100 text-red-600' },
  late:    { label: 'Te laat',        color: 'bg-amber-100 text-amber-700' },
  excused: { label: 'Verontschuldigd', color: 'bg-blue-100 text-blue-700' },
}

// ─── Types ───────────────────────────────────────────────────────────────────

interface ClassItem {
  id: string
  name: string
  color: string
  group_id?: string | null
  group_name?: string
  school_year_name?: string
}

interface StudentItem {
  id: string
  first_name: string
  last_name: string
}

interface SessionItem {
  id: string
  session_date: string
  teacher_name: string
  present: number
  absent: number
  late: number
  excused: number
  total: number
}

interface RecordItem {
  student_id: string
  student_name: string
  status: AttendanceStatus
  note?: string
}

type View =
  | { type: 'classes' }
  | { type: 'mark';    cls: ClassItem; date?: string; fromLink?: boolean }
  | { type: 'history'; cls: ClassItem }
  | { type: 'session'; cls: ClassItem; session: SessionItem }
  | { type: 'my_records' }

/** ?klas=…&datum=… (the button on the teacher's dashboard). The class must be one
 *  this person may mark, so it is looked up in their own list; a date that is no
 *  date, or still to come, becomes today. */
function markFromUrl(classes: ClassItem[], role: string): View | null {
  const params = new URLSearchParams(window.location.search)
  const id = params.get('klas')
  if (!id || !['teacher', 'admin', 'super_admin'].includes(role)) return null
  const cls = classes.find(c => c.id === id)
  if (!cls) { toast('Deze klas staat niet in je lijst.', 'info'); return null }
  const day = params.get('datum') ?? ''
  const d = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00`) : null
  const valid = d && !isNaN(d.getTime()) && format(d, 'yyyy-MM-dd') === day && day <= format(new Date(), 'yyyy-MM-dd')
  return { type: 'mark', cls, date: valid ? day : undefined, fromLink: true }
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function AanwezigheidPage() {
  const { profile, loading: profileLoading } = useProfile()
  const [view,    setView]    = useState<View>({ type: 'classes' })
  const [classes, setClasses] = useState<ClassItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState<unknown>(null)
  const linkUsed = useRef(false)
  const router = useRouter()

  // Per person, not per profile object: that is a new one at every token refresh,
  // and reloading then closed the register somebody was filling in.
  useEffect(() => {
    if (profile) loadClasses()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [profile?.id])

  function showClasses(list: ClassItem[]) {
    setClasses(list)
    if (linkUsed.current) return
    linkUsed.current = true
    const linked = markFromUrl(list, profile!.role)
    if (linked) setView(linked)
  }

  async function loadClasses() {
    setLoading(true)
    setLoadErr(null)
    const role = profile!.role

    if (role === 'student') {
      const { data, error } = await supabase
        .from('class_students')
        .select('classes(id, name, color, groups(name), school_years(name))')
        .eq('student_id', profile!.id)
      if (error) { console.error(error); setLoadErr(error); setLoading(false); return }
      showClasses(
        (data ?? []).map((r: any) => ({
          id: r.classes.id, name: r.classes.name, color: r.classes.color,
          group_name: r.classes.groups?.name, school_year_name: r.classes.school_years?.name,
        }))
      )
    } else if (role === 'teacher') {
      const { data, error } = await supabase
        .from('class_teachers')
        .select('classes(id, name, color, created_at, group_id, groups(name, created_at), school_years(name))')
        .eq('teacher_id', profile!.id)
      if (error) { console.error(error); setLoadErr(error); setLoading(false); return }
      showClasses(sortClasses(
        (data ?? []).map((r: any) => ({
          id: r.classes.id, name: r.classes.name, color: r.classes.color,
          created_at: r.classes.created_at, group_id: r.classes.group_id,
          group_name: r.classes.groups?.name, group_created_at: r.classes.groups?.created_at,
          school_year_name: r.classes.school_years?.name,
        }))
      ))
    } else {
      // admin / super_admin
      const { data, error } = await supabase
        .from('classes')
        .select('id, name, color, created_at, group_id, groups(name, created_at), school_years(name)')
        .eq('tenant_id', profile!.tenant_id)
        .eq('is_archived', false)
      if (error) { console.error(error); setLoadErr(error); setLoading(false); return }
      showClasses(sortClasses(
        (data ?? []).map((c: any) => ({
          id: c.id, name: c.name, color: c.color, created_at: c.created_at, group_id: c.group_id,
          group_name: c.groups?.name, group_created_at: c.groups?.created_at,
          school_year_name: c.school_years?.name,
        }))
      ))
    }
    setLoading(false)
  }

  if (profileLoading || loading) return <PageLoader />
  if (loadErr) return (
    <div className="animate-slide-up max-w-3xl">
      <div className="page-header mb-6"><h1 className="page-title">Aanwezigheid</h1></div>
      <LoadError error={loadErr} onRetry={loadClasses} retrying={loading} />
    </div>
  )

  return (
    <div className="animate-slide-up max-w-3xl">
      {/* Header */}
      <div className="page-header mb-6">
        <div>
          <h1 className="page-title">Aanwezigheid</h1>
          <p className="page-subtitle">
            {profile!.role === 'student'
              ? 'Jouw aanwezigheidsoverzicht per klas'
              : profile!.role === 'teacher'
              ? 'Aanwezigheid markeren en bekijken'
              : 'Aanwezigheidsoverzicht van alle klassen'}
          </p>
        </div>
      </div>

      {/* ── Class list ── */}
      {view.type === 'classes' && (
        <ClassListView
          classes={classes}
          profile={profile!}
          onSelectForMarking={(cls, date) => setView({ type: 'mark', cls, date })}
          onSelectForHistory={cls  => setView({ type: 'history', cls })}
          onSelectMyRecords={()    => setView({ type: 'my_records' })}
        />
      )}

      {/* ── Mark attendance (today) ── */}
      {view.type === 'mark' && (
        <MarkAttendanceView
          cls={view.cls}
          // Other classes of the same group that this person may mark: for a
          // teacher only their own (the list is already theirs), for an admin all.
          siblings={classes.filter(c => c.group_id && c.group_id === view.cls.group_id && c.id !== view.cls.id)}
          profile={profile!}
          startDate={view.date}
          // Back to where they came from: the dashboard shows the next lesson.
          onBack={() => view.fromLink ? router.push('/dashboard') : setView({ type: 'classes' })}
        />
      )}

      {/* ── History per class ── */}
      {view.type === 'history' && (
        <HistoryView
          cls={view.cls}
          onBack={() => setView({ type: 'classes' })}
          onSelectSession={session => setView({ type: 'session', cls: view.cls, session })}
        />
      )}

      {/* ── Session detail ── */}
      {view.type === 'session' && (
        <SessionDetailView
          session={view.session}
          cls={view.cls}
          onBack={() => setView({ type: 'history', cls: view.cls })}
        />
      )}

      {/* ── Student's own records ── */}
      {view.type === 'my_records' && (
        <MyRecordsView
          profile={profile!}
          classes={classes}
          onBack={() => setView({ type: 'classes' })}
        />
      )}
    </div>
  )
}

// ─── ClassListView ────────────────────────────────────────────────────────────

function ClassListView({
  classes, profile,
  onSelectForMarking, onSelectForHistory, onSelectMyRecords,
}: {
  classes: ClassItem[]
  profile: any
  onSelectForMarking: (c: ClassItem, date?: string) => void
  onSelectForHistory: (c: ClassItem) => void
  onSelectMyRecords: () => void
}) {
  const isStudent = profile.role === 'student'
  const canMark   = ['teacher', 'admin', 'super_admin'].includes(profile.role)
  const today     = format(new Date(), 'yyyy-MM-dd')

  // Track which classes already have a session today
  const [doneTodayIds, setDoneTodayIds] = useState<Set<string>>(new Set())
  // Marks that were tapped but never saved: without a word here nobody finds them back.
  const [drafts] = useState(() => canMark ? draftsOf(profile.id) : [])
  const [takenIds, setTakenIds] = useState<Set<string>>(new Set())   // by a colleague: a teacher can only look

  useEffect(() => {
    if (!canMark || classes.length === 0) return
    const ids = classes.map(c => c.id)
    supabase
      .from('attendance_sessions')
      .select('class_id, teacher_id, attendance_records!inner(id)')   // a list without marks is not taken
      .in('class_id', ids)
      .eq('session_date', today)
      .limit(1, { referencedTable: 'attendance_records' })
      .then(({ data, error }) => {
        if (error) console.error(error)
        setTakenIds(new Set(profile.role === 'teacher' ? (data ?? []).filter((r: any) => r.teacher_id !== profile.id).map((r: any) => r.class_id) : []))
        setDoneTodayIds(new Set((data ?? []).map((r: any) => r.class_id)))
      })
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [classes])

  // With the group in a heading, the school year was the only thing left on
  // every row -- and it is the same year on all of them. Show it only when the
  // list actually spans more than one year (archived classes of a past year).
  const showYear = new Set(classes.map(c => c.school_year_name).filter(Boolean)).size > 1

  if (classes.length === 0) {
    return (
      <div className="card p-8 text-center">
        <Users size={32} className="mx-auto mb-3 text-gray-300" />
        <p className="text-gray-500">Je bent niet ingeschreven in een klas.</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Student — single card with link to own records */}
      {isStudent && (
        <button
          onClick={onSelectMyRecords}
          className="w-full card p-5 flex items-center gap-4 hover:border-primary-200 transition-colors text-left"
        >
          <div className="w-10 h-10 rounded-xl bg-primary-100 flex items-center justify-center flex-shrink-0">
            <CheckCircle2 size={20} className="text-primary-600" />
          </div>
          <div className="flex-1">
            <p className="font-semibold text-gray-900">Mijn aanwezigheid</p>
            <p className="text-sm text-gray-400">Bekijk jouw aanwezigheidsoverzicht per klas</p>
          </div>
          <ChevronRight size={16} className="text-gray-300" />
        </button>
      )}

      {/* Class cards, one block per group. The group is a heading rather than a
          subtitle: the card title is the subject, so without headings the list
          reads as "Arabisch, Islam, Qur'an" nineteen times over. */}
      <div className="space-y-5">
        {groupClasses(classes).map(grp => (
        <div key={grp.name}>
          <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2 px-1">
            {grp.name}
          </h2>
          <div className="card divide-y divide-border overflow-hidden">
        {grp.items.map(cls => {
          const doneToday = doneTodayIds.has(cls.id)
          const subject = withoutGroup(cls.name, grp.name)
          const draft = drafts.find(d => d.classIds.includes(cls.id))
          return (
            <div key={cls.id} className="flex items-center gap-4 p-4 hover:bg-gray-50 transition-colors">
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center text-white font-bold text-sm flex-shrink-0"
                style={{ backgroundColor: cls.color }}
              >
                {subject[0]?.toUpperCase()}
              </div>
              {/* Wraps instead of "Groep 3 K...": on a phone the subject, the one
                  part that tells Arabisch from Koran, was what got cut off. */}
              <div className="flex-1 min-w-0">
                <p className="font-medium text-sm text-gray-900 break-words" title={cls.name}>{subject}</p>
                {showYear && cls.school_year_name && (
                  <p className="text-xs text-gray-400">{cls.school_year_name}</p>
                )}
                {draft && (
                  <button onClick={() => onSelectForMarking(cls, draft.date)} className="text-xs text-amber-700 underline text-left">
                    Nog niet opgeslagen{draft.date === today ? '' : ` (${format(new Date(draft.date), 'EEEEEE d MMM', { locale: nl })})`}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                {canMark && (
                  <button
                    onClick={() => onSelectForMarking(cls)}
                    className={`text-xs px-3 py-1.5 rounded-lg border font-medium transition-colors ${
                      doneToday
                        ? 'border-green-200 bg-green-50 text-green-600 hover:bg-green-100'
                        : 'border-primary-200 bg-primary-50 text-primary-600 hover:bg-primary-100'
                    }`}
                  >
                    {!doneToday ? 'Markeren' : takenIds.has(cls.id) ? '✓ Bekijken' : '✓ Aanpassen'}
                  </button>
                )}
                {!isStudent && (
                  <button
                    onClick={() => onSelectForHistory(cls)}
                    className="text-xs px-3 py-1.5 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 transition-colors"
                  >
                    Overzicht
                  </button>
                )}
              </div>
            </div>
          )
        })}
          </div>
        </div>
        ))}
      </div>
    </div>
  )
}

// ─── MarkAttendanceView ───────────────────────────────────────────────────────

// Group-day marking (2026-10-22). A teacher who teaches a group two or three
// subjects on one day used to take the register once per subject: on 19 of the
// first 62 group-days at De Kroon the same teacher marked the same group twice.
// Now they can tick the group's other classes and mark once. The list is the
// UNION of those classes' pupils, and each class gets its own session with
// records for ITS pupils only, because not every pupil takes every subject
// (e.g. Niveau 3: 15 pupils, 10 in all three). Per-subject statistics, alerts
// and history keep working unchanged.
//
// Which other classes are ticked is remembered per person and group. The
// first time nothing is ticked: the rooster is empty at De Kroon, so the app
// cannot know which subjects are taught that day, and one teacher marks their
// two classes of a group on different days.

const groupChoiceKey = (userId: string, groupId: string) => `mc_att_group_${userId}_${groupId}`

function readGroupChoice(userId: string, groupId: string | null | undefined, siblingIds: string[]): string[] {
  if (!groupId) return []
  try {
    const raw = window.localStorage.getItem(groupChoiceKey(userId, groupId))
    const ids: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && siblingIds.includes(id)) : []
  } catch { return [] }
}

function MarkAttendanceView({ cls, siblings, profile, startDate, onBack }: {
  cls: ClassItem; siblings: ClassItem[]; profile: any; startDate?: string; onBack: () => void
}) {
  const today = format(new Date(), 'yyyy-MM-dd')

  const [date,      setDate]      = useState(startDate ?? today) // selectable: retroactive entry allowed, future blocked
  const [alsoIds,   setAlsoIds]   = useState<string[]>(() => draftSiblings(startDate ?? today) ?? readGroupChoice(profile.id, cls.group_id, siblings.map(s => s.id)))
  const [students,  setStudents]  = useState<StudentItem[]>([])
  const [enrolment, setEnrolment] = useState<Record<string, string[]>>({})  // student → class ids (of the active ones)
  const [statuses,  setStatuses]  = useState<Record<string, AttendanceStatus>>({})
  const [sessionOf, setSessionOf] = useState<Record<string, string>>({})    // class → existing session on `date`
  const [recordOf,  setRecordOf]  = useState<Record<string, Record<string, AttendanceStatus>>>({})  // class → pupil → what is saved
  const [takenBy,   setTakenBy]   = useState<Record<string, string>>({})    // class → who took it, when that is somebody else
  const [differs,   setDiffers]   = useState<Set<string>>(new Set())        // pupils marked differently per subject before
  const [loading,   setLoading]   = useState(true)
  const [loadErr,   setLoadErr]   = useState<unknown>(null)
  const [saving,    setSaving]    = useState(false)
  const [done,      setDone]      = useState(false)
  const [prevAbsent,    setPrevAbsent]    = useState<{ date: string; names: string[] } | null>(null)
  const [prevDismissed, setPrevDismissed] = useState(false)
  // Unsaved marks: 'restored' = put back from this browser, 'replaced' = somebody saved since, so not used.
  const [draftNote, setDraftNote] = useState<{ kind: 'restored' | 'replaced'; at: number } | null>(null)
  const baseline = useRef<Record<string, AttendanceStatus>>({})  // the statuses before any tap
  const base     = useRef<Record<string, string>>({})            // class → what was saved when this screen loaded
  const toggled  = useRef(false)
  // Who was tapped since the list was loaded. On an existing list only they are written.
  const [tapped, setTapped] = useState<Set<string>>(new Set())
  const loadRun  = useRef(0)
  // Going back by itself after saving; not any more once this screen is closed.
  const backTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(backTimer.current), [])

  const active   = [cls, ...siblings.filter(s => alsoIds.includes(s.id))]
  const activeKey = active.map(c => c.id).join(',')
  // A list without a single mark is a save that broke off halfway: not taken yet.
  const filled   = (id: string) => Object.keys(recordOf[id] ?? {}).length > 0
  const existing = filled(cls.id)
  // A colleague's list can be read, not changed (migration 66).
  const writable = active.filter(c => !takenBy[c.id])
  const readOnly = writable.length === 0
  const nameOf   = (id: string) => [cls, ...siblings].find(c => c.id === id)?.name ?? ''

  useEffect(() => {
    setLoading(true)
    setPrevDismissed(false)
    loadData()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [date, activeKey])

  // Every query here is checked. This loader used to destructure `{ data }` only
  // and fall back to `?? []`, which meant a failed student query rendered the
  // class as EMPTY and handleSave() would then write an attendance session with
  // zero records — a register that reads as "taken" but recorded nobody. That is
  // the exact failure the nano Disk-IO throttle produces under load
  // (SECURITY_AND_INFRA §1), so it is a realistic path, not a theoretical one.
  async function loadData() {
    setLoadErr(null)
    const ids = active.map(c => c.id)
    const justToggled = toggled.current
    toggled.current = false
    const run = ++loadRun.current

    // Sessions already taken on the selected date, for every active class
    const { data: sessRows, error: sessErr } = await supabase
      .from('attendance_sessions')
      .select('id, class_id, teacher_id, profiles!attendance_sessions_teacher_id_fkey(first_name, last_name)')
      .in('class_id', ids)
      .eq('session_date', date)
    if (sessErr) { console.error(sessErr); setLoadErr(sessErr); setLoading(false); return }
    const sessMap: Record<string, string> = Object.fromEntries((sessRows ?? []).map((r: any) => [r.class_id, r.id]))

    const others: Record<string, string> = {}
    if (profile.role === 'teacher') for (const r of (sessRows ?? []) as any[]) {
      if (r.teacher_id !== profile.id) others[r.class_id] = r.profiles ? `${r.profiles.first_name} ${r.profiles.last_name}` : 'een collega'
    }

    // Their records, by class
    const recsByClass: Record<string, Record<string, AttendanceStatus>> = {}
    const sessIds = Object.values(sessMap)
    if (sessIds.length) {
      const { data: records, error: recErr } = await supabase
        .from('attendance_records')
        .select('session_id, student_id, status')
        .in('session_id', sessIds)
      if (recErr) { console.error(recErr); setLoadErr(recErr); setLoading(false); return }
      const classOfSession = Object.fromEntries(Object.entries(sessMap).map(([c, sid]) => [sid, c]))
      for (const r of (records ?? []) as any[]) {
        const c = classOfSession[r.session_id]
        ;(recsByClass[c] ??= {})[r.student_id] = r.status as AttendanceStatus
      }
    }

    // Enrolled pupils of every active class
    const { data: links, error: linkErr } = await supabase
      .from('class_students')
      .select('class_id, profiles(id, first_name, last_name)')
      .in('class_id', ids)
    if (linkErr) { console.error(linkErr); setLoadErr(linkErr); setLoading(false); return }
    const byId: Record<string, StudentItem> = {}
    const enrol: Record<string, string[]> = {}
    for (const l of (links ?? []) as any[]) {
      if (!l.profiles) continue
      byId[l.profiles.id] = l.profiles
      ;(enrol[l.profiles.id] ??= []).push(l.class_id)
    }
    const studs = Object.values(byId).sort((a, b) => a.last_name.localeCompare(b.last_name))

    // Who was absent in the most recent session of THIS class before this date?
    // Optional hint banner: on a failed read it is hidden, the register still loads.
    const { data: prevSess, error: prevSessErr } = await supabase
      .from('attendance_sessions')
      .select('id, session_date, attendance_records!inner(id)')   // a list without marks is not taken
      .limit(1, { referencedTable: 'attendance_records' })
      .eq('class_id', cls.id)
      .lt('session_date', date)
      .order('session_date', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (prevSessErr) console.error(prevSessErr)

    if (prevSess) {
      const { data: prevRecs, error: prevRecsErr } = await supabase
        .from('attendance_records')
        .select('status, profiles!attendance_records_student_id_fkey(first_name, last_name)')
        .eq('session_id', prevSess.id)
        .eq('status', 'absent')
      if (prevRecsErr) console.error(prevRecsErr)
      const names = (prevRecs ?? [])
        .map((r: any) => r.profiles ? `${r.profiles.first_name} ${r.profiles.last_name}` : null)
        .filter(Boolean) as string[]
      setPrevAbsent(names.length ? { date: prevSess.session_date, names } : null)
    } else {
      setPrevAbsent(null)
    }

    // A newer load (other date, other classes) is on its way: its marks, not these.
    if (run !== loadRun.current) return

    // Start from what was saved: this class first, then a ticked class; else present.
    // A colleague's list never feeds the marks that are saved here: it only shows
    // for pupils who are in none of the subjects this person saves.
    const own = ids.filter(c => !others[c]), theirs = ids.filter(c => others[c])
    const canSave = (id: string) => own.some(c => enrol[id]?.includes(c))
    const init: Record<string, AttendanceStatus> = {}
    const diff = new Set<string>()
    for (const s of studs) {
      const saved = (canSave(s.id) ? own : theirs).map(c => recsByClass[c]?.[s.id]).filter(Boolean) as AttendanceStatus[]
      // Present unless tapped, but only on a list that is new. On an existing list
      // a pupil without a mark was not in the class then: say so, make nothing up.
      const list = canSave(s.id) ? own : theirs
      const fresh = list.some(c => enrol[s.id]?.includes(c) && !Object.keys(recsByClass[c] ?? {}).length)
      if (saved[0]) init[s.id] = saved[0]
      else if (fresh && canSave(s.id)) init[s.id] = 'present'
      if (new Set(saved).size > 1) diff.add(s.id)
    }

    baseline.current = init
    base.current = Object.fromEntries(ids.map(c => [c, savedState(Object.keys(recsByClass[c] ?? {}).length > 0, recsByClass[c])   /* a list without marks = nothing saved */]))
    setDraftNote(null)
    let start = init
    let marked: string[] = []
    const draft = findDraft(profile.id, date, cls.id)
    if (draft) {
      const changed = Object.entries(draft.marks).filter(([id, s]) => id in byId && canSave(id) && init[id] !== s)
      // What is saved counts. A draft only comes back on top of exactly the
      // attendance it was made on; if somebody saved in between, it is dropped.
      const replaced = ids.some(c => c in draft.base && draft.base[c] !== base.current[c])
      if (replaced || !changed.length) {
        dropDraft(profile.id, date, cls.id)
        if (changed.length) setDraftNote({ kind: 'replaced', at: draft.at })
      } else {
        start = { ...init, ...Object.fromEntries(changed) }
        marked = changed.map(([id]) => id)
        keepDraft(start, new Set(marked), draft.at)   // again, for the classes that are ticked now
        if (!justToggled) setDraftNote({ kind: 'restored', at: draft.at })
      }
    }

    setSessionOf(sessMap)
    setRecordOf(recsByClass)
    setTakenBy(others)
    setStudents(studs)
    setEnrolment(enrol)
    setDiffers(diff)
    setStatuses(start)
    setTapped(new Set(marked))
    setLoading(false)
  }

  /** The other classes ticked in an unsaved draft of that day, if there is one. */
  function draftSiblings(day: string): string[] | undefined {
    return findDraft(profile.id, day, cls.id)?.classIds.filter(id => siblings.some(s => s.id === id))
  }

  function keepDraft(now: Record<string, AttendanceStatus>, who: Set<string>, at = Date.now()) {
    const marks = Object.fromEntries(Object.entries(now).filter(([id, s]) => who.has(id) && baseline.current[id] !== s))
    saveDraft(profile.id, cls.id, { date, classIds: active.map(c => c.id), at, marks, base: base.current })
  }

  async function discardDraft() {
    if (!await ask('De niet-opgeslagen aanduidingen verwijderen?')) return
    dropDraft(profile.id, date, cls.id)
    setStatuses(baseline.current); setTapped(new Set())
    setDraftNote(null)
  }

  function setStatus(studentId: string, status: AttendanceStatus) {
    const next = { ...statuses, [studentId]: status }
    const who = new Set(tapped).add(studentId)
    setStatuses(next); setTapped(who)
    keepDraft(next, who)
  }

  function changeDate(day: string) {
    const ids = draftSiblings(day)
    if (ids) setAlsoIds(ids)
    setStatuses({}); setTapped(new Set()); baseline.current = {}   // also when a subject is ticked before the new day has loaded
    setDate(day)
  }

  function toggleAlso(id: string) {
    toggled.current = true
    setAlsoIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  // "Already taken" can also be my own list from a moment ago, when the connection
  // dropped before the marks were in. That one may be filled.
  async function ownEmptyList(classId: string): Promise<string | null> {
    const { data: s, error } = await supabase.from('attendance_sessions')
      .select('id, teacher_id').eq('class_id', classId).eq('session_date', date).maybeSingle()
    if (error) throw new Error(error.message)
    if (!s || s.teacher_id !== profile.id) return null
    const { data: r, error: rErr } = await supabase.from('attendance_records').select('id').eq('session_id', s.id).limit(1)
    if (rErr) throw new Error(rErr.message)
    return r?.length ? null : s.id
  }

  async function handleSave() {
    // Refuse to create a session for an empty roster. A class with no enrolled
    // students is a legitimate state, but saving one writes a session row with
    // zero attendance_records that is indistinguishable from a register that was
    // taken and had nobody present — and the alerts/statistics downstream then
    // treat it as real data. If the roster is empty because the load failed, the
    // LoadError above is showing instead and this is unreachable.
    if (students.length === 0) {
      toast('Deze klas heeft geen leerlingen. Er is niets om op te slaan.', 'info')
      return
    }
    setSaving(true)
    const saved: string[] = []
    const failed: string[] = []
    const taken: string[] = []
    // One class at a time, each with only its own pupils. A class without
    // pupils is skipped for the same reason as above.
    for (const c of writable) {
      const mine = students.filter(s => enrolment[s.id]?.includes(c.id))
      if (!mine.length) continue
      try {
        let sessionId = sessionOf[c.id]
        if (!sessionId) {
          // Create new session (selected date may be in the past — backfill)
          const { data: sess, error } = await supabase
            .from('attendance_sessions')
            .insert({ class_id: c.id, teacher_id: profile.id, session_date: date })
            .select('id')
            .single()
          // One list per class per day, and somebody saved it after this page was loaded.
          if (error?.code === '23505') {
            const mineEmpty = await ownEmptyList(c.id)
            if (!mineEmpty) { taken.push(c.name); continue }
            sessionId = mineEmpty
          } else if (error) throw new Error(error.message)
          else sessionId = sess.id
          setSessionOf(prev => ({ ...prev, [c.id]: sessionId }))
        }
        // An existing list: only what was tapped here, so a correction somebody else
        // made meanwhile stays, and nobody gets a mark for a day before they joined.
        const rows = (filled(c.id)
          ? mine.filter(s => tapped.has(s.id))
          : mine).map(s => ({ session_id: sessionId, student_id: s.id, status: statuses[s.id] ?? 'present' }))
        if (rows.length) {
          const { error: recErr } = await supabase
            .from('attendance_records').upsert(rows, { onConflict: 'session_id,student_id' })
          if (recErr) throw new Error(recErr.message)
        }
        saved.push(c.name)
        base.current[c.id] = savedState(true, {
          ...(recordOf[c.id] ?? {}), ...Object.fromEntries(rows.map(r => [r.student_id, r.status])),
        })
      } catch (err: any) {
        failed.push(`${c.name}: ${err.message}`)
      }
    }
    setSaving(false)

    if (taken.length) {
      toast((saved.length ? `Opgeslagen voor ${saved.join(', ')}.\n` : '') +
            (failed.length ? `Niet opgeslagen:\n${failed.join('\n')}\n` : '') +
            `Niet opgeslagen voor ${taken.join(', ')}: de aanwezigheid van die dag is al opgenomen, door iemand anders of op een ander toestel. ` +
            'Er is niets overschreven. Open de klas opnieuw; zie je ze daar niet, vraag het dan aan het bestuur.')
      if (failed.length) keepDraft(statuses, tapped)
      else dropDraft(profile.id, date, cls.id)
      return
    }
    if (failed.length) {
      keepDraft(statuses, tapped)
      // Pressing save again is safe: sessions found or made above are reused
      // and the records are upserted.
      toast((saved.length ? `Opgeslagen voor ${saved.join(', ')}.\n` : '') +
            `Niet opgeslagen:\n${failed.join('\n')}\n\nProbeer opnieuw.`)
      return
    }
    if (cls.group_id && siblings.length) {
      try { window.localStorage.setItem(groupChoiceKey(profile.id, cls.group_id), JSON.stringify(alsoIds)) } catch {}
    }
    dropDraft(profile.id, date, cls.id)
    setDone(true)
    backTimer.current = setTimeout(onBack, 1500)
  }

  const presentCount  = Object.values(statuses).filter(s => s === 'present').length
  const absentCount   = Object.values(statuses).filter(s => s === 'absent').length
  const lateCount     = Object.values(statuses).filter(s => s === 'late').length
  const excusedCount  = Object.values(statuses).filter(s => s === 'excused').length
  const multi         = active.length > 1

  return (
    <div>
      {/* Back + title */}
      <button onClick={onBack} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4 transition-colors">
        <ArrowLeft size={15} /> Terug
      </button>

      <div className="flex items-center gap-3 mb-4">
        <div
          className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-bold flex-shrink-0"
          style={{ backgroundColor: cls.color }}
        >
          {cls.name[0]}
        </div>
        <div>
          <h2 className="font-semibold text-gray-900">
            {multi ? `${cls.group_name ?? ''} — ${active.map(c => c.name).join(', ')}` : cls.name}
          </h2>
          <p className="text-sm text-gray-400 first-letter:uppercase">
            {format(new Date(date), 'EEEE d MMMM yyyy', { locale: nl })}
          </p>
        </div>
        {existing && !takenBy[cls.id] && (
          <span className="ml-auto text-xs bg-amber-50 text-amber-600 border border-amber-200 px-2 py-1 rounded-lg">
            Aanpassen
          </span>
        )}
      </div>

      {/* Date picker — backfill a missed day (future dates blocked) */}
      <div className="flex items-center gap-2 mb-4">
        <label htmlFor="attendance-date" className="text-sm text-gray-500">Datum:</label>
        <input
          id="attendance-date"
          type="date"
          value={date}
          max={today}
          onChange={e => { if (e.target.value && e.target.value <= today) changeDate(e.target.value) }}
          className="text-sm border border-gray-200 rounded-lg px-2.5 py-1.5 text-gray-700 focus:outline-none focus:ring-2 focus:ring-primary-200"
        />
        {date !== today && (
          <button
            onClick={() => changeDate(today)}
            className="text-xs text-primary-600 hover:text-primary-700 font-medium"
          >
            Vandaag
          </button>
        )}
      </div>

      {/* Same group, same day: mark the other classes in one go */}
      {siblings.length > 0 && !done && (
        <div className="rounded-xl border border-primary-100 bg-primary-50/50 p-3.5 mb-5">
          <p className="text-sm font-medium text-gray-800 mb-2">
            Geef je {cls.group_name ?? 'deze groep'} {date === today ? 'vandaag' : 'die dag'} ook een ander vak? Neem dan alles in één keer op:
          </p>
          <div className="flex flex-wrap gap-2">
            {siblings.map(s => {
              const on = alsoIds.includes(s.id)
              return (
                <label key={s.id}
                  className={`flex items-center gap-2 text-sm px-3 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                    on ? 'border-primary-300 bg-white text-primary-700 font-medium' : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'}`}>
                  <input type="checkbox" checked={on} onChange={() => toggleAlso(s.id)} disabled={saving}
                    className="accent-primary-600" />
                  {s.name}
                  {on && filled(s.id) && <span className="text-xs text-amber-600 font-normal">(al opgenomen)</span>}
                </label>
              )
            })}
          </div>
          {multi && (
            <p className="text-xs text-gray-500 mt-2">
              Elk vak krijgt zijn eigen aanwezigheid, enkel voor de leerlingen die dat vak volgen.
            </p>
          )}
        </div>
      )}

      {done ? (
        <div className="card p-8 flex flex-col items-center gap-2">
          <CheckCircle2 size={40} className="text-primary-500" />
          <p className="font-semibold text-gray-900">Aanwezigheid opgeslagen!</p>
          {multi && <p className="text-sm text-gray-500">{writable.map(c => c.name).join(', ')}</p>}
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-gray-400">
          <Loader2 size={16} className="animate-spin" /> Laden…
        </div>
      ) : loadErr ? (
        // Must come BEFORE the empty-state branch: without it a failed load fell
        // through to "Geen leerlingen ingeschreven in deze klas", which reads as
        // a real (and wrong) answer rather than a failure.
        <LoadError error={loadErr} onRetry={loadData} retrying={loading} />
      ) : students.length === 0 ? (
        <div className="card p-8 text-center text-gray-400 text-sm">
          Geen leerlingen ingeschreven in deze klas.
        </div>
      ) : (
        <>
          {draftNote && (
            <div role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-3.5 mb-4 text-sm text-blue-900">
              {draftNote.kind === 'restored' ? (
                <>
                  <p>
                    <b className="font-medium">Nog niet opgeslagen.</b> Wat je {format(draftNote.at, "EEEE 'om' HH:mm", { locale: nl })} aanduidde, staat er weer.
                    Kijk het na en klik onderaan op opslaan.
                  </p>
                  <button onClick={discardDraft} className="mt-1.5 font-medium underline">Aanduidingen verwijderen</button>
                </>
              ) : (
                <p>
                  <b className="font-medium">Er is intussen aanwezigheid opgeslagen.</b> Je ziet wat er opgeslagen is.
                  Wat je {format(draftNote.at, "EEEE 'om' HH:mm", { locale: nl })} aanduidde zonder op te slaan, is niet gebruikt.
                </p>
              )}
            </div>
          )}

          {/* Last-session absentees (feedback: popup of who was absent last week) */}
          {prevAbsent && !prevDismissed && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 mb-4 flex items-start gap-2.5">
              <AlertTriangle size={16} className="text-amber-500 flex-shrink-0 mt-0.5" />
              <div className="flex-1 text-sm text-amber-800">
                <p className="font-medium mb-0.5">
                  Afwezig op de vorige sessie{multi ? ` ${cls.name}` : ''} ({format(new Date(prevAbsent.date), 'EEE d MMM', { locale: nl })}):
                </p>
                <p>{prevAbsent.names.join(', ')}</p>
              </div>
              <button
                onClick={() => setPrevDismissed(true)}
                className="text-amber-400 hover:text-amber-600 transition-colors flex-shrink-0"
                aria-label="Sluiten"
              >
                <X size={15} />
              </button>
            </div>
          )}

          {Object.keys(takenBy).length > 0 && (
            <div role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-3.5 mb-4 text-sm text-blue-900 space-y-1">
              {active.filter(c => takenBy[c.id]).map(c => (
                <p key={c.id}>{filled(c.id)
                  ? <>De aanwezigheid van <strong>{c.name}</strong> is al opgenomen door {takenBy[c.id]}.</>
                  : <>{takenBy[c.id]} begon aan de aanwezigheid van <strong>{c.name}</strong>, maar er is niets opgeslagen. Vraag {takenBy[c.id]} of het bestuur om ze in te vullen.</>}</p>
              ))}
              <p>{readOnly ? 'Je kan ze hier bekijken.' : `Je slaat hier alleen ${writable.map(c => c.name).join(', ')} op.`} Aanpassen kan wie ze opnam, of het bestuur.</p>
            </div>
          )}

          {/* Summary bar */}
          <div className="grid grid-cols-4 gap-2 mb-4">
            {[
              { label: 'Aanwezig',       count: presentCount, color: 'text-green-600 bg-green-50' },
              { label: 'Afwezig',        count: absentCount,  color: 'text-red-500  bg-red-50'   },
              { label: 'Te laat',        count: lateCount,    color: 'text-amber-500 bg-amber-50' },
              { label: 'Veront.',        count: excusedCount, color: 'text-blue-500 bg-blue-50'  },
            ].map(s => (
              <div key={s.label} className={`rounded-xl px-2 py-2 text-center ${s.color}`}>
                {/* Re-mounts when the number changes, so it pops once: the
                    teacher sees the tap land in the totals. */}
                <div key={s.count} className="text-xl font-bold tabular-nums motion-safe:animate-count-pop">{s.count}</div>
                <div className="text-xs font-medium">{s.label}</div>
              </div>
            ))}
          </div>

          {/* Student list */}
          <div className="card divide-y divide-border overflow-hidden mb-4">
            {students.map(student => {
              const current = statuses[student.id]
              const theirs  = active.map(c => c.id).filter(id => enrolment[student.id]?.includes(id))
              const partial = multi && theirs.length < active.length
              const locked  = !writable.some(c => theirs.includes(c.id))   // only in a colleague's list
              return (
                <div key={student.id} className="p-3 sm:p-4">
                  <div className="flex items-center gap-3 mb-2">
                    <div className="w-7 h-7 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center text-xs font-semibold flex-shrink-0">
                      {student.first_name[0]}{student.last_name[0]}
                    </div>
                    <span className="text-sm font-medium text-gray-800 flex-1">
                      {student.first_name} {student.last_name}
                      {partial && (
                        <span className="ml-2 text-xs font-normal text-gray-400">
                          enkel {theirs.map(nameOf).join(', ')}
                        </span>
                      )}
                    </span>
                    {!current && <span className="text-xs text-gray-400">geen gegevens</span>}
                    {differs.has(student.id) && (
                      <span className="text-xs text-amber-600">
                        {tapped.has(student.id) ? 'wordt gelijk voor elk vak' : 'verschilt per vak'}
                      </span>
                    )}
                  </div>
                  {/* One row, four equal parts: on a phone the four separate
                      buttons wrapped, so every pupil took two lines. */}
                  <div role="radiogroup" aria-label={`Status van ${student.first_name} ${student.last_name}`}
                    className="grid grid-cols-4 gap-1 rounded-xl bg-gray-100 p-1">
                    {STATUS_OPTIONS.map(opt => {
                      const Icon = opt.icon
                      const active = current === opt.value
                      return (
                        <button
                          key={opt.value}
                          role="radio"
                          aria-checked={active}
                          disabled={locked}
                          onClick={() => setStatus(student.id, opt.value)}
                          className={`flex min-h-[2.25rem] items-center justify-center gap-1 rounded-lg px-1 text-xs font-medium
                            transition-[background-color,color,box-shadow,transform] duration-150 motion-safe:active:scale-95
                            focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 ${
                            active ? `${opt.solid} font-semibold shadow-sm` : 'text-gray-500 hover:bg-white/70 hover:text-gray-700'
                          }`}
                        >
                          <Icon size={12} className="flex-shrink-0" />
                          <span className="sm:hidden">{opt.short}</span>
                          <span className="hidden sm:inline">{opt.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Save button */}
          {!readOnly && <button
            onClick={handleSave}
            disabled={saving}
            className="btn-primary w-full flex items-center justify-center gap-2 py-3"
          >
            {saving
              ? <><Loader2 size={15} className="animate-spin" /> Opslaan…</>
              : <><CheckCircle2 size={15} /> {writable.length > 1 ? `Opslaan voor ${writable.length} vakken` : multi ? `Opslaan voor ${writable[0]?.name}` : 'Aanwezigheid opslaan'}</>
            }
          </button>}
        </>
      )}
    </div>
  )
}

// ─── HistoryView ──────────────────────────────────────────────────────────────

function HistoryView({
  cls, onBack, onSelectSession,
}: {
  cls: ClassItem
  onBack: () => void
  onSelectSession: (s: SessionItem) => void
}) {
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [loading,  setLoading]  = useState(true)
  const [loadErr,  setLoadErr]  = useState<unknown>(null)
  const [tab,      setTab]      = useState<'sessions' | 'students'>('sessions')

  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  useEffect(() => { loadSessions() }, [])

  async function loadSessions() {
    setLoading(true)
    setLoadErr(null)
    const { data, error } = await supabase
      .from('attendance_sessions')
      .select('id, session_date, teacher_id, profiles!attendance_sessions_teacher_id_fkey(first_name, last_name), attendance_records!inner(id)')
      .limit(1, { referencedTable: 'attendance_records' })
      .eq('class_id', cls.id)
      .order('session_date', { ascending: false })
      .limit(30)
    if (error) { console.error(error); setLoadErr(error); setLoading(false); return }

    if (!data || data.length === 0) { setSessions([]); setLoading(false); return }

    const sessionIds = data.map((s: any) => s.id)
    const { data: records, error: recErr } = await supabase
      .from('attendance_records')
      .select('session_id, status')
      .in('session_id', sessionIds)
    if (recErr) { console.error(recErr); setLoadErr(recErr); setLoading(false); return }

    // Group records by session
    const rMap: Record<string, AttendanceStatus[]> = {}
    for (const r of (records ?? [])) {
      if (!rMap[r.session_id]) rMap[r.session_id] = []
      rMap[r.session_id].push(r.status)
    }

    setSessions(data.map((s: any) => {
      const recs = rMap[s.id] ?? []
      const t = (s as any).profiles
      return {
        id:           s.id,
        session_date: s.session_date,
        teacher_name: t ? `${t.first_name} ${t.last_name}` : '—',
        present:  recs.filter(r => r === 'present').length,
        absent:   recs.filter(r => r === 'absent').length,
        late:     recs.filter(r => r === 'late').length,
        excused:  recs.filter(r => r === 'excused').length,
        total:    recs.length,
      }
    }))
    setLoading(false)
  }

  return (
    <div>
      <button onClick={onBack} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4 transition-colors">
        <ArrowLeft size={15} /> Terug
      </button>

      <div className="flex items-center gap-3 mb-6">
        <div
          className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-bold flex-shrink-0"
          style={{ backgroundColor: cls.color }}
        >
          {cls.name[0]}
        </div>
        <div>
          <h2 className="font-semibold text-gray-900">{cls.name} — Aanwezigheidshistoriek</h2>
          <p className="text-sm text-gray-400">
            {tab === 'sessions' ? 'Laatste 30 sessies' : 'Heel schooljaar, per leerling'}
          </p>
        </div>
      </div>

      {/* Tabs: per session / per student (year overview) */}
      <div className="flex gap-1.5 mb-4">
        {([['sessions', 'Sessies'], ['students', 'Per leerling']] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              tab === key ? 'bg-primary-50 text-primary-700' : 'text-gray-500 hover:bg-gray-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'students' ? (
        <StudentStatsView cls={cls} />
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-gray-400">
          <Loader2 size={16} className="animate-spin" /> Laden…
        </div>
      ) : loadErr ? (
        // Before this branch existed, a failed load rendered "Nog geen
        // aanwezigheid geregistreerd voor deze klas" — a teacher would conclude
        // the register was never taken and mark it a second time.
        <LoadError error={loadErr} onRetry={loadSessions} retrying={loading} />
      ) : sessions.length === 0 ? (
        <div className="card p-8 text-center text-gray-400 text-sm">
          Nog geen aanwezigheid geregistreerd voor deze klas.
        </div>
      ) : (
        <div className="card divide-y divide-border overflow-hidden">
          {sessions.map(sess => {
            const dateLabel = format(new Date(sess.session_date), 'EEEE d MMMM yyyy', { locale: nl })
            const pct = sess.total ? Math.round((sess.present / sess.total) * 100) : 0
            return (
              <button
                key={sess.id}
                onClick={() => onSelectSession(sess)}
                className="w-full flex items-center gap-4 p-4 hover:bg-gray-50 transition-colors text-left"
              >
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm text-gray-900 first-letter:uppercase">{dateLabel}</p>
                  <p className="text-xs text-gray-400 mt-0.5">{sess.teacher_name}</p>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0 text-xs">
                  <span className="text-green-600 font-medium">{sess.present}✓</span>
                  {sess.absent  > 0 && <span className="text-red-500">{sess.absent}✗</span>}
                  {sess.late    > 0 && <span className="text-amber-500">{sess.late}⏰</span>}
                  {sess.excused > 0 && <span className="text-blue-500">{sess.excused}📋</span>}
                  <span className="text-gray-400 ml-1">{pct}%</span>
                </div>
                <ChevronRight size={14} className="text-gray-300 flex-shrink-0" />
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ─── StudentStatsView (year overview per student) ─────────────────────────────

interface StudentStat {
  id: string
  name: string
  present: number
  absent: number
  late: number
  excused: number
  total: number
  streak: boolean // absent in the 2 most recent sessions
}

function StudentStatsView({ cls }: { cls: ClassItem }) {
  const [rows,         setRows]         = useState<StudentStat[]>([])
  const [sessionCount, setSessionCount] = useState(0)
  const [loading,      setLoading]      = useState(true)
  const [loadErr,      setLoadErr]      = useState<unknown>(null)

  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  useEffect(() => { load() }, [])

  // A failed read used to count as "no records": every pupil 0 absences.
  async function load() {
    setLoading(true)
    setLoadErr(null)
    const fail = (e: unknown) => { console.error(e); setLoadErr(e); setLoading(false) }
    // All sessions of this class (the class itself is bound to one school year)
    const { data: sessions, error: sessErr } = await supabase
      .from('attendance_sessions')
      .select('id, session_date, attendance_records!inner(id)')
      .limit(1, { referencedTable: 'attendance_records' })
      .eq('class_id', cls.id)
      .order('session_date', { ascending: false })
    if (sessErr) return fail(sessErr)

    const sessionIds = (sessions ?? []).map((s: any) => s.id)
    setSessionCount(sessionIds.length)

    // Roster
    const { data: links, error: linksErr } = await supabase
      .from('class_students')
      .select('profiles(id, first_name, last_name)')
      .eq('class_id', cls.id)
    if (linksErr) return fail(linksErr)
    const students = (links ?? [])
      .map((l: any) => l.profiles)
      .filter(Boolean)
      .sort((a: any, b: any) => a.last_name.localeCompare(b.last_name))

    // Records — chunked so a full year × full class stays under PostgREST's row cap
    const records: { session_id: string; student_id: string; status: AttendanceStatus }[] = []
    for (let i = 0; i < sessionIds.length; i += 20) {
      const { data, error } = await supabase
        .from('attendance_records')
        .select('session_id, student_id, status')
        .in('session_id', sessionIds.slice(i, i + 20))
      if (error) return fail(error)
      records.push(...((data ?? []) as any))
    }

    const lastTwo = sessionIds.slice(0, 2)
    setRows(students.map((st: any) => {
      const mine = records.filter(r => r.student_id === st.id)
      const count = (s: AttendanceStatus) => mine.filter(r => r.status === s).length
      const streak = lastTwo.length === 2 &&
        lastTwo.every(sid => mine.some(r => r.session_id === sid && r.status === 'absent'))
      return {
        id: st.id,
        name: `${st.first_name} ${st.last_name}`,
        present: count('present'), absent: count('absent'),
        late: count('late'), excused: count('excused'),
        total: mine.length, streak,
      }
    }))
    setLoading(false)
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-gray-400">
        <Loader2 size={16} className="animate-spin" /> Laden…
      </div>
    )
  }

  if (loadErr) return <LoadError error={loadErr} onRetry={load} retrying={loading} />

  if (sessionCount === 0 || rows.length === 0) {
    return (
      <div className="card p-8 text-center text-gray-400 text-sm">
        Nog geen aanwezigheid geregistreerd voor deze klas.
      </div>
    )
  }

  return (
    <div>
      <p className="text-xs text-gray-400 mb-2">{sessionCount} sessies geregistreerd</p>
      <div className="card divide-y divide-border overflow-hidden">
        {rows.map(r => {
          const pct = r.total ? Math.round((r.present / r.total) * 100) : 0
          const pctColor = pct >= 80 ? 'text-green-600' : pct >= 60 ? 'text-amber-500' : 'text-red-500'
          return (
            <div key={r.id} className="flex items-center gap-3 px-4 py-3">
              <div className="w-7 h-7 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center text-xs font-semibold flex-shrink-0">
                {r.name.split(' ').map(n => n[0]).slice(0, 2).join('')}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-800 flex items-center gap-2 flex-wrap">
                  {r.name}
                  {r.streak && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded-full bg-red-50 text-red-600 border border-red-200">
                      <AlertTriangle size={10} /> laatste 2 sessies afwezig
                    </span>
                  )}
                </p>
                <p className="text-xs text-gray-400 mt-0.5">
                  {r.total === 0
                    ? 'Geen records'
                    : [
                        `${r.present}× aanwezig`,
                        r.absent  > 0 && `${r.absent}× afwezig`,
                        r.late    > 0 && `${r.late}× te laat`,
                        r.excused > 0 && `${r.excused}× verontschuldigd`,
                      ].filter(Boolean).join(' · ')}
                </p>
              </div>
              {r.total > 0 && (
                <span className={`text-sm font-semibold flex-shrink-0 ${pctColor}`}>{pct}%</span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ─── SessionDetailView ────────────────────────────────────────────────────────

function SessionDetailView({
  session, cls, onBack,
}: {
  session: SessionItem
  cls: ClassItem
  onBack: () => void
}) {
  const [records, setRecords] = useState<RecordItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState<unknown>(null)

  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  useEffect(() => { loadRecords() }, [])

  async function loadRecords() {
    setLoading(true)
    setLoadErr(null)
    const { data, error } = await supabase
      .from('attendance_records')
      .select('student_id, status, profiles!attendance_records_student_id_fkey(first_name, last_name)')
      .eq('session_id', session.id)
      .order('status')
    if (error) { console.error(error); setLoadErr(error); setLoading(false); return }

    setRecords(
      (data ?? []).map((r: any) => ({
        student_id:   r.student_id,
        student_name: r.profiles ? `${r.profiles.first_name} ${r.profiles.last_name}` : '—',
        status:       r.status,
      }))
    )
    setLoading(false)
  }

  const dateLabel = format(new Date(session.session_date), 'EEEE d MMMM yyyy', { locale: nl })

  return (
    <div>
      <button onClick={onBack} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4 transition-colors">
        <ArrowLeft size={15} /> Terug naar overzicht
      </button>

      <div className="flex items-center gap-3 mb-6">
        <div
          className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-bold flex-shrink-0"
          style={{ backgroundColor: cls.color }}
        >
          {cls.name[0]}
        </div>
        <div>
          <h2 className="font-semibold text-gray-900 first-letter:uppercase">{dateLabel}</h2>
          <p className="text-sm text-gray-400">{cls.name} · {session.teacher_name}</p>
        </div>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-4 gap-2 mb-4">
        {[
          { label: 'Aanwezig',  count: session.present,  color: 'text-green-600 bg-green-50' },
          { label: 'Afwezig',   count: session.absent,   color: 'text-red-500 bg-red-50'     },
          { label: 'Te laat',   count: session.late,     color: 'text-amber-500 bg-amber-50' },
          { label: 'Veront.',   count: session.excused,  color: 'text-blue-500 bg-blue-50'   },
        ].map(s => (
          <div key={s.label} className={`rounded-xl px-2 py-2 text-center ${s.color}`}>
            <div className="text-xl font-bold">{s.count}</div>
            <div className="text-xs font-medium">{s.label}</div>
          </div>
        ))}
      </div>

      {loadErr ? (
        <LoadError error={loadErr} onRetry={loadRecords} retrying={loading} />
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 py-8 text-gray-400">
          <Loader2 size={16} className="animate-spin" /> Laden…
        </div>
      ) : (
        <div className="card divide-y divide-border overflow-hidden">
          {records.map(rec => {
            const badge = STATUS_BADGE[rec.status]
            return (
              <div key={rec.student_id} className="flex items-center gap-3 px-4 py-3">
                <div className="w-7 h-7 rounded-full bg-gray-100 text-gray-600 flex items-center justify-center text-xs font-semibold flex-shrink-0">
                  {rec.student_name.split(' ').map(n => n[0]).slice(0, 2).join('')}
                </div>
                <span className="flex-1 text-sm text-gray-800">{rec.student_name}</span>
                <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${badge.color}`}>
                  {badge.label}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ─── MyRecordsView (student) ──────────────────────────────────────────────────

function MyRecordsView({
  profile, classes, onBack,
}: {
  profile: any
  classes: ClassItem[]
  onBack: () => void
}) {
  const [records,  setRecords]  = useState<any[]>([])
  const [loading,  setLoading]  = useState(true)
  const [loadErr,  setLoadErr]  = useState<unknown>(null)
  const [classFilter, setClassFilter] = useState<string>('all')

  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  useEffect(() => { loadMyRecords() }, [])

  async function loadMyRecords() {
    setLoading(true)
    setLoadErr(null)
    // Split into separate queries to avoid the nested-join + RLS silent-failure
    // gotcha: attendance_sessions RLS does a subquery to class_students (also
    // RLS-protected), which causes nested PostgREST joins to silently return [].

    // 1. My attendance records (whole year — a student has at most a few
    // hundred records, well under the PostgREST row cap)
    const { data: recs, error: recsErr } = await supabase
      .from('attendance_records')
      .select('status, session_id')
      .eq('student_id', profile.id)
    if (recsErr) { console.error(recsErr); setLoadErr(recsErr); setLoading(false); return }

    if (!recs || recs.length === 0) { setRecords([]); setLoading(false); return }

    // 2. The sessions those records belong to
    const sessionIds = Array.from(new Set(recs.map((r: any) => r.session_id)))
    const { data: sessions, error: sessErr } = await supabase
      .from('attendance_sessions')
      .select('id, session_date, class_id')
      .in('id', sessionIds)
      .order('session_date', { ascending: false })
    if (sessErr) { console.error(sessErr); setLoadErr(sessErr); setLoading(false); return }

    // 3. The classes for those sessions
    const classIds = Array.from(new Set((sessions ?? []).map((s: any) => s.class_id)))
    const { data: classRows, error: clsErr } = classIds.length
      ? await supabase.from('classes').select('id, name, color').in('id', classIds)
      : { data: [], error: null }
    if (clsErr) { console.error(clsErr); setLoadErr(clsErr); setLoading(false); return }

    // Merge into a flat structure mirroring the old shape
    const sessMap  = Object.fromEntries((sessions  ?? []).map((s: any) => [s.id, s]))
    const classMap = Object.fromEntries((classRows ?? []).map((c: any) => [c.id, c]))

    const merged = recs.map((r: any) => {
      const sess = sessMap[r.session_id]
      return {
        ...r,
        attendance_sessions: sess
          ? { ...sess, classes: classMap[sess.class_id] ?? null }
          : null,
      }
    }).sort((a: any, b: any) => {
      const da = a.attendance_sessions?.session_date ?? ''
      const db = b.attendance_sessions?.session_date ?? ''
      return db.localeCompare(da)
    })

    setRecords(merged)
    setLoading(false)
  }

  const filtered = classFilter === 'all'
    ? records
    : records.filter((r: any) => r.attendance_sessions?.class_id === classFilter)

  const totalPresent  = records.filter((r: any) => r.status === 'present').length
  const totalAbsent   = records.filter((r: any) => r.status === 'absent').length
  const pct = records.length ? Math.round((totalPresent / records.length) * 100) : 0

  return (
    <div>
      <button onClick={onBack} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4 transition-colors">
        <ArrowLeft size={15} /> Terug
      </button>

      <h2 className="font-semibold text-gray-900 mb-1">Mijn aanwezigheid</h2>
      <p className="text-sm text-gray-400 mb-5">
        {records.length} sessies · {pct}% aanwezig
        {totalAbsent > 0 && ` · ${totalAbsent}× afwezig`}
      </p>

      {/* Class filter */}
      {classes.length > 1 && (
        <div className="flex gap-1.5 flex-wrap mb-4">
          <button
            onClick={() => setClassFilter('all')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${classFilter === 'all' ? 'bg-primary-50 text-primary-700' : 'text-gray-500 hover:bg-gray-50'}`}
          >
            Alle
          </button>
          {classes.map(cls => (
            <button
              key={cls.id}
              onClick={() => setClassFilter(cls.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${classFilter === cls.id ? 'bg-primary-50 text-primary-700' : 'text-gray-500 hover:bg-gray-50'}`}
            >
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: cls.color }} />
              {cls.name}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-gray-400">
          <Loader2 size={16} className="animate-spin" /> Laden…
        </div>
      ) : loadErr ? (
        <LoadError error={loadErr} onRetry={loadMyRecords} retrying={loading} />
      ) : filtered.length === 0 ? (
        <div className="card p-8 text-center text-gray-400 text-sm">
          Geen aanwezigheidsrecords gevonden.
        </div>
      ) : (
        <div className="card divide-y divide-border overflow-hidden">
          {filtered.map((rec: any, i: number) => {
            const sess = rec.attendance_sessions
            const dateLabel = format(new Date(sess.session_date), 'EEE d MMM yyyy', { locale: nl })
            const badge = STATUS_BADGE[rec.status as AttendanceStatus]
            const cls = sess?.classes
            return (
              <div key={`${sess.class_id}_${sess.session_date}_${i}`} className="flex items-center gap-3 px-4 py-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-700 first-letter:uppercase">{dateLabel}</p>
                  {cls && (
                    <p className="text-xs text-gray-400 flex items-center gap-1 mt-0.5">
                      <span className="w-2 h-2 rounded-full inline-block" style={{ backgroundColor: cls.color }} />
                      {cls.name}
                    </p>
                  )}
                </div>
                <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${badge.color}`}>
                  {badge.label}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
