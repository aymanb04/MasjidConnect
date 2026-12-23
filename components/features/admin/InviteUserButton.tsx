'use client'

import { classLabel, byClassLabel } from '@/lib/utils'
import { useState, useEffect } from 'react'
import { supabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { Plus, X, Loader2, Mail, Users } from 'lucide-react'
import { similarPeople, type NamedPerson } from '@/lib/similar-names'
import { getRoleBadge, inActiveYear } from '@/lib/utils'
import { useScrollLock } from '@/lib/hooks/useScrollLock'

interface Props {
  tenantId?: string
  onInvited?: () => void
}

export function InviteUserButton({ tenantId, onInvited }: Props) {
  const { profile } = useProfile()
  const [open, setOpen]       = useState(false)
  useScrollLock(open)
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError]     = useState('')
  const [tenants, setTenants] = useState<any[]>([])
  const [groups, setGroups]   = useState<any[]>([])
  const [classes, setClasses] = useState<any[]>([])
  const [form, setForm] = useState({
    email: '', first_name: '', last_name: '',
    role: 'student', group_id: '', class_id: '',
    tenant_id: tenantId ?? '',
  })

  const isSuperAdmin = profile?.role === 'super_admin'
  const isStudent    = form.role === 'student'
  const isTeacher    = form.role === 'teacher'

  // Super admin: load all mosques
  useEffect(() => {
    if (!open || !isSuperAdmin) return
    supabase.from('tenants').select('id, name').eq('is_active', true).order('name')
      .then(({ data }) => setTenants(data ?? []))
  }, [open, isSuperAdmin])

  // Load groups + classes when tenant changes
  useEffect(() => {
    const tid = form.tenant_id
    if (!open || !tid) { setGroups([]); setClasses([]); return }

    supabase.from('groups').select('id, name, school_years(is_active)').eq('tenant_id', tid).order('name')
      .then(({ data, error }) => { if (error) console.error(error); setGroups((data ?? []).filter(inActiveYear)) })

    supabase.from('classes').select('id, name, groups(name), school_years(is_active)').eq('tenant_id', tid).eq('is_archived', false).order('name')
      .then(({ data, error }) => { if (error) console.error(error); setClasses((data ?? []).filter(inActiveYear)) })
  }, [open, form.tenant_id])

  // Everyone of the school, archived too (an old account can be reactivated
  // instead of making a new one), to warn about a near-identical name.
  const [people, setPeople] = useState<NamedPerson[]>([])
  useEffect(() => {
    const tid = form.tenant_id
    if (!open || !tid) { setPeople([]); return }
    let live = true
    ;(async () => {
      const all: NamedPerson[] = []
      for (let from = 0; ; from += 1000) {
        const { data, error: pErr } = await supabase.from('profiles').select('id, first_name, last_name, role, is_active')
          .eq('tenant_id', tid).order('id').range(from, from + 999)
        if (pErr) { console.error(pErr); return }   // no warning rather than a wrong one
        all.push(...(data ?? []))
        if (!data || data.length < 1000) break
      }
      if (live) setPeople(all)
    })()
    return () => { live = false }
  }, [open, form.tenant_id])
  const lookAlikes = similarPeople(form.first_name, form.last_name, people)

  function handleTenantChange(tid: string) {
    setForm(p => ({ ...p, tenant_id: tid, group_id: '', class_id: '' }))
  }

  function handleRoleChange(role: string) {
    setForm(p => ({ ...p, role, group_id: '', class_id: '' }))
  }

  async function handleInvite() {
    if (!form.email || !form.first_name || !form.last_name || !form.tenant_id) return
    setLoading(true)
    setError('')
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/invite', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token ?? ''}`,
        },
        body: JSON.stringify({
          email:      form.email.trim().toLowerCase(),
          first_name: form.first_name.trim(),
          last_name:  form.last_name.trim(),
          role:       form.role,
          tenant_id:  form.tenant_id,
          group_id:   (isStudent || isTeacher) ? (form.group_id || null) : null,
          class_id:   isTeacher ? (form.class_id || null) : null,
          class_role: form.role,
          invited_by: profile?.id,
        }),
      })

      const data = await res.json()
      if (!res.ok) { setError('Fout: ' + data.error); setLoading(false); return }
      // The account exists but a class enrolment failed: say so and keep the
      // form open, rather than flash "verstuurd" and hide it.
      if (data.warning) { setError(data.warning); onInvited?.(); return }

      setSuccess(true)
      setTimeout(() => {
        setOpen(false)
        setSuccess(false)
        setForm({ email: '', first_name: '', last_name: '', role: 'student', group_id: '', class_id: '', tenant_id: tenantId ?? '' })
        onInvited?.()
      }, 1200)
    } finally { setLoading(false) }
  }

  const canSubmit = !loading && !!form.email && !!form.first_name && !!form.last_name && !!form.tenant_id

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn-primary text-xs py-1.5 px-3">
        <Plus size={13}/> Gebruiker toevoegen
      </button>

      {open && (
        <div className="modal-overlay z-50">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setOpen(false)}/>
          <div className="relative bg-white rounded-2xl shadow-modal w-full max-w-md animate-slide-up">
            <div className="flex items-center justify-between p-6 border-b border-border">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-blue-50 rounded-lg flex items-center justify-center">
                  <Mail size={16} className="text-blue-600"/>
                </div>
                <h2 className="font-semibold text-gray-900">Gebruiker toevoegen</h2>
              </div>
              <button onClick={() => setOpen(false)} className="text-gray-400 hover:text-gray-600">
                <X size={18}/>
              </button>
            </div>

            <div className="p-6 space-y-4">

              {/* Mosque — super admin only */}
              {isSuperAdmin && (
                <div>
                  <label className="label">Moskee *</label>
                  <select value={form.tenant_id} onChange={e => handleTenantChange(e.target.value)} className="input">
                    <option value="">Kies een moskee…</option>
                    {tenants.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </div>
              )}

              {/* Name */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Voornaam *</label>
                  <input type="text" value={form.first_name}
                    onChange={e => setForm(p => ({ ...p, first_name: e.target.value }))}
                    placeholder="Ahmed" className="input"/>
                </div>
                <div>
                  <label className="label">Achternaam *</label>
                  <input type="text" value={form.last_name}
                    onChange={e => setForm(p => ({ ...p, last_name: e.target.value }))}
                    placeholder="Hassan" className="input"/>
                </div>
              </div>

              {lookAlikes.length > 0 && (
                <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-900">
                  <p className="font-medium flex items-center gap-1.5"><Users size={14}/> Bestaat deze persoon al?</p>
                  <ul className="mt-1.5 space-y-0.5">
                    {lookAlikes.map(p => (
                      <li key={p.id}>
                        {p.first_name} {p.last_name}
                        <span className="text-amber-700"> ({getRoleBadge(p.role).label.toLowerCase()}{p.is_active === false ? ', gearchiveerd' : ''})</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1.5 text-amber-800">
                    Is het dezelfde persoon, maak dan geen tweede account: zet het bestaande account in de juiste klas
                    {lookAlikes.some(p => p.is_active === false) ? ', of heractiveer het via Gearchiveerd' : ''}. Twee accounts
                    voor één leerling geven verloren huiswerk en punten.
                  </p>
                </div>
              )}

              {/* Email */}
              <div>
                <label className="label">E-mailadres *</label>
                <input type="email" value={form.email}
                  onChange={e => setForm(p => ({ ...p, email: e.target.value }))}
                  placeholder="ahmed@email.be" className="input"/>
              </div>

              {/* Role */}
              <div>
                <label className="label">Rol *</label>
                <select value={form.role} onChange={e => handleRoleChange(e.target.value)} className="input">
                  <option value="student">Leerling</option>
                  <option value="teacher">Leerkracht</option>
                  <option value="admin">Beheerder</option>
                  <option value="leerlingenbegeleiding">Leerlingenbegeleiding</option>
                </select>
              </div>

              {/* Group — students only */}
              {isStudent && (
                <div>
                  <label className="label">
                    Groep <span className="text-gray-400">(optioneel)</span>
                  </label>
                  <select
                    value={form.group_id}
                    onChange={e => setForm(p => ({ ...p, group_id: e.target.value }))}
                    className="input"
                    disabled={!form.tenant_id}
                  >
                    <option value="">Geen groep</option>
                    {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                  {form.group_id && (
                    <p className="text-xs text-gray-400 mt-1">
                      Leerling wordt automatisch ingeschreven in alle vakken van deze groep.
                    </p>
                  )}
                </div>
              )}

              {/* Group + class — teachers only */}
              {isTeacher && (
                <>
                  <div>
                    <label className="label">
                      Groep <span className="text-gray-400">(optioneel)</span>
                    </label>
                    <select
                      value={form.group_id}
                      onChange={e => setForm(p => ({ ...p, group_id: e.target.value, class_id: '' }))}
                      className="input"
                      disabled={!form.tenant_id}
                    >
                      <option value="">Geen groep</option>
                      {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </select>
                    {form.group_id && (
                      <p className="text-xs text-gray-400 mt-1">
                        Leerkracht wordt toegewezen aan alle vakken van deze groep.
                      </p>
                    )}
                  </div>
                  {!form.group_id && (
                    <div>
                      <label className="label">
                        Of specifieke klas <span className="text-gray-400">(optioneel)</span>
                      </label>
                      <select
                        value={form.class_id}
                        onChange={e => setForm(p => ({ ...p, class_id: e.target.value }))}
                        className="input"
                        disabled={!form.tenant_id}
                      >
                        <option value="">Geen klas</option>
                        {[...classes].sort(byClassLabel).map(c => <option key={c.id} value={c.id}>{classLabel(c)}</option>)}
                      </select>
                    </div>
                  )}
                </>
              )}

              {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600">
                  {error}
                </div>
              )}
            </div>

            <div className="flex gap-3 p-6 border-t border-border">
              <button onClick={() => setOpen(false)} className="btn-secondary flex-1 justify-center">
                Annuleren
              </button>
              <button
                onClick={handleInvite}
                disabled={!canSubmit}
                className={`btn-primary flex-1 justify-center ${success ? 'bg-green-600 hover:bg-green-700' : ''}`}
              >
                {loading
                  ? <><Loader2 size={15} className="animate-spin"/> Toevoegen…</>
                  : success ? '✓ Uitnodiging verstuurd!'
                  : 'Uitnodiging sturen'
                }
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export default InviteUserButton
