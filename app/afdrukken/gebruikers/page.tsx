'use client'

// The Beheer → Gebruikers list, to print or save as PDF:
// /afdrukken/gebruikers?rol=<all|student|teacher|admin|leerlingenbegeleiding|never>&q=<search>
//
// A top-level route, outside the dashboard layout, like /afdrukken/oudercontact:
// printing from inside the layout's scroll box cut long lists off after page one.
// Same filter as the Beheer screen (lib/user-list), so the PDF holds the people
// the admin was looking at. Admins only; the sign-in dates come from the
// admin-only /api/user/sign-in-status.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { format } from 'date-fns'
import { nl } from 'date-fns/locale'
import { Printer, Loader2 } from 'lucide-react'
import { getSupabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { PROFILE_COLUMNS, withContacts } from '@/lib/profile-contacts'
import { ROLE_FILTERS, filterUsers, loadGroupsByStudent, loadParentContacts, exportRows, exportHeaders, exportCells, type ExportRow, type SignIns } from '@/lib/user-list'

// A long address may wrap, but only before the @, never in the middle of a name.
function mailParts(email: string) {
  const at = email.indexOf('@')
  return at < 0 ? email : <>{email.slice(0, at)}<wbr />{email.slice(at)}</>
}

export default function GebruikersAfdrukkenPage() {
  const { profile, loading: profileLoading } = useProfile()
  const router = useRouter()
  const [err, setErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [head, setHead] = useState({ school: '', filter: '', search: '' })
  const [rows, setRows] = useState<ExportRow[]>([])
  const [withParents, setWithParents] = useState(false)

  useEffect(() => {
    if (profileLoading) return
    if (!profile) { router.push('/login'); return }
    if (!['admin', 'super_admin'].includes(profile.role) || !profile.tenant_id) { router.push('/dashboard'); return }
    load().catch(e => { console.error(e); setErr('De lijst laden mislukt. Probeer het opnieuw.'); setLoading(false) })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once the profile is known
  }, [profileLoading, profile, router])

  async function load() {
    const supabase = getSupabase()
    const params = new URLSearchParams(window.location.search)
    const role = ROLE_FILTERS.some(f => f.key === params.get('rol')) ? params.get('rol')! : 'all'
    const search = params.get('q') ?? ''
    const parentsWanted = params.get('ouders') === '1'
    const tid = profile!.tenant_id

    const [{ data: u, error: uErr }, { data: tenant, error: tErr }] = await Promise.all([
      supabase.from('profiles').select(PROFILE_COLUMNS).eq('tenant_id', tid).eq('is_active', true).order('last_name'),
      supabase.from('tenants').select('name').eq('id', tid).maybeSingle(),
    ])
    if (uErr) throw uErr
    if (tErr) throw tErr
    const { data: users, error: cErr } = await withContacts(supabase, (u ?? []) as unknown as { id: string }[])
    if (cErr) throw cErr

    // Unlike the Beheer screen, the "Nooit ingelogd" list is the whole point
    // here: without the dates it would print everyone, so a failure is an error.
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch(`/api/user/sign-in-status?tenantId=${tid}`, { headers: { Authorization: `Bearer ${session?.access_token ?? ''}` } })
    if (!res.ok) throw new Error(`sign-in-status ${res.status}`)
    const signIns: SignIns = (await res.json()).lastSignIn ?? null

    const list = filterUsers(users as any[], role, search, signIns)
    const pupils = list.filter(u => u.role === 'student').map(u => u.id)
    const [groups, parents] = await Promise.all([
      loadGroupsByStudent(supabase, tid),
      parentsWanted && pupils.length ? loadParentContacts(supabase, pupils) : Promise.resolve({}),
    ])
    setRows(exportRows(list, signIns, groups, parents))
    setWithParents(parentsWanted && pupils.length > 0)
    setHead({ school: tenant?.name ?? '', filter: ROLE_FILTERS.find(f => f.key === role)!.label, search: search.trim() })
    setLoading(false)
  }

  if (profileLoading || (loading && !err)) {
    return <div className="flex h-dvh items-center justify-center text-sm text-gray-500 gap-2"><Loader2 size={16} className="animate-spin" /> Laden…</div>
  }

  const title = head.filter === 'Alle' ? 'Gebruikers' : `Gebruikers: ${head.filter.toLowerCase()}`
  return (
    <div className="gb-afdruk">
      <style>{`
        body { background:#e5e7eb; }
        .gb-doc { background:#fff; color:#111827; width:${withParents ? '297mm' : '210mm'}; max-width:100%; margin:0 auto 16px; padding:14mm; box-sizing:border-box;
                  font-family:"Segoe UI",Inter,Arial,sans-serif; box-shadow:0 1px 4px rgba(0,0,0,.15); }
        .gb-doc h1 { font-size:20px; margin:0; }
        .gb-doc .sub { color:#4b5563; font-size:13px; margin:2px 0 14px; }
        .gb-scroll { overflow-x:auto; }
        .gb-doc table { width:100%; border-collapse:collapse; font-size:12px; }
        .gb-doc th { text-align:left; font-size:11px; color:#4b5563; border-bottom:2px solid #111827; padding:6px 6px; white-space:nowrap; }
        .gb-doc td { border-bottom:1px solid #d1d5db; padding:6px 6px; vertical-align:top; }
        .gb-doc td.mail { overflow-wrap:normal; }
        @media screen { .gb-doc table { min-width:170mm; } }
        .gb-doc td.date { white-space:nowrap; font-variant-numeric:tabular-nums; }
        .gb-doc tr { break-inside:avoid; }
        .gb-doc thead { display:table-header-group; }
        .gb-doc .note { color:#6b7280; font-size:11px; margin-top:12px; }
        @media print {
          body { background:#fff; }
          .no-print { display:none !important; }
          .gb-doc { margin:0; box-shadow:none; width:auto; padding:0; }
          .gb-scroll { overflow:visible; }
          @page { size:A4 ${withParents ? 'landscape' : 'portrait'}; margin:12mm; }
        }
      `}</style>

      <div className="print-toolbar no-print sticky top-0 z-10 bg-white border-b border-gray-200 mb-4 flex flex-wrap items-center gap-3">
        <button onClick={() => window.print()} disabled={!!err} className="btn-primary text-sm flex items-center gap-1.5">
          <Printer size={14} /> Afdrukken / PDF
        </button>
        <span className="text-xs text-gray-500">Kies in het afdrukvenster &quot;Opslaan als PDF&quot; voor een bestand.</span>
      </div>

      {err ? <p className="no-print text-center text-sm text-red-600 py-8">{err}</p> : (
        <div className="gb-doc">
          <h1>{title}</h1>
          <p className="sub">
            {head.school ? `${head.school}, ` : ''}{format(new Date(), 'd MMMM yyyy', { locale: nl })}: {rows.length} {rows.length === 1 ? 'persoon' : 'personen'}
            {head.search ? ` met "${head.search}"` : ''}
          </p>
          <div className="gb-scroll">
            <table>
              <thead><tr>{exportHeaders(withParents).map(h => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    {exportCells(r, withParents).map((v, j) => (
                      <td key={j} className={j === 2 || j === 6 ? 'mail' : j === 5 || j === 7 ? 'date' : undefined}>
                        {j === 2 || j === 6 ? mailParts(v) : v}
                      </td>
                    ))}
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={exportHeaders(withParents).length}>Niemand in deze lijst.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="note">Deze lijst bevat persoonsgegevens. Bewaar ze niet langer dan nodig en deel ze enkel binnen de school.</p>
        </div>
      )}
    </div>
  )
}
