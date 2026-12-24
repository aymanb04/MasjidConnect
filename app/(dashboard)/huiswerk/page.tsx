'use client'

import { useEffect, useState } from 'react'
import { getSupabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { PageLoader, EmptyState, LoadError } from '@/components/ui/PageShell'
import { FileText } from 'lucide-react'
import { groupPupilHomework, loadPupilHomework } from '@/lib/pupil-homework'
import { HomeworkRow, PupilHomeworkSections } from '@/components/features/assignments/PupilHomework'
import CreateAssignmentButton from '@/components/features/assignments/CreateAssignmentButton'

export default function HuiswerkPage() {
  const { profile, loading: profileLoading } = useProfile()
  const [assignments, setAssignments] = useState<any[]>([])
  const [mySubmissions, setMySubmissions] = useState<Record<string, any>>({})
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState<unknown>(null)

  useEffect(() => {
    if (!profile) return
    loadData()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [profile])

  async function loadData() {
    const supabase = getSupabase()
    setLoading(true)
    setLoadErr(null)
    let data: any[] = []

    if (profile!.role === 'student') {
      const { data: hw, error: hwErr } = await loadPupilHomework(profile!.id)
      if (hwErr) { console.error(hwErr); setLoadErr(hwErr); setLoading(false); return }
      data = hw.assignments
      setMySubmissions(hw.submissions)
    } else if (profile!.role === 'teacher') {
      const { data: t, error: tErr } = await supabase.from('class_teachers').select('class_id').eq('teacher_id', profile!.id)
      if (tErr) { console.error(tErr); setLoadErr(tErr); setLoading(false); return }
      const ids = t?.map((x: any) => x.class_id) ?? []
      if (ids.length > 0) {
        const { data: a, error: aErr } = await supabase.from('assignments').select('*, classes(name, color, groups(name), school_years(name))').in('class_id', ids).order('created_at', { ascending: false })
        if (aErr) { console.error(aErr); setLoadErr(aErr); setLoading(false); return }
        data = a ?? []
      }
    } else {
      const { data: a, error: aErr } = await supabase.from('assignments').select('*, classes(name, color, groups(name), school_years(name))').order('created_at', { ascending: false })
      if (aErr) { console.error(aErr); setLoadErr(aErr); setLoading(false); return }
      data = a ?? []
    }

    setAssignments(data)
    setLoading(false)
  }

  if (profileLoading || loading) return <PageLoader />
  if (loadErr) return (
    <div className="animate-slide-up">
      <div className="page-header"><h1 className="page-title">Huiswerk</h1></div>
      <LoadError error={loadErr} onRetry={loadData} retrying={loading} />
    </div>
  )

  if (profile?.role === 'student') {
    const homework = { assignments, submissions: mySubmissions }
    const { todo, missed } = groupPupilHomework(homework)
    return (
      <div className="animate-slide-up">
        <div className="page-header">
          <h1 className="page-title">Huiswerk</h1>
          <p className="page-subtitle">{todo.length + missed.length} openstaand</p>
        </div>
        {assignments.length === 0
          ? <EmptyState icon={<FileText size={40}/>} title="Geen huiswerk gevonden"/>
          : <div className="space-y-6"><PupilHomeworkSections homework={homework} /></div>}
      </div>
    )
  }

  const isTeacher = ['teacher','admin','super_admin'].includes(profile?.role ?? '')

  const byClass: Record<string, { name: string; color: string; group: string | null; year: string | null; items: any[] }> = {}
  assignments.forEach(a => {
    if (!byClass[a.class_id]) byClass[a.class_id] = {
      name: a.classes?.name ?? '—',
      color: a.classes?.color ?? '#1B6B4A',
      group: a.classes?.groups?.name ?? null,
      year: a.classes?.school_years?.name ?? null,
      items: [],
    }
    byClass[a.class_id].items.push(a)
  })

  return (
    <div className="animate-slide-up">
      <div className="page-header flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">Huiswerk</h1>
          <p className="page-subtitle">{assignments.length} opdrachten</p>
        </div>
        {isTeacher && <CreateAssignmentButton onCreated={loadData} />}
      </div>

      {assignments.length === 0 ? (
        <EmptyState icon={<FileText size={40}/>} title="Geen huiswerk gevonden"/>
      ) : (
        <div className="space-y-6">
          {Object.entries(byClass).map(([classId, group]) => (
            <div key={classId} className="card overflow-hidden">
              <div className="px-5 py-3.5 border-b border-border flex items-center gap-2.5" style={{ borderLeftWidth: '3px', borderLeftColor: group.color }}>
                <div className="w-6 h-6 rounded-md flex items-center justify-center text-white text-xs font-bold flex-shrink-0" style={{ backgroundColor: group.color }}>{group.name[0]}</div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-gray-800 text-sm">{group.name}</div>
                  {(group.group || group.year) && (
                    <div className="text-xs text-gray-400 leading-tight">
                      {[group.group, group.year].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
                <span className="text-xs text-gray-400 flex-shrink-0">{group.items.length} opdracht{group.items.length !== 1 ? 'en' : ''}</span>
              </div>
              <div className="divide-y divide-border">
                {group.items.map((a: any) => <HomeworkRow key={a.id} a={a} />)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
