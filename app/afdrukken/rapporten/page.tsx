'use client'

// Printing rapporten: one card (?ids=<id>) or a whole semester (?semester=1),
// each on its own A4 page, so a school gets one PDF per group to hand out.
//
// A top-level route, outside the dashboard layout, on purpose. The layout is a
// fixed-height box with a scrolling <main>; printing from inside it clipped the
// rapport to that box, and the third subject and the signature lines never
// reached the paper (found in the rapport dry run, 2026-10-31).

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { getSupabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import RapportDocument from '@/components/features/rapport/RapportDocument'
import type { RapportMode } from '@/lib/rapport-marks'
import { loadGoals, loadGoalMarks, goalsForLine, type Goal, type GoalMark, type RapportKind } from '@/lib/rapport-goals'
import PrintButton from '@/components/features/rapport/PrintButton'
import { loginWithReturn } from '@/lib/login-next'
import Link from 'next/link'
import { ArrowLeft, Loader2 } from 'lucide-react'

type Card = {
  id: string; student_id: string; school_year_id: string; tenant_id: string
  semester: 1 | 2; status: 'draft' | 'published'; level_snapshot: string | null
  mode: RapportMode
  kind: RapportKind
}
type Line = { id: string; rapport_card_id: string; class_id: string; subject_snapshot: string | null; result: number | null; comment: string | null; mark: string | null; s1_result: number | null; s2_result: number | null; s1_mark: string | null; s2_mark: string | null }

const STAFF = ['admin', 'super_admin', 'teacher', 'leerlingenbegeleiding']

// .in() with a few hundred ids still fits a URL, but a bigger school would not.
async function inChunks<T>(ids: string[], q: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await q(ids.slice(i, i + 100))
    if (error) throw error
    out.push(...(data ?? []))
  }
  return out
}

/** A pupil in two groups ("Groep 1 / Groep 2") belongs to the print of each. */
const groupsOf = (c: { level_snapshot: string | null }) => (c.level_snapshot || '').split(' / ')

export default function RapportenAfdrukkenPage() {
  const { profile, loading: profileLoading } = useProfile()
  const router = useRouter()

  const [cards, setCards]     = useState<Card[]>([])
  const [lines, setLines]     = useState<Line[]>([])
  const [names, setNames]     = useState<Record<string, { first_name: string; last_name: string }>>({})
  const [tenant, setTenant]   = useState<any>(null)
  const [years, setYears]     = useState<Record<string, string>>({})
  const [goals, setGoals]     = useState<Goal[]>([])
  const [goalMarks, setGoalMarks] = useState<GoalMark[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr]         = useState<string | null>(null)
  const [group, setGroup]     = useState('')               // '' = all groups
  const [withDrafts, setWithDrafts] = useState(false)
  // A rapport is A4 wide (210mm ≈ 794px). Between phone and A4 width (a tablet)
  // the sheet is scaled to the screen. A phone (≤640px) gets RapportDocument's own
  // phone layout at full size: scaling that as well left the text at 5px.
  const [fit, setFit] = useState(1)
  useEffect(() => {
    const measure = () => setFit(window.innerWidth <= 640 ? 1 : Math.min(1, (window.innerWidth - 16) / 794))
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  useEffect(() => {
    if (profileLoading) return
    if (!profile) { router.replace(loginWithReturn()); return }
    load().catch(e => { console.error(e); setErr('Rapporten laden mislukt. Probeer het opnieuw.'); setLoading(false) })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once the profile is known
  }, [profileLoading, profile, router])

  async function load() {
    const supabase = getSupabase()
    const params = new URLSearchParams(window.location.search)
    const ids = (params.get('ids') ?? '').split(',').filter(Boolean)
    const semester = Number(params.get('semester'))
    const kind: RapportKind = params.get('kind') === 'doelen' ? 'doelen' : params.get('kind') === 'eind' ? 'eind' : 'cijfer'

    let list: Card[] = []
    const cols = 'id, student_id, school_year_id, tenant_id, semester, status, level_snapshot, mode, kind'
    if (ids.length) {
      // RLS: a pupil gets their own card only once it is published.
      list = await inChunks<Card>(ids, c => supabase.from('rapport_cards').select(cols).in('id', c))
    } else if ((semester === 1 || semester === 2) && STAFF.includes(profile!.role)) {
      const { data: yr, error: yErr } = await supabase.from('school_years')
        .select('id').eq('tenant_id', profile!.tenant_id).eq('is_active', true).maybeSingle()
      if (yErr) throw yErr
      if (yr) {
        const { data, error } = await supabase.from('rapport_cards').select(cols)
          .eq('tenant_id', profile!.tenant_id).eq('school_year_id', yr.id).eq('semester', semester).eq('kind', kind)
        if (error) throw error
        list = (data ?? []) as Card[]
      }
    }

    const cardIds = list.map(c => c.id)
    const [ln, ppl] = await Promise.all([
      inChunks<Line>(cardIds, c => supabase.from('rapport_lines')
        .select('id, rapport_card_id, class_id, subject_snapshot, result, comment, mark, s1_result, s2_result, s1_mark, s2_mark').in('rapport_card_id', c)),
      inChunks<any>(Array.from(new Set(list.map(c => c.student_id))), c => supabase.from('profiles')
        .select('id, first_name, last_name').in('id', c)),
    ])
    const yearIds = Array.from(new Set(list.map(c => c.school_year_id)))
    const [{ data: tn, error: tnErr }, { data: yrs, error: yrsErr }] = await Promise.all([
      supabase.from('tenants').select('name, address, city, email, logo_url, logo_bg').eq('id', profile!.tenant_id).maybeSingle(),
      yearIds.length ? supabase.from('school_years').select('id, name').in('id', yearIds) : Promise.resolve({ data: [] as any[], error: null }),
    ])
    // Caught by the caller: better no print than report cards without the school's name.
    if (tnErr || yrsErr) throw tnErr || yrsErr

    // Dagelijks werk: the goals (drafts show them as they are now) and the marks.
    const doelenCards = new Set(list.filter(c => c.kind === 'doelen').map(c => c.id))
    if (doelenCards.size) {
      const dl = ln.filter(l => doelenCards.has(l.rapport_card_id))
      const sems = Array.from(new Set(list.filter(c => c.kind === 'doelen').map(c => c.semester)))
      const classIds = Array.from(new Set(dl.map(l => l.class_id)))
      const [g, m] = await Promise.all([
        Promise.all(sems.map(s => loadGoals(classIds, s))).then(x => x.flat()),
        loadGoalMarks(dl.map(l => l.id)),
      ])
      setGoals(g); setGoalMarks(m)
    }

    setCards(list)
    setLines(ln)
    setNames(Object.fromEntries(ppl.map((p: any) => [p.id, p])))
    setTenant(tn ?? null)
    setYears(Object.fromEntries((yrs ?? []).map((y: any) => [y.id, y.name])))
    // One card asked for by id: print it whatever its status. A whole semester:
    // only what families may see, unless the admin asks for the drafts too.
    setWithDrafts(ids.length > 0 || !list.some(c => c.status === 'published'))
    setLoading(false)
  }

  const groups = useMemo(
    () => Array.from(new Set(cards.flatMap(c => groupsOf(c)))).sort((a, b) => a.localeCompare(b, 'nl', { numeric: true })),
    [cards],
  )

  const shown = useMemo(() => cards
    .filter(c => withDrafts || c.status === 'published')
    .filter(c => !group || groupsOf(c).includes(group))
    .sort((a, b) =>
      (a.level_snapshot || '').localeCompare(b.level_snapshot || '', 'nl') ||
      (names[a.student_id]?.last_name ?? '').localeCompare(names[b.student_id]?.last_name ?? '', 'nl') ||
      (names[a.student_id]?.first_name ?? '').localeCompare(names[b.student_id]?.first_name ?? '', 'nl')),
  [cards, withDrafts, group, names])

  const drafts = shown.filter(c => c.status === 'draft').length

  if (profileLoading || (loading && !err)) {
    return <div className="flex h-dvh items-center justify-center text-sm text-gray-500 gap-2"><Loader2 size={16} className="animate-spin" /> Laden…</div>
  }

  return (
    <div className="afdruk">
      <style>{`
        body { background:#e5e7eb; }
        .afdruk .rapport-doc { margin:0 auto 16px; box-shadow:0 1px 4px rgba(0,0,0,.15); }
        @media print {
          body { background:#fff; }
          .no-print { display:none !important; }
          .afdruk .rapport-doc { margin:0; box-shadow:none; break-after:page; }
          .afdruk .rapport-doc:last-child { break-after:auto; }
          .afdruk-docs { zoom:1 !important; }
          @page { size:A4; margin:0; }
        }
      `}</style>

      <div className="print-toolbar no-print sticky top-0 z-10 bg-white border-b border-gray-200 mb-4 flex flex-wrap items-center gap-3">
        {/* This page opens in its own tab or, in the installed app, over the app: without a link there was no way back. */}
        <Link href={cards.length === 1 ? `/rapporten/${cards[0].id}` : '/rapporten'} className="btn-secondary text-sm flex items-center gap-1.5">
          <ArrowLeft size={14} /> Terug
        </Link>
        <PrintButton disabled={!shown.length} />
        {groups.length > 1 && (
          <select value={group} onChange={e => setGroup(e.target.value)} className="input text-sm py-1.5 w-auto max-w-full">
            <option value="">Alle groepen</option>
            {groups.map(g => <option key={g} value={g}>{g || 'Zonder groep'}</option>)}
          </select>
        )}
        {cards.some(c => c.status === 'draft') && cards.some(c => c.status === 'published') && (
          <label className="text-sm text-gray-700 flex items-center gap-1.5">
            <input type="checkbox" checked={withDrafts} onChange={e => setWithDrafts(e.target.checked)} />
            Ook concepten
          </label>
        )}
        <span className="text-sm text-gray-500">
          {shown.length} {shown.length === 1 ? 'rapport' : 'rapporten'}, één per blad
          {drafts > 0 && <span className="text-amber-700"> · {drafts} {drafts === 1 ? 'is nog een concept' : 'zijn nog concepten'}</span>}
        </span>
        <span className="text-xs text-gray-400 basis-full">
          Een bestand bewaren? Kies in het afdrukvenster &quot;Opslaan als PDF&quot; (computer, Android) of het deel-icoon (iPhone).
        </span>
      </div>

      {err && <p className="no-print text-center text-sm text-red-600 py-8">{err}</p>}
      {!err && !shown.length && (
        <p className="no-print text-center text-sm text-gray-500 py-8">Geen rapporten om af te drukken.</p>
      )}

      <div className="afdruk-docs" style={{ zoom: fit }}>
      {shown.map(c => {
        const n = names[c.student_id]
        return (
          <RapportDocument
            key={c.id}
            draft={c.status === 'draft'}
            schoolName={tenant?.name ?? 'MasjidConnect'}
            schoolLines={tenant ? [tenant.address, tenant.city, tenant.email].filter(Boolean) : []}
            logoUrl={tenant?.logo_url}
            logoBg={tenant?.logo_bg}
            studentName={n ? `${n.first_name} ${n.last_name}` : ''}
            level={c.level_snapshot ?? ''}
            schoolYearName={years[c.school_year_id] ?? ''}
            semester={c.semester}
            mode={c.mode}
            lines={lines
              .filter(l => l.rapport_card_id === c.id)
              .sort((a, b) => (a.subject_snapshot ?? '').localeCompare(b.subject_snapshot ?? '', 'nl'))
              .map(l => ({ subjectNl: l.subject_snapshot ?? '', result: l.result, comment: l.comment ?? '', mark: l.mark,
                s1: { result: l.s1_result, mark: l.s1_mark }, s2: { result: l.s2_result, mark: l.s2_mark } }))}
            kind={c.kind}
            goalSubjects={c.kind === 'doelen' ? lines
              .filter(l => l.rapport_card_id === c.id)
              .sort((a, b) => (a.subject_snapshot ?? '').localeCompare(b.subject_snapshot ?? '', 'nl'))
              .map(l => ({
                subjectNl: l.subject_snapshot ?? '', comment: l.comment ?? '',
                goals: goalsForLine(c.status, goals.filter(g => g.class_id === l.class_id && g.semester === c.semester),
                                    goalMarks.filter(m => m.rapport_line_id === l.id)),
              })) : []}
          />
        )
      })}
      </div>
    </div>
  )
}
