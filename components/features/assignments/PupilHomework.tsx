'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { CheckCircle2, ChevronDown, Clock, FileText } from 'lucide-react'
import { getDeadlineLabel, getSubmissionStatusBadge, isHandedInViaApp } from '@/lib/utils'
import { groupPupilHomework, type PupilHomework } from '@/lib/pupil-homework'

/** One homework row. `pupil`: in a pupil's own list. `subject`: name the class on the row. */
export function HomeworkRow({ a, sub, pupil = false, subject = false }: { a: any; sub?: any; pupil?: boolean; subject?: boolean }) {
  const viaApp = isHandedInViaApp(a)
  const dl = getDeadlineLabel(a.due_date, { canBeLate: pupil && viaApp && !sub })
  const sb = sub ? getSubmissionStatusBadge(sub.status) : null
  return (
    <Link href={`/huiswerk/${a.id}`} className="flex items-center gap-4 px-5 py-4 hover:bg-gray-50/70 transition-colors group">
      <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${sub ? 'bg-green-100' : viaApp ? 'bg-amber-50' : 'bg-gray-100'}`}>
        {sub ? <CheckCircle2 size={16} className="text-green-500"/>
          : viaApp ? <Clock size={16} className="text-amber-500"/>
          : <FileText size={16} className="text-gray-400"/>}
      </div>
      <div className="flex-1 min-w-0">
        <div className="font-medium text-sm text-gray-800 group-hover:text-primary-700 transition-colors line-clamp-2 break-words">{a.title}</div>
        {subject && (
          <div className="flex items-center gap-1.5 text-xs text-gray-500">
            <span className="h-2 w-2 rounded-full flex-shrink-0" style={{ backgroundColor: a.classes?.color ?? '#1B6B4A' }} aria-hidden />
            <span className="truncate">{a.classes?.name ?? '—'}</span>
          </div>
        )}
        <span className={`text-xs ${dl.color}`}>{dl.label}</span>
        {/* Pupils never receive drafts (RLS); staff must see which ones they are. */}
        {!a.is_published && <span className="ml-2 text-xs bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-medium">Concept</span>}
      </div>
      {sub?.is_late && <span className="badge flex-shrink-0 bg-red-100 text-red-700">Te laat</span>}
      {sb && <span className={`badge flex-shrink-0 ${sb.color}`}>{sb.label}</span>}
    </Link>
  )
}

/**
 * The pupil's list (often read by a parent): what is next comes first. Missed
 * work stays until it is handed in or graded, folded into one line so it does
 * not push this week's homework off the screen.
 */
export function PupilHomeworkSections({ homework, title = 'Te doen', subject = true }: { homework: PupilHomework; title?: string; subject?: boolean }) {
  const { todo, missed, past } = groupPupilHomework(homework)
  const rows = (items: any[]) => (
    <div className="divide-y divide-border">
      {items.map(a => <HomeworkRow key={a.id} a={a} sub={homework.submissions[a.id]} pupil subject={subject} />)}
    </div>
  )
  return (
    <>
      <section className="card overflow-hidden">
        <h2 className="px-5 py-3.5 border-b border-border font-semibold text-gray-800 text-sm">{title} ({todo.length})</h2>
        {todo.length > 0 ? rows(todo) : <p className="px-5 py-6 text-sm text-gray-500">Er staat geen nieuw huiswerk klaar.</p>}
      </section>
      {missed.length > 0 && <Fold id="gemist" title={`Nog in te dienen (${missed.length})`} className="text-red-600">{rows(missed)}</Fold>}
      {past.length > 0 && <Fold title={`Afgelopen (${past.length})`} className="text-gray-600">{rows(past)}</Fold>}
    </>
  )
}

function Fold({ id, title, className, children }: { id?: string; title: string; className: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null)
  // The dashboard links straight to the missed work (/huiswerk#gemist): open it.
  useEffect(() => {
    if (!id || window.location.hash !== `#${id}` || !ref.current) return
    ref.current.open = true
    ref.current.scrollIntoView({ block: 'center' })
  }, [id])
  return (
    <details ref={ref} id={id} className="card overflow-hidden group/fold">
      <summary className={`flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3.5 text-sm font-semibold hover:bg-gray-50/70 [&::-webkit-details-marker]:hidden ${className}`}>
        {title}
        <ChevronDown size={18} className="flex-shrink-0 transition-transform group-open/fold:rotate-180" aria-hidden />
      </summary>
      <div className="border-t border-border">{children}</div>
    </details>
  )
}
