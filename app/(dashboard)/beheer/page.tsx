'use client'

import { toast } from '@/lib/toast'
import { ask } from '@/lib/ask'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase/singleton'
import { sortClasses } from '@/lib/class-order'
import { useProfile } from '@/lib/hooks/useProfile'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import { getRoleBadge, formatDate } from '@/lib/utils'
import { Users, GraduationCap, Mail, Shield, Archive, ChevronDown, ChevronRight, X, Loader2, Search, CalendarDays, ArrowLeftRight, Pencil, Image as ImageIcon, FileSpreadsheet, Printer } from 'lucide-react'
import Link from 'next/link'
import { InviteUserButton } from '@/components/features/admin/InviteUserButton'
import { CreateClassButton } from '@/components/features/admin/CreateClassButton'
import { DeleteUserButton } from '@/components/features/admin/DeleteUserButton'
import { ReactivateUserButton } from '@/components/features/admin/ReactivateUserButton'
import { MoveStudentModal } from '@/components/features/admin/MoveStudentModal'
import { EditUserModal } from '@/components/features/admin/EditUserModal'
import { EditClassModal } from '@/components/features/admin/EditClassModal'
import { ResetPasswordButton } from '@/components/features/admin/ResetPasswordButton'
import { SendLoginLinkButton } from '@/components/features/admin/SendLoginLinkButton'
import { ExportUserButton } from '@/components/features/admin/ExportUserButton'
import { PROFILE_COLUMNS, withContacts } from '@/lib/profile-contacts'
import { filterUsers, neverSignedIn, loadGroupsByStudent, loadParentContacts, exportRows, toCsv, exportFileName } from '@/lib/user-list'
import LogoUploader from '@/components/features/admin/LogoUploader'
import { WeeklyMailCard } from '@/components/features/admin/WeeklyMailCard'

type BeheerTab = 'gebruikers' | 'klassen' | 'uitnodigingen' | 'school'
const TAB_IDS: BeheerTab[] = ['gebruikers', 'klassen', 'uitnodigingen', 'school']

export default function BeheerPage() {
  const { profile, loading: profileLoading } = useProfile()
  const router = useRouter()
  const [users, setUsers]             = useState<any[]>([])
  const [classes, setClasses]         = useState<any[]>([])
  const [invitations, setInvitations] = useState<any[]>([])
  const [loading, setLoading]         = useState(true)
  const [loadErr, setLoadErr]         = useState<unknown>(null)

  const [showArchived, setShowArchived]       = useState(false)
  const [archivedUsers, setArchivedUsers]     = useState<any[]>([])
  const [archivedLoading, setArchivedLoading] = useState(false)
  const [userSearch, setUserSearch]           = useState('')
  const [roleFilter, setRoleFilter]           = useState('all')
  const [exporting, setExporting]             = useState(false)
  const [withParents, setWithParents]         = useState(false)   // opt-in: parents' phone numbers are not in every list
  // id -> last sign-in (null = never), from /api/user/sign-in-status. Missing
  // (still loading or the call failed) shows no badge rather than a wrong one.
  const [lastSignIn, setLastSignIn]           = useState<Record<string, string | null> | null>(null)

  const [moveStudent, setMoveStudent]         = useState<{ id: string; first_name: string; last_name: string } | null>(null)
  const [editUser, setEditUser]               = useState<any | null>(null)
  const [editClass, setEditClass]             = useState<any | null>(null)
  const [expandedClass, setExpandedClass]     = useState<string | null>(null)
  const [classStudents, setClassStudents]     = useState<Record<string, any[]>>({})
  const [studentsLoading, setStudentsLoading] = useState<Record<string, boolean>>({})
  const [tab, setTab] = useState<BeheerTab>('gebruikers')
  const [school, setSchool] = useState<{ name: string; logo_url: string | null; logo_icon_url: string | null; logo_bg: string | null } | null>(null)

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab') as BeheerTab | null
    if (t && TAB_IDS.includes(t)) setTab(t)
  }, [])

  function pickTab(t: BeheerTab) {
    setTab(t)
    const url = new URL(window.location.href)
    if (t === 'gebruikers') url.searchParams.delete('tab'); else url.searchParams.set('tab', t)
    window.history.replaceState(null, '', url.toString())
  }

  useEffect(() => {
    if (!profile) return
    if (!['admin', 'super_admin'].includes(profile.role)) {
      router.push('/dashboard')
      return
    }
    loadData()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [profile])

  // Never blocks the page: without it the list simply shows no badges.
  async function loadSignInStatus() {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/user/sign-in-status', { headers: { Authorization: `Bearer ${session?.access_token ?? ''}` } })
      if (!res.ok) { console.error('sign-in-status', res.status); return }
      const data = await res.json()
      setLastSignIn(data.lastSignIn ?? null)
    } catch (e) { console.error(e) }
  }

  async function loadData() {
    const tid = profile!.tenant_id
    setLoading(true)
    setLoadErr(null)

    const [{ data: u, error: uErr }, { data: c, error: cErr }, { data: inv, error: invErr }, { data: sch, error: schErr }] = await Promise.all([
      supabase.from('profiles').select(PROFILE_COLUMNS).eq('tenant_id', tid).eq('is_active', true).order('last_name'),
      supabase.from('classes')
        .select('*, school_years(name), groups(name, created_at), class_students(id), class_teachers(profiles(first_name, last_name))')
        .eq('tenant_id', tid).eq('is_archived', false),
      supabase.from('invitations').select('*').eq('tenant_id', tid).is('accepted_at', null)
        .order('created_at', { ascending: false }),
      supabase.from('tenants').select('name, logo_url, logo_icon_url, logo_bg').eq('id', tid).maybeSingle(),
    ])

    const firstErr = uErr || cErr || invErr || schErr
    if (firstErr) { console.error(firstErr); setLoadErr(firstErr); setLoading(false); return }
    // E-mail + phone come from get_profile_contacts (migration 51).
    const { data: withC, error: cErr2 } = await withContacts(supabase, (u ?? []) as unknown as { id: string }[])
    if (cErr2) { console.error(cErr2); setLoadErr(cErr2); setLoading(false); return }
    setUsers(withC)
    loadSignInStatus()
    setClasses(sortClasses((c ?? []).map((x: any) => ({
      ...x, group_name: x.groups?.name, group_created_at: x.groups?.created_at,
    }))))
    setInvitations(inv ?? [])
    setSchool(sch ?? null)
    setLoading(false)
  }

  async function toggleArchived() {
    if (showArchived) { setShowArchived(false); return }
    setShowArchived(true)
    if (archivedUsers.length) return
    setArchivedLoading(true)
    const { data: rows, error: rowsErr } = await supabase.from('profiles').select(PROFILE_COLUMNS)
      .eq('tenant_id', profile!.tenant_id).eq('is_active', false).order('last_name')
    const { data, error } = rowsErr ? { data: [], error: rowsErr } : await withContacts(supabase, (rows ?? []) as unknown as { id: string }[])
    if (error) { console.error(error); toast('Gearchiveerde gebruikers laden mislukt. Probeer het opnieuw.'); setShowArchived(false) }
    setArchivedUsers(data ?? [])
    setArchivedLoading(false)
  }

  async function toggleClass(classId: string) {
    if (expandedClass === classId) { setExpandedClass(null); return }
    setExpandedClass(classId)
    if (classStudents[classId]) return
    setStudentsLoading(prev => ({ ...prev, [classId]: true }))
    const { data, error } = await supabase
      .from('class_students')
      .select('profiles!class_students_student_id_fkey(id, first_name, last_name)')
      .eq('class_id', classId)
    if (error) {
      // Not cached, so opening the class again retries.
      console.error(error); toast('Leerlingen van deze klas laden mislukt. Probeer het opnieuw.')
      setExpandedClass(null); setStudentsLoading(prev => ({ ...prev, [classId]: false })); return
    }
    setClassStudents(prev => ({ ...prev, [classId]: data?.map((d: any) => d.profiles).filter(Boolean) ?? [] }))
    setStudentsLoading(prev => ({ ...prev, [classId]: false }))
  }

  async function archiveClass(classId: string, name: string) {
    if (!await ask(`'${name}' archiveren? Leerlingen verliezen geen toegang tot ingediend werk.`)) return
    const { error } = await supabase.from('classes').update({ is_archived: true }).eq('id', classId)
    if (error) { console.error(error); toast('Archiveren mislukt. Probeer het opnieuw.'); return }
    if (expandedClass === classId) setExpandedClass(null)
    setClassStudents(prev => { const n = { ...prev }; delete n[classId]; return n })
    loadData()
  }

  async function removeStudentFromClass(classId: string, studentId: string) {
    const { error } = await supabase.from('class_students').delete().eq('class_id', classId).eq('student_id', studentId)
    if (error) { console.error(error); toast('Uit de klas halen mislukt. Probeer het opnieuw.'); return }
    setClassStudents(prev => ({ ...prev, [classId]: (prev[classId] ?? []).filter((s: any) => s.id !== studentId) }))
    loadData()
  }

  if (profileLoading || loading) return <PageLoader />
  if (loadErr) return (
    <div className="animate-slide-up">
      <div className="page-header"><h1 className="page-title">Beheer</h1></div>
      <LoadError error={loadErr} onRetry={loadData} retrying={loading} />
    </div>
  )

  const teachers   = users.filter(u => u.role === 'teacher')
  const students   = users.filter(u => u.role === 'student')
  const admins     = users.filter(u => u.role === 'admin')
  const counselors = users.filter(u => u.role === 'leerlingenbegeleiding')
  const neverIn = (u: any) => neverSignedIn(u, lastSignIn)
  const never      = users.filter(neverIn)

  const filteredUsers = filterUsers(users, roleFilter, userSearch, lastSignIn)

  // Excel: built here from what is on screen, plus each pupil's group.
  async function exportCsv() {
    setExporting(true)
    try {
      const pupils = filteredUsers.filter(u => u.role === 'student').map(u => u.id)
      const [groups, parents] = await Promise.all([
        loadGroupsByStudent(supabase, profile!.tenant_id),
        withParents && pupils.length ? loadParentContacts(supabase, pupils) : Promise.resolve({}),
      ])
      const blob = new Blob([toCsv(exportRows(filteredUsers, lastSignIn, groups, parents), withParents)], { type: 'text/csv;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = exportFileName(roleFilter, 'csv')
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (e) {
      console.error(e); toast('Exporteren is niet gelukt. Probeer het opnieuw.')
    }
    setExporting(false)
  }
  const printHref = `/afdrukken/gebruikers?${new URLSearchParams({ rol: roleFilter, ...(userSearch.trim() ? { q: userSearch.trim() } : {}), ...(withParents ? { ouders: '1' } : {}) })}`
  const filteredArchived = archivedUsers.filter(u => {
    if (!userSearch) return true
    const q = userSearch.toLowerCase()
    return `${u.first_name} ${u.last_name}`.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q)
  })

  const tabs: { id: BeheerTab; label: string; count?: number }[] = [
    { id: 'gebruikers', label: 'Gebruikers', count: users.length },
    { id: 'klassen', label: 'Klassen', count: classes.length },
    { id: 'uitnodigingen', label: 'Uitnodigingen', count: invitations.length },
    // The logo is the school admin's; super_admin sets it in Superadmin.
    ...(profile.role === 'admin' ? [{ id: 'school' as const, label: 'School' }] : []),
  ]  // ?tab=school from a non-admin link: fall back to the user list.
  const activeTab: BeheerTab = tabs.some(t => t.id === tab) ? tab : 'gebruikers'


  return (
    <div className="animate-slide-up">
      <div className="page-header flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">Beheer</h1>
          <p className="page-subtitle">Gebruikers, klassen en uitnodigingen beheren</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {profile.role === 'admin' && (
            <Link href="/beheer/ouders" className="btn-secondary text-sm py-2 px-3 flex items-center gap-1.5 flex-shrink-0">
              <Mail size={14}/> Contactgegevens ouders
            </Link>
          )}
          <Link href="/beheer/jaarovergang" className="btn-secondary text-sm py-2 px-3 flex items-center gap-1.5 flex-shrink-0">
            <CalendarDays size={14}/> Jaarovergang
          </Link>
        </div>
      </div>

      {/* Stats */}
      {/* Not on a phone: the four tiles filled the first screen and pushed the
          tabs out of sight; the tabs carry the same counts. */}
      <div className="hidden sm:grid grid-cols-4 gap-4 mb-8">
        {[
          { label: 'Klassen',            value: classes.length,     icon: GraduationCap, color: 'bg-primary-50 text-primary-600' },
          { label: 'Leerkrachten',       value: teachers.length,    icon: Shield,        color: 'bg-blue-50 text-blue-600' },
          { label: 'Leerlingen',         value: students.length,    icon: Users,         color: 'bg-amber-50 text-amber-600' },
          { label: 'Open uitnodigingen', value: invitations.length, icon: Mail,          color: 'bg-purple-50 text-purple-600' },
        ].map(s => (
          <div key={s.label} className="stat-card">
            <div className={`stat-icon ${s.color}`}><s.icon size={20}/></div>
            <div>
              <div className="text-2xl font-semibold text-gray-900">{s.value}</div>
              <div className="text-sm text-gray-500">{s.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* One section at a time: the user list alone was so long that the
          invitations and the logo were a long scroll away (2026-12-01). The tab
          is kept in the address (?tab=school) so a link or refresh lands on it. */}
      <nav aria-label="Onderdelen van Beheer" className="flex gap-1 border-b border-border mb-6 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map(t => (
          <button key={t.id} type="button" onClick={() => pickTab(t.id)} aria-current={activeTab === t.id ? 'page' : undefined}
            className={`flex-shrink-0 whitespace-nowrap text-sm px-3.5 py-2.5 -mb-px border-b-2 transition-colors ${activeTab === t.id
              ? 'border-primary-600 text-primary-700 font-semibold'
              : 'border-transparent text-gray-600 hover:text-gray-900'}`}>
            {t.label}
            {t.count !== undefined && (
              <span className="ml-1.5 text-xs px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-600">{t.count}</span>
            )}
          </button>
        ))}
      </nav>

      <div className="space-y-6">

        {/* Klassen */}
        {activeTab === 'klassen' && (
        <div className="card p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-gray-900 flex items-center gap-2">
              <GraduationCap size={17} className="text-primary-600"/> Klassen
            </h2>
            <CreateClassButton tenantId={profile.tenant_id!} onCreated={loadData}/>
          </div>
          <div className="space-y-2">
            {classes.map((klas: any) => (
              <div key={klas.id} className="rounded-xl border border-border overflow-hidden">
                <div className="flex items-center gap-3 p-3.5">
                  <button
                    onClick={() => toggleClass(klas.id)}
                    className="flex items-center gap-3 flex-1 min-w-0 text-left"
                  >
                    {expandedClass === klas.id
                      ? <ChevronDown size={14} className="text-gray-400 flex-shrink-0"/>
                      : <ChevronRight size={14} className="text-gray-400 flex-shrink-0"/>
                    }
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center text-white text-sm font-bold flex-shrink-0"
                      style={{ backgroundColor: klas.color }}>{klas.name[0]}</div>
                    <div className="flex-1 min-w-0">
                      {/* min-w-0 + truncate: on a phone the group label used to keep its full
                          width and run under the school year next to it (2026-11-21).
                          flex-wrap: no room for it next to the name, then on its own line. */}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                        <span className="font-medium text-sm text-gray-800 min-w-0 break-words">{klas.name}</span>
                        {klas.groups?.name && (
                          <span className="text-xs text-primary-600 bg-primary-50 px-1.5 py-0.5 rounded-full max-w-full truncate">
                            {klas.groups.name}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-gray-400 truncate">
                        {klas.class_students?.length ?? 0} leerlingen ·{' '}
                        {klas.class_teachers?.map((t: any) =>
                          `${t.profiles?.first_name} ${t.profiles?.last_name}`
                        ).join(', ') || 'Geen leerkracht'}
                      </div>
                    </div>
                  </button>
                  {/* The year is always the active one here; on a phone it only took space. */}
                  <span className="hidden sm:inline text-xs text-gray-400 flex-shrink-0">{klas.school_years?.name}</span>
                  <button
                    onClick={() => setEditClass(klas)}
                    className="p-1.5 text-gray-400 hover:text-primary-600 transition-colors flex-shrink-0"
                    title="Klas bewerken" aria-label={`Klas bewerken: ${[klas.groups?.name, klas.name].filter(Boolean).join(' · ')}`}
                  >
                    <Pencil size={14}/>
                  </button>
                  <button
                    onClick={() => archiveClass(klas.id, klas.name)}
                    className="p-1.5 text-gray-300 hover:text-red-400 transition-colors flex-shrink-0"
                    title="Archiveren"
                  >
                    <Archive size={14}/>
                  </button>
                </div>

                {expandedClass === klas.id && (
                  <div className="border-t border-border bg-gray-50/50 px-4 pb-3 pt-2">
                    {studentsLoading[klas.id] ? (
                      <div className="flex items-center gap-2 py-2 text-sm text-gray-400">
                        <Loader2 size={13} className="animate-spin"/> Laden…
                      </div>
                    ) : (classStudents[klas.id] ?? []).length === 0 ? (
                      <p className="text-xs text-gray-400 py-2">Geen leerlingen ingeschreven.</p>
                    ) : (
                      <div className="space-y-0.5 mt-1">
                        {(classStudents[klas.id] ?? []).map((s: any) => (
                          <div key={s.id} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-white transition-colors group">
                            <div className="w-6 h-6 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center text-xs font-medium flex-shrink-0">
                              {s.first_name?.[0]}{s.last_name?.[0]}
                            </div>
                            <span className="text-sm text-gray-700 flex-1">{s.first_name} {s.last_name}</span>
                            <button
                              onClick={async () => { if (await ask(`${s.first_name} ${s.last_name} uit ${klas.name} verwijderen?\nDe punten in deze klas blijven bewaard, maar tellen niet mee op een rapport dat je daarna maakt.`)) removeStudentFromClass(klas.id, s.id) }}
                              className="[@media(hover:hover)]:opacity-0 group-hover:opacity-100 p-1 text-gray-400 hover:text-red-400 transition-all"
                              title="Verwijder uit klas"
                            >
                              <X size={13}/>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
            {!classes.length && (
              <p className="text-sm text-gray-400 text-center py-4">Nog geen klassen aangemaakt.</p>
            )}
          </div>
        </div>
        )}

        {/* Gebruikers */}
        {activeTab === 'gebruikers' && (
        <div className="card p-6">
          {/* Header: title + create actions only */}
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-gray-900 flex items-center gap-2">
              <Users size={17} className="text-primary-600"/> Gebruikers
            </h2>
            <div className="flex gap-2">
              <InviteUserButton tenantId={profile.tenant_id!} onInvited={loadData}/>
            </div>
          </div>

          {/* Filter bar */}
          <div className="space-y-2 mb-3">
            <div className="flex gap-1 flex-wrap">
              {([
                { key: 'all',     label: 'Alle',        count: users.length    },
                { key: 'student', label: 'Leerlingen',  count: students.length },
                { key: 'teacher', label: 'Leerkrachten',count: teachers.length },
                { key: 'admin',   label: 'Admins',      count: admins.length   },
                { key: 'leerlingenbegeleiding', label: 'Begeleiding', count: counselors.length },
                // Who has never signed in: in August 9 of 12 teachers, and nobody could see it.
                ...(never.length ? [{ key: 'never', label: 'Nooit ingelogd', count: never.length }] : []),
              ]).map(tab => (
                <button key={tab.key} onClick={() => setRoleFilter(tab.key)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                    roleFilter === tab.key
                      ? 'bg-primary-50 text-primary-700'
                      : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'
                  }`}>
                  {tab.label}
                  <span className={`rounded-full px-1.5 py-0.5 text-xs ${roleFilter === tab.key ? 'bg-primary-100 text-primary-600' : 'bg-gray-100 text-gray-400'}`}>
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"/>
                <input type="text" value={userSearch} onChange={e => setUserSearch(e.target.value)}
                  placeholder="Zoek op naam of e-mail…" className="input pl-8 py-2 text-sm h-9"/>
              </div>
              <button onClick={toggleArchived}
                className={`text-xs px-2.5 rounded-lg border transition-colors flex-shrink-0 ${showArchived ? 'border-gray-300 bg-gray-100 text-gray-700' : 'border-border text-gray-400 hover:text-gray-600'}`}>
                Gearchiveerd
              </button>
            </div>
            {filteredUsers.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                <span>Deze {filteredUsers.length === 1 ? 'persoon' : `${filteredUsers.length} personen`} exporteren:</span>
                <button onClick={exportCsv} disabled={exporting}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border text-gray-600 hover:text-gray-800 hover:bg-gray-50 disabled:opacity-50">
                  {exporting ? <Loader2 size={13} className="animate-spin"/> : <FileSpreadsheet size={13}/>} Excel
                </button>
                <a href={printHref} target="_blank" rel="noopener"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border text-gray-600 hover:text-gray-800 hover:bg-gray-50">
                  <Printer size={13}/> PDF / afdrukken
                </a>
                {filteredUsers.some(u => u.role === 'student') && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input type="checkbox" checked={withParents} onChange={e => setWithParents(e.target.checked)}
                      className="h-4 w-4 rounded border-gray-300 text-primary-600"/>
                    Met contactgegevens ouders
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Active user list */}
          <div className="space-y-1">
            {filteredUsers.length === 0 && !showArchived && (
              <p className="text-sm text-gray-400 text-center py-6">
                {userSearch ? 'Geen gebruikers gevonden.' : 'Nog geen gebruikers.'}
              </p>
            )}
            {filteredUsers.map((u: any) => {
              const rb = getRoleBadge(u.role)
              return (
                // flex-wrap + a minimum name width: when the row is too narrow (a
                // phone), the icons drop to a second line instead of squeezing the
                // name to nothing and pushing the last icon out of the card.
                <div key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3 rounded-xl hover:bg-gray-50 transition-colors group">
                  <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold flex-shrink-0"
                    style={{ backgroundColor: '#EEF6F1', color: '#1B6B4A' }}>
                    {u.first_name?.[0]}{u.last_name?.[0]}
                  </div>
                  <div className="flex-1 min-w-[7rem]">
                    <div className="text-sm font-medium text-gray-800 truncate">{u.first_name} {u.last_name}</div>
                    <div className="text-xs text-gray-400 truncate">{u.email}</div>
                  </div>
                  {neverIn(u) && (
                    <span className="badge flex-shrink-0 bg-gray-100 text-gray-600" title="Heeft nog nooit ingelogd">Nooit ingelogd</span>
                  )}
                  <span className={`badge flex-shrink-0 ${rb.color}`}>{rb.label}</span>
                  <div className="flex flex-wrap items-center justify-end gap-1 ml-auto max-w-full">
                    <ExportUserButton userId={u.id} name={`${u.first_name} ${u.last_name}`} />
                    {u.id !== profile.id && ['teacher', 'admin', 'leerlingenbegeleiding'].includes(u.role) && (
                      <SendLoginLinkButton userId={u.id} name={`${u.first_name} ${u.last_name}`} />
                    )}
                    {u.id !== profile.id && (
                      <ResetPasswordButton userId={u.id} name={`${u.first_name} ${u.last_name}`} />
                    )}
                    <button
                      onClick={() => setEditUser(u)}
                      className="[@media(hover:hover)]:opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-gray-400 hover:text-primary-600 hover:bg-primary-50 transition-all flex-shrink-0"
                      title="Gegevens, rol en klassen bewerken"
                    >
                      <Pencil size={13} />
                    </button>
                    {u.role === 'student' && (
                      <button
                        onClick={() => setMoveStudent({ id: u.id, first_name: u.first_name, last_name: u.last_name })}
                        className="[@media(hover:hover)]:opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-gray-400 hover:text-primary-600 hover:bg-primary-50 transition-all flex-shrink-0"
                        title="Verplaatsen naar andere klas"
                      >
                        <ArrowLeftRight size={13} />
                      </button>
                    )}
                    {u.id !== profile.id && (
                      <DeleteUserButton userId={u.id} name={`${u.first_name} ${u.last_name}`} onDeleted={loadData}/>
                    )}
                  </div>
                </div>
              )
            })}

            {/* Archived section */}
            {showArchived && (
              <>
                <div className="pt-3 pb-1 border-t border-border">
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Gearchiveerd</p>
                </div>
                {archivedLoading ? (
                  <div className="flex items-center gap-2 py-2 text-sm text-gray-400">
                    <Loader2 size={13} className="animate-spin"/> Laden…
                  </div>
                ) : filteredArchived.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-3">
                    {userSearch ? 'Geen resultaten.' : 'Geen gearchiveerde gebruikers.'}
                  </p>
                ) : filteredArchived.map((u: any) => {
                  const rb = getRoleBadge(u.role)
                  return (
                    <div key={u.id} className="flex items-center gap-3 p-3 rounded-xl hover:bg-gray-50 transition-colors group opacity-60">
                      <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold flex-shrink-0 bg-gray-100 text-gray-400">
                        {u.first_name?.[0]}{u.last_name?.[0]}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-gray-600 truncate">{u.first_name} {u.last_name}</div>
                        <div className="text-xs text-gray-400 truncate">{u.email}</div>
                      </div>
                      <span className={`badge flex-shrink-0 ${rb.color}`}>{rb.label}</span>
                      <ReactivateUserButton userId={u.id} name={`${u.first_name} ${u.last_name}`}
                        onReactivated={() => { setArchivedUsers(prev => prev.filter(a => a.id !== u.id)); loadData() }}/>
                    </div>
                  )
                })}
              </>
            )}
          </div>
        </div>
        )}

        {/* Move student modal */}
        {moveStudent && (
          <MoveStudentModal
            student={moveStudent}
            tenantId={profile.tenant_id!}
            onClose={() => setMoveStudent(null)}
            onSaved={loadData}
          />
        )}

        {/* Edit user modal — name, phone, role, and (for teachers) classes */}
        {editUser && (
          <EditUserModal
            user={editUser}
            tenantId={profile.tenant_id!}
            isSelf={editUser.id === profile.id}
            onClose={() => setEditUser(null)}
            onSaved={loadData}
          />
        )}

        {/* Edit class modal — group, subject name, description, colour */}
        {editClass && (
          <EditClassModal
            klas={editClass}
            tenantId={profile.tenant_id!}
            onClose={() => setEditClass(null)}
            onSaved={loadData}
          />
        )}

        {/* Logo van de school (the admin's own school; super_admin sets it in Superadmin) */}
        {activeTab === 'school' && profile.role === 'admin' && school && (
          <div className="card p-6">
            <h2 className="font-semibold text-gray-900 flex items-center gap-2 mb-1">
              <ImageIcon size={17} className="text-primary-600"/> Logo van de school
            </h2>
            <p className="text-sm text-gray-500 mb-4">Staat in de zijbalk, bovenaan op de telefoon en op de rapporten.</p>
            <LogoUploader schoolName={school.name} current={school}
              onSaved={next => setSchool(s => s ? { ...s, ...next } : s)} />
          </div>
        )}
        {activeTab === 'school' && profile.role === 'admin' && <WeeklyMailCard />}

        {/* Openstaande uitnodigingen */}
        {activeTab === 'uitnodigingen' && (
          <div className="card p-6">
            <h2 className="font-semibold text-gray-900 flex items-center gap-2 mb-4">
              <Mail size={17} className="text-purple-600"/> Openstaande uitnodigingen
            </h2>
            {!invitations.length && (
              <p className="text-sm text-gray-500 text-center py-4">Geen openstaande uitnodigingen.</p>
            )}
            <div className="space-y-2">
              {invitations.map((inv: any) => {
                const rb = getRoleBadge(inv.role)
                return (
                  <div key={inv.id} className="flex items-center gap-3 p-3.5 rounded-xl border border-purple-100 bg-purple-50/50">
                    <Mail size={15} className="text-purple-500 flex-shrink-0"/>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-gray-800">{inv.email}</div>
                      <div className="text-xs text-gray-400">Verloopt {formatDate(inv.expires_at)}</div>
                    </div>
                    <span className={`badge ${rb.color}`}>{rb.label}</span>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
