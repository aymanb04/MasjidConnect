'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { format, parseISO } from 'date-fns'
import { nl } from 'date-fns/locale'
import { CheckCircle2, ClipboardCheck, Clock, Loader2, MapPin } from 'lucide-react'
import { supabase } from '@/lib/supabase/singleton'
import { inActiveYear } from '@/lib/utils'
import { groupClasses, sortClasses, withoutGroup } from '@/lib/class-order'
import { computeMyLessons, type Closure, type Lesson, type LessonTime } from '@/lib/my-lessons'

interface ClassRow { id: string; name: string; color: string; group_id: string | null; group_name?: string; created_at?: string; group_created_at?: string }
interface Loaded { classes: ClassRow[]; times: LessonTime[]; closures: Closure[]; done: Set<string>; /** taken by a colleague: look only */ taken: Set<string> }

const markUrl = (classId: string, date: string) => `/aanwezigheid?klas=${classId}&datum=${date}`

/** "Niveau 1 · Arabisch"; not the group twice when the class name starts with it. */
function label(c: ClassRow): string {
  if (!c.group_name) return c.name
  const subject = withoutGroup(c.name, c.group_name)
  return subject.toLowerCase() === c.group_name.toLowerCase() ? c.name : `${c.group_name} · ${subject}`
}

// First thing on a teacher's dashboard: the lesson of this moment, one tap away
// from its attendance. A school without lesson times gets the plain list of
// classes with the same button; that replaces "Mijn klassen" lower on the page
// (onTimetable), so the same classes are never listed twice.
export function MyLessonsCard({ teacherId, onTimetable }: { teacherId: string; onTimetable: (has: boolean) => void }) {
  const [data, setData] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const today = format(now, 'yyyy-MM-dd')

  // An installed app stays open for days: keep up with the clock.
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    let stale = false
    load(teacherId, today)
      .then(d => { if (!stale) { setData(d); setFailed(false); onTimetable(d.times.length > 0 || !d.classes.length) } })
      .catch(e => { console.error(e); if (!stale) { setFailed(true); onTimetable(true) } })   // hide the card: "Mijn klassen" is still there
    return () => { stale = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- onTimetable is a state setter wrapper; reload per person and per day
  }, [teacherId, today])

  const lessons = useMemo(() => data && computeMyLessons(
    data.times, Object.fromEntries(data.classes.map(c => [c.id, c.group_id])), data.closures, data.done, now,
  ), [data, now])

  if (failed) return null
  // Keeps its place while loading: a card that pops in moves the button under a finger.
  if (!data || !lessons) return (
    <div className="card mb-6 p-5 min-h-[9rem] flex items-center justify-center text-gray-300"><Loader2 size={18} className="animate-spin" /></div>
  )
  if (!data.classes.length) return null
  if (!data.times.length) return <ClassList classes={data.classes} done={data.done} taken={data.taken} today={today} />

  const byId = Object.fromEntries(data.classes.map(c => [c.id, c]))
  const { when, first, others, closedToday } = lessons

  return (
    <section className="card mb-6 p-5" aria-labelledby="mijn-lessen">
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <h2 id="mijn-lessen" className="font-semibold text-gray-900">Mijn lessen</h2>
        <span className="text-sm text-gray-500">{format(now, 'EEEE d MMMM', { locale: nl })}</span>
      </div>

      {when === 'later' || when === 'none' ? (
        <p className="text-sm text-gray-600 mb-3">
          {closedToday ? `Vandaag geen les: ${closedToday}.`
            : data.times.some(t => t.day_of_week === (now.getDay() + 6) % 7) ? 'Alle lessen van vandaag zijn opgenomen.'
            : 'Vandaag geen lessen.'}
        </p>
      ) : null}
      {when === 'none' && <p className="text-sm text-gray-500">Er staan geen volgende lessen gepland.</p>}

      {first && (
        <div className={`rounded-xl border p-4 ${when === 'now' ? 'border-primary-200 bg-primary-50/50' : when === 'over' ? 'border-amber-200 bg-amber-50/40' : 'border-border'}`}>
          <p className={`text-xs font-semibold mb-1 first-letter:uppercase ${when === 'now' ? 'text-primary-700' : when === 'over' ? 'text-amber-700' : 'text-gray-500'}`}>
            {when === 'now' ? 'Nu bezig'
              : when === 'today' ? 'Volgende les, vandaag'
              : when === 'over' ? 'Afgelopen, aanwezigheid nog niet opgenomen'
              : `Volgende les, ${format(parseISO(first.date), 'EEEE d MMMM', { locale: nl })}`}
          </p>
          <p className="font-semibold text-gray-900 break-words">{label(byId[first.classId])}</p>
          <p className="text-sm text-gray-600 flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
            <span className="flex items-center gap-1.5 tabular-nums"><Clock size={13} className="text-gray-400" /> {first.start}–{first.end}</span>
            {first.location && <span className="flex items-center gap-1.5 min-w-0"><MapPin size={13} className="text-gray-400 flex-shrink-0" /> {first.location}</span>}
          </p>
          {/* Attendance cannot be taken for a day that still has to come. */}
          {when !== 'later' && (first.done ? (
            <div className="flex items-center justify-between gap-3 mt-3 text-sm">
              <span className="flex items-center gap-1.5 text-green-700 font-medium"><CheckCircle2 size={15} /> Aanwezigheid opgenomen</span>
              <Link href={markUrl(first.classId, first.date)} className="text-primary-600 hover:text-primary-700 font-medium py-1">{data.taken.has(first.classId) ? 'Bekijken' : 'Aanpassen'}</Link>
            </div>
          ) : (
            <Link href={markUrl(first.classId, first.date)} className="btn-primary w-full sm:w-auto justify-center mt-3 py-3">
              <ClipboardCheck size={16} /> Aanwezigheid opnemen
            </Link>
          ))}
        </div>
      )}

      {others.length > 0 && (
        <div className="mt-4">
          <h3 className="text-xs font-semibold text-gray-500 mb-1">{when === 'later' ? 'Ook die dag' : 'Andere lessen vandaag'}</h3>
          <ul className="divide-y divide-border">
            {others.map((l, i) => <OtherLesson key={i} lesson={l} name={label(byId[l.classId])} canMark={when !== 'later'} taken={data.taken.has(l.classId)} />)}
          </ul>
        </div>
      )}
    </section>
  )
}

function OtherLesson({ lesson, name, canMark, taken }: { lesson: Lesson; name: string; canMark: boolean; taken: boolean }) {
  return (
    <li className="flex items-center gap-3 py-2 text-sm">
      <span className="flex-1 min-w-0">
        <span className="block font-medium text-gray-800 break-words">{name}</span>
        <span className="block text-xs text-gray-500">
          <span className="tabular-nums">{lesson.start}–{lesson.end}</span>{lesson.location && ` · ${lesson.location}`}
        </span>
      </span>
      {canMark && <MarkButton classId={lesson.classId} date={lesson.date} done={lesson.done} taken={taken} name={name} />}
    </li>
  )
}

function MarkButton({ classId, date, done, taken, name }: { classId: string; date: string; done: boolean; taken: boolean; name: string }) {
  return (
    <Link href={markUrl(classId, date)} aria-label={`Aanwezigheid ${!done ? 'opnemen' : taken ? 'bekijken' : 'aanpassen'}: ${name}`}
      className={`flex-shrink-0 flex items-center gap-1.5 min-h-[2.25rem] text-xs px-3 rounded-lg border font-medium transition-colors ${
        done ? 'border-green-200 bg-green-50 text-green-700 hover:bg-green-100'
             : 'border-primary-200 bg-primary-50 text-primary-700 hover:bg-primary-100'}`}>
      {done ? <><CheckCircle2 size={13} /> Opgenomen</> : <><ClipboardCheck size={13} /> Opnemen</>}
    </Link>
  )
}

function ClassList({ classes, done, taken, today }: { classes: ClassRow[]; done: Set<string>; taken: Set<string>; today: string }) {
  return (
    <section className="card mb-6 p-5" aria-labelledby="mijn-klassen">
      <div className="flex items-center justify-between">
        <h2 id="mijn-klassen" className="font-semibold text-gray-900">Mijn klassen</h2>
        <Link href="/klassen" className="text-sm text-primary-600 font-medium">Alles zien →</Link>
      </div>
      <p className="text-sm text-gray-500 mb-3">Aanwezigheid van vandaag opnemen</p>
      <div className="space-y-3">
        {groupClasses(classes).map(g => (
          <div key={g.name}>
            <h3 className="text-xs font-semibold text-gray-500 mb-0.5">{g.name}</h3>
            <ul className="divide-y divide-border">
              {g.items.map(c => (
                <li key={c.id} className="flex items-center gap-3 py-2 text-sm">
                  <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: c.color }} />
                  <Link href={`/klassen/${c.id}`} className="flex-1 min-w-0 font-medium text-gray-800 hover:text-primary-700 break-words">
                    {withoutGroup(c.name, c.group_name ?? '')}
                  </Link>
                  <MarkButton classId={c.id} date={today} done={done.has(c.id)} taken={taken.has(c.id)} name={label(c)} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}

async function load(teacherId: string, today: string): Promise<Loaded> {
  const { data: links, error } = await supabase.from('class_teachers')
    .select('classes(id, name, color, created_at, group_id, is_archived, groups(name, created_at), school_years(is_active))')
    .eq('teacher_id', teacherId)
  if (error) throw error
  const classes = sortClasses((links ?? []).map((r: any) => r.classes).filter((c: any) => c && !c.is_archived && inActiveYear(c))
    .map((c: any): ClassRow => ({ ...c, group_name: c.groups?.name, group_created_at: c.groups?.created_at })))
  const ids = classes.map(c => c.id)
  if (!ids.length) return { classes, times: [], closures: [], done: new Set(), taken: new Set() }

  const [times, closures, sessions] = await Promise.all([
    supabase.from('class_sessions').select('class_id, day_of_week, start_time, end_time, location').in('class_id', ids),
    supabase.from('calendar_events').select('title, starts_on, ends_on, audience, group_id').eq('is_closure', true).gte('ends_on', today),
    supabase.from('attendance_sessions').select('class_id, teacher_id, attendance_records!inner(id)')   // a list without marks is not taken
      .in('class_id', ids).eq('session_date', today).limit(1, { referencedTable: 'attendance_records' }),
  ])
  const failed = times.error ?? closures.error ?? sessions.error
  if (failed) throw failed
  return {
    classes, times: (times.data ?? []) as LessonTime[], closures: (closures.data ?? []) as Closure[],
    done: new Set((sessions.data ?? []).map((s: any) => s.class_id)),
    taken: new Set((sessions.data ?? []).filter((s: any) => s.teacher_id !== teacherId).map((s: any) => s.class_id)),
  }
}
