'use client'

import { useEffect, useState } from 'react'
import { getSupabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import { dueInfo, formatDate, type DueBucket, isHandedInViaApp } from '@/lib/utils'
import { BookOpen, FileText, GraduationCap, Users, Clock, CheckCircle2, AlertCircle, MessageSquare } from 'lucide-react'
import Link from 'next/link'
import { groupPupilHomework, loadPupilHomework } from '@/lib/pupil-homework'
import { AnnouncementsCard } from '@/components/features/announcements/AnnouncementsCard'
import { AttendanceAlertsCard } from '@/components/features/attendance/AttendanceAlertsCard'
import { MyLessonsCard } from '@/components/features/attendance/MyLessonsCard'
import { StudentNotesCard } from '@/components/features/notes/StudentNotesCard'
import { RecentNotesCard } from '@/components/features/notes/RecentNotesCard'
import { WeekSummaryCard } from '@/components/features/weekly/WeekSummaryCard'

const DUE_GROUPS: { bucket: DueBucket; title: string; head: string; dot: string; row: string; when: string }[] = [
  { bucket: 'week',  title: 'Deze week',       head: 'text-amber-700', dot: 'bg-amber-500', row: 'border-border',               when: 'text-amber-700' },
  { bucket: 'later', title: 'Later',           head: 'text-gray-600',  dot: 'bg-gray-400',  row: 'border-border',               when: 'text-gray-600' },
  { bucket: 'none',  title: 'Zonder deadline', head: 'text-gray-500',  dot: 'bg-gray-300',  row: 'border-border',               when: 'text-gray-500' },
]

export default function DashboardPage() {
  const { profile, loading: profileLoading } = useProfile()
  const [data, setData] = useState<any>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [hasTimetable, setHasTimetable] = useState(true)

  useEffect(() => {
    if (!profile) return
    setLoading(true)
    loadData()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [profile])

  async function loadData() {
    const supabase = getSupabase()
    const role = profile!.role

    setError(null)
    // One round-trip for the counts and lists (migration 20).
    // A pupil's homework comes from the same loader as the Huiswerk page: the
    // payload only holds the five OLDEST open tasks, so missed work hid this week's.
    const [{ data: d, error: rpcError }, homework] = await Promise.all([
      supabase.rpc('get_dashboard_data'),
      role === 'student' ? loadPupilHomework(profile!.id) : null,
    ])
    // Uploads that broke off. The payload counts them as handed in, so say it.
    let unfinished: { id: string; title: string }[] = [], draftCount = 0
    if (role === 'student') {
      const { data: drafts, error: draftErr } = await supabase.from('submissions')
        .select('assignment_id, assignments(title, allow_file_submission, allow_text_submission)').eq('student_id', profile!.id).eq('status', 'draft')
      if (draftErr) console.error(draftErr)   // extra line only: the dashboard itself still loads
      draftCount = drafts?.length ?? 0
      unfinished = (drafts ?? []).filter((s: any) => s.assignments && isHandedInViaApp(s.assignments)).map((s: any) => ({ id: s.assignment_id, title: s.assignments.title }))
    }
    if (rpcError || !d) {
      console.error(rpcError)
      setError(rpcError ?? new Error('empty dashboard payload'))
      setLoading(false)
      return
    }

    if (role === 'student') {
      if (homework!.error) { console.error(homework!.error); setError(homework!.error); setLoading(false); return }
      const { todo, missed } = groupPupilHomework(homework!.data)
      setData({
        enrollments: (d.classes ?? []).map((c: any) => ({ classes: c })),
        // A broken-off upload has its own notice above the card.
        assignments: todo.filter(a => !unfinished.some(u => u.id === a.id)).slice(0, 5),
        missedCount: missed.length,
        openCount: todo.length + missed.length,
        submittedCount: Math.max(0, (d.submitted_count ?? 0) - draftCount),
        unfinished,
        // Leeg zolang migratie 40 niet gedraaid is -- de kaart toont dan niets
        // in plaats van te breken.
        notes: d.notes ?? [],
      })
    } else if (role === 'teacher') {
      setData({
        teachingClasses: (d.classes ?? []).map((c: any) => ({ classes: c })),
        assignmentCount: d.assignment_count,
        submissionCount: d.to_grade_count,
      })
    } else if (role === 'super_admin') {
      setData({ classCount: d.class_count, teacherCount: d.teacher_count, studentCount: d.student_count, tenantCount: d.tenant_count })
    } else {
      setData({
        classCount: d.class_count, teacherCount: d.teacher_count, studentCount: d.student_count,
        recentNotes: d.recent_notes ?? [], notesLast7d: d.notes_last_7d ?? 0,
      })
    }
    setLoading(false)
  }

  if (profileLoading || loading) return <PageLoader />
  if (error) return (
    <div className="animate-slide-up">
      <div className="page-header">
        <h1 className="page-title">Salam {profile?.first_name} 👋</h1>
      </div>
      <LoadError error={error} onRetry={() => { setLoading(true); loadData() }} retrying={loading} />
    </div>
  )

  const role = profile?.role

  if (role === 'student') {
    const { enrollments, assignments, missedCount, openCount, submittedCount, notes, unfinished } = data
    return (
      <div className="animate-slide-up">
        <div className="page-header">
          <h1 className="page-title">Salam {profile?.first_name} 👋</h1>
          <p className="page-subtitle">Overzicht van jouw leeractiviteiten</p>
        </div>
        <AnnouncementsCard profile={profile!} />
        <StudentNotesCard notes={notes} />
        {(unfinished ?? []).map((u: any) => (
          <Link key={u.id} href={`/huiswerk/${u.id}`} role="status"
            className="mb-4 block rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:border-amber-300">
            <strong>{u.title}</strong> is nog niet ingediend: het versturen is niet gelukt. Tik hier om het opnieuw te proberen.
          </Link>
        ))}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
          <Link href="/klassen" className="stat-card hover:border-primary-200 transition-colors"><div className="stat-icon bg-primary-50"><GraduationCap className="text-primary-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{enrollments?.length ?? 0}</div><div className="text-sm text-gray-500">Klassen</div></div></Link>
          <Link href="/huiswerk" className="stat-card hover:border-primary-200 transition-colors"><div className="stat-icon bg-amber-50"><Clock className="text-amber-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{openCount ?? assignments?.length ?? 0}</div><div className="text-sm text-gray-500">Openstaand huiswerk</div></div></Link>
          <Link href="/huiswerk" className="stat-card hover:border-primary-200 transition-colors"><div className="stat-icon bg-blue-50"><CheckCircle2 className="text-blue-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{submittedCount ?? 0}</div><div className="text-sm text-gray-500">Ingediende taken</div></div></Link>
        </div>
        <div className="card p-6 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-gray-900">Openstaand huiswerk</h2>
            <Link href="/huiswerk" className="text-sm text-primary-600 hover:text-primary-700 font-medium">Alles zien →</Link>
          </div>
          {!assignments?.length ? (missedCount > 0 ? (
            <p className="py-4 text-sm text-gray-500">Er staat geen nieuw huiswerk klaar.</p>
          ) : (
            <div className="text-center py-8"><CheckCircle2 size={32} className="mx-auto mb-2 text-green-400"/><p className="text-sm text-gray-400">{unfinished?.length ? 'Geen ander openstaand huiswerk.' : 'Geen openstaand huiswerk!'}</p></div>
          )) : (
            /* Grouped by when it is due, soonest first: a pupil (and the parent
               next to them) sees what is for this week without reading dates. */
            <div className="space-y-5">
              {DUE_GROUPS.map(g => {
                const items = assignments
                  .map((a: any) => ({ a, due: dueInfo(a.due_date) }))
                  .filter((x: any) => x.due.bucket === g.bucket)
                if (!items.length) return null
                return (
                  <section key={g.bucket}>
                    <h3 className={`mb-2 flex items-center gap-1.5 text-xs font-semibold ${g.head}`}>
                      <span className={`h-2 w-2 rounded-full ${g.dot}`} aria-hidden /> {g.title}
                    </h3>
                    <div className="space-y-2">
                      {items.map(({ a, due }: any) => (
                        <Link key={a.id} href={`/huiswerk/${a.id}`} className={`flex items-center justify-between gap-3 p-3.5 rounded-xl border hover:border-primary-200 hover:bg-primary-50/30 transition-all group ${g.row}`}>
                          <div className="min-w-0">
                            <div className="font-medium text-gray-800 text-sm group-hover:text-primary-700">{a.title}</div>
                            <div className="text-xs text-gray-400">{a.classes?.name}</div>
                          </div>
                          {a.due_date ? (
                            <div className="flex-shrink-0 text-right">
                              <div className={`text-xs font-semibold ${g.when}`}>{due.text}</div>
                              <div className="text-[11px] text-gray-400">{formatDate(a.due_date)}</div>
                            </div>
                          ) : <span className="text-xs font-medium text-gray-400">Geen deadline</span>}
                        </Link>
                      ))}
                    </div>
                  </section>
                )
              })}
            </div>
          )}
          {missedCount > 0 && (
            <Link href="/huiswerk#gemist" className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/40 p-3.5 text-sm font-medium text-red-600 hover:border-red-300">
              Nog in te dienen ({missedCount}) <span aria-hidden>→</span>
            </Link>
          )}
        </div>
        <div className="card p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-gray-900">Mijn klassen</h2>
            <Link href="/klassen" className="text-sm text-primary-600 hover:text-primary-700 font-medium">Alles zien →</Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {enrollments?.map((e: any) => (
              <Link key={e.classes?.id} href={`/klassen/${e.classes?.id}`} className="flex items-center gap-3 p-3.5 rounded-xl border border-border hover:border-primary-200 hover:bg-primary-50/30 transition-all">
                <div className="w-9 h-9 rounded-lg flex items-center justify-center text-white text-sm font-bold" style={{ backgroundColor: e.classes?.color ?? '#1B6B4A' }}>{e.classes?.name?.[0]}</div>
                <span className="font-medium text-gray-800 text-sm">{e.classes?.name}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    )
  }

  if (role === 'teacher') {
    const { teachingClasses, assignmentCount, submissionCount } = data
    return (
      <div className="animate-slide-up">
        <div className="page-header">
          <h1 className="page-title">Salam {profile?.first_name} 👋</h1>
          <p className="page-subtitle">Overzicht van uw klassen</p>
        </div>
        <MyLessonsCard teacherId={profile!.id} onTimetable={setHasTimetable} />
        <AnnouncementsCard profile={profile!} />
        <AttendanceAlertsCard profile={profile!} />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
          <Link href="/klassen" className="stat-card hover:border-primary-200 transition-colors"><div className="stat-icon bg-primary-50"><GraduationCap className="text-primary-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{teachingClasses?.length ?? 0}</div><div className="text-sm text-gray-500">Mijn klassen</div></div></Link>
          <Link href="/huiswerk" className="stat-card hover:border-primary-200 transition-colors"><div className="stat-icon bg-blue-50"><FileText className="text-blue-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{assignmentCount ?? 0}</div><div className="text-sm text-gray-500">Opdrachten aangemaakt</div></div></Link>
          <Link href="/huiswerk" className="stat-card hover:border-primary-200 transition-colors"><div className="stat-icon bg-amber-50"><AlertCircle className="text-amber-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{submissionCount ?? 0}</div><div className="text-sm text-gray-500">Te beoordelen taken</div></div></Link>
        </div>
        {/* Without lesson times MyLessonsCard already lists the classes. */}
        {hasTimetable && <div className="card p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-gray-900">Mijn klassen</h2>
            <Link href="/klassen" className="text-sm text-primary-600 font-medium">Alles zien →</Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {teachingClasses?.map((e: any) => (
              <Link key={e.classes?.id} href={`/klassen/${e.classes?.id}`} className="flex items-center gap-3 p-3.5 rounded-xl border border-border hover:border-primary-200 hover:bg-primary-50/30 transition-all">
                <div className="w-9 h-9 rounded-lg flex items-center justify-center text-white text-sm font-bold" style={{ backgroundColor: e.classes?.color ?? '#1B6B4A' }}>{e.classes?.name?.[0]}</div>
                <span className="font-medium text-gray-800 text-sm">{e.classes?.name}</span>
              </Link>
            ))}
          </div>
        </div>}
      </div>
    )
  }

  if (role === 'leerlingenbegeleiding') {
    const { studentCount, classCount } = data
    return (
      <div className="animate-slide-up">
        <div className="page-header">
          <h1 className="page-title">Salam {profile?.first_name} 👋</h1>
          <p className="page-subtitle">Leerlingenbegeleiding</p>
        </div>
        <AnnouncementsCard profile={profile!} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-8">
          <div className="stat-card"><div className="stat-icon bg-amber-50"><Users className="text-amber-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{studentCount ?? 0}</div><div className="text-sm text-gray-500">Leerlingen</div></div></div>
          <div className="stat-card"><div className="stat-icon bg-primary-50"><GraduationCap className="text-primary-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{classCount ?? 0}</div><div className="text-sm text-gray-500">Klassen</div></div></div>
        </div>
        <Link href="/dossiers" className="card-hover p-6 flex items-center gap-4">
          <div className="stat-icon bg-purple-50"><FileText className="text-purple-600" size={22}/></div>
          <div><div className="font-semibold text-gray-900">Leerlingendossiers</div><div className="text-sm text-gray-500 mt-0.5">Dossiers, notities en documenten van alle leerlingen</div></div>
        </Link>
      </div>
    )
  }

  if (role === 'super_admin') {
    const { classCount, teacherCount, studentCount, tenantCount } = data
    return (
      <div className="animate-slide-up">
        <div className="page-header">
          <h1 className="page-title">Salam {profile?.first_name} 👋</h1>
          <p className="page-subtitle">Platform overzicht</p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
          <Link href="/superadmin" className="stat-card hover:border-primary-200 transition-colors"><div className="stat-icon bg-purple-50"><Users className="text-purple-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{tenantCount ?? 0}</div><div className="text-sm text-gray-500">Moskeeën</div></div></Link>
          <Link href="/klassen" className="stat-card hover:border-primary-200 transition-colors"><div className="stat-icon bg-primary-50"><GraduationCap className="text-primary-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{classCount ?? 0}</div><div className="text-sm text-gray-500">Klassen</div></div></Link>
          <div className="stat-card"><div className="stat-icon bg-blue-50"><BookOpen className="text-blue-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{teacherCount ?? 0}</div><div className="text-sm text-gray-500">Leerkrachten</div></div></div>
          <div className="stat-card"><div className="stat-icon bg-amber-50"><Users className="text-amber-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{studentCount ?? 0}</div><div className="text-sm text-gray-500">Leerlingen</div></div></div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Link href="/superadmin" className="card-hover p-6 flex items-center gap-4"><div className="stat-icon bg-purple-50"><Users className="text-purple-600" size={22}/></div><div><div className="font-semibold text-gray-900">Moskeeën beheren</div><div className="text-sm text-gray-500 mt-0.5">Tenants, gebruikers en abonnementen</div></div></Link>
          <Link href="/klassen" className="card-hover p-6 flex items-center gap-4"><div className="stat-icon bg-primary-50"><GraduationCap className="text-primary-600" size={22}/></div><div><div className="font-semibold text-gray-900">Alle klassen</div><div className="text-sm text-gray-500 mt-0.5">Klassen over alle moskeeën</div></div></Link>
        </div>
      </div>
    )
  }

  const { classCount, teacherCount, studentCount, recentNotes, notesLast7d } = data
  return (
    <div className="animate-slide-up">
      <div className="page-header">
        <h1 className="page-title">Salam {profile?.first_name} 👋</h1>
        <p className="page-subtitle">Overzicht van uw school</p>
      </div>
      {/* The week's priorities come first (asked by the school, 2026-12-07). */}
      {role === 'admin' && profile?.tenant_id && <WeekSummaryCard tenantId={profile.tenant_id} />}
      {/* Boven de mededelingen. Dit is de "melding" waar de school
          om vroeg, en ze moet zonder scrollen te zien zijn. Onder de
          mededelingen begon ze op y=813 van een scherm van 900 -- gemeten, niet
          geschat. Een beheerder schrijft de mededelingen zelf; hij hoeft ze
          niet te lezen, en een nota over een kind wel. */}
      <RecentNotesCard notes={recentNotes} countLast7d={notesLast7d} />
      <AnnouncementsCard profile={profile!} />
      <AttendanceAlertsCard profile={profile!} />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
        <Link href="/klassen" className="stat-card hover:border-primary-200 transition-colors"><div className="stat-icon bg-primary-50"><GraduationCap className="text-primary-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{classCount ?? 0}</div><div className="text-sm text-gray-500">Actieve klassen</div></div></Link>
        <Link href="/beheer" className="stat-card hover:border-primary-200 transition-colors"><div className="stat-icon bg-blue-50"><BookOpen className="text-blue-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{teacherCount ?? 0}</div><div className="text-sm text-gray-500">Leerkrachten</div></div></Link>
        <Link href="/beheer" className="stat-card hover:border-primary-200 transition-colors"><div className="stat-icon bg-amber-50"><Users className="text-amber-600" size={22}/></div><div><div className="text-2xl font-semibold text-gray-900">{studentCount ?? 0}</div><div className="text-sm text-gray-500">Leerlingen</div></div></Link>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Link href="/klassen" className="card-hover p-6 flex items-center gap-4"><div className="stat-icon bg-primary-50"><GraduationCap className="text-primary-600" size={22}/></div><div><div className="font-semibold text-gray-900">Klassen beheren</div><div className="text-sm text-gray-500 mt-0.5">Klassen, leerlingen en leerkrachten</div></div></Link>
        <Link href="/beheer" className="card-hover p-6 flex items-center gap-4"><div className="stat-icon bg-blue-50"><Users className="text-blue-600" size={22}/></div><div><div className="font-semibold text-gray-900">Gebruikers beheren</div><div className="text-sm text-gray-500 mt-0.5">Accounts en uitnodigingen</div></div></Link>
      </div>
    </div>
  )
}
