'use client'

import { ask } from '@/lib/ask'
// Lidgeld per pupil for the active school year. Since 2026-12-02 this is all
// Betalingen does: the Chart contribution per family and teachers' pay (lonen)
// were removed (migration 56). Weekend schools keep those with their own
// bookkeeping, and pay data was never declared in the DPA's Bijlage 1.

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import { useRouter } from 'next/navigation'
import { format } from 'date-fns'
import { nl } from 'date-fns/locale'
import { Euro, Loader2, Check, X, Save, AlertCircle } from 'lucide-react'

const eur = (n: number) => `€ ${Number(n ?? 0).toFixed(2).replace('.', ',')}`

export default function BetalingenPage() {
  const { profile, loading: profileLoading } = useProfile()
  const router = useRouter()

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [loadErr, setLoadErr] = useState<unknown>(null)

  const [year, setYear] = useState<any>(null)
  const [configForm, setConfigForm] = useState({ membership_amount: '', membership_due: '' })
  const [savingConfig, setSavingConfig] = useState(false)

  const [students, setStudents] = useState<any[]>([])
  const [payments, setPayments] = useState<any[]>([])
  const [payingId, setPayingId] = useState<string | null>(null)

  const isAdmin = profile && ['admin', 'super_admin'].includes(profile.role)

  useEffect(() => {
    if (!profile) return
    if (!['admin', 'super_admin'].includes(profile.role)) { router.replace('/dashboard'); return }
    load()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [profile])

  async function load() {
    const tid = profile!.tenant_id
    setLoading(true)
    setLoadErr(null)
    const { data: yr, error: yrErr } = await supabase
      .from('school_years').select('id, name')
      .eq('tenant_id', tid).eq('is_active', true)
      .limit(1).maybeSingle()
    if (yrErr) { console.error(yrErr); setLoadErr(yrErr); setLoading(false); return }
    if (!yr) { setLoading(false); return }
    setYear(yr)

    const [{ data: cfg, error: cfgErr }, { data: studs, error: studsErr }, { data: pays, error: paysErr }] =
      await Promise.all([
        supabase.from('fee_config').select('membership_amount, membership_due').eq('school_year_id', yr.id).eq('tenant_id', tid).maybeSingle(),
        supabase.from('profiles').select('id, first_name, last_name').eq('tenant_id', tid).eq('role', 'student').eq('is_active', true).order('last_name'),
        supabase.from('fee_payments').select('*').eq('school_year_id', yr.id).eq('tenant_id', tid),
      ])

    // All of them: a failed fee_config read showed empty amounts, and saving that
    // form then overwrote the real ones with 0.
    const firstErr = cfgErr || studsErr || paysErr
    if (firstErr) { console.error(firstErr); setLoadErr(firstErr); setLoading(false); return }
    setConfigForm({
      membership_amount: cfg?.membership_amount?.toString() ?? '',
      membership_due: cfg?.membership_due ?? '',
    })
    setStudents(studs ?? [])
    setPayments(pays ?? [])
    setLoading(false)
  }

  async function saveConfig() {
    setSavingConfig(true)
    setError('')
    const { error: err } = await supabase.from('fee_config').upsert({
      tenant_id: profile!.tenant_id,
      school_year_id: year.id,
      membership_amount: parseFloat(configForm.membership_amount) || 0,
      membership_due: configForm.membership_due || null,
    }, { onConflict: 'tenant_id,school_year_id' })
    if (err) setError('Tarief opslaan mislukt.')
    setSavingConfig(false)
  }

  // `payingId` guards against a double tap inserting two fee_payments rows for
  // the same pupil (the partial unique index catches it too).
  async function markPaid(studentId: string) {
    if (payingId) return
    setPayingId(studentId)
    setError('')
    try {
      const { error: err } = await supabase.from('fee_payments').insert({
        tenant_id: profile!.tenant_id,
        school_year_id: year.id,
        fee_type: 'membership',
        student_id: studentId,
        amount: parseFloat(configForm.membership_amount) || 0,
        paid_at: format(new Date(), 'yyyy-MM-dd'),
      })
      if (err) { console.error(err); setError('Betaling registreren mislukt.'); return }
      const { data: pays, error: paysErr } = await supabase.from('fee_payments').select('*')
        .eq('school_year_id', year.id).eq('tenant_id', profile!.tenant_id)
      // Recorded; only the refresh failed. Never replace the list with [].
      if (paysErr) { console.error(paysErr); setError('Betaling geregistreerd, maar de lijst kon niet vernieuwd worden. Herlaad de pagina.') }
      else setPayments(pays ?? [])
    } finally { setPayingId(null) }
  }

  async function undoPayment(paymentId: string) {
    if (!await ask('Deze betaling ongedaan maken?')) return
    const { error: err } = await supabase.from('fee_payments').delete().eq('id', paymentId)
    if (err) { console.error(err); setError('Betaling ongedaan maken mislukt.'); return }
    setPayments(prev => prev.filter(p => p.id !== paymentId))
  }

  if (profileLoading || loading) return <PageLoader />
  if (!isAdmin) return null
  if (loadErr) return (
    <div className="animate-slide-up max-w-4xl">
      <div className="page-header mb-6"><h1 className="page-title">Betalingen</h1></div>
      <LoadError error={loadErr} onRetry={load} retrying={loading} />
    </div>
  )

  if (!year) {
    return (
      <div className="animate-slide-up max-w-3xl">
        <h1 className="page-title mb-2">Betalingen</h1>
        <div className="card p-8 text-center text-gray-400 text-sm">Geen actief schooljaar gevonden.</div>
      </div>
    )
  }

  const today = format(new Date(), 'yyyy-MM-dd')
  const paid = new Map(payments.filter(p => p.fee_type === 'membership' && p.paid_at).map(p => [p.student_id, p]))
  const overdue = !!(configForm.membership_due && configForm.membership_due <= today)
  const collected = Array.from(paid.values()).reduce((s, p) => s + Number(p.amount), 0)
  const outstanding = (students.length - paid.size) * (parseFloat(configForm.membership_amount) || 0)

  return (
    <div className="animate-slide-up max-w-4xl">
      <div className="page-header mb-6">
        <div>
          <h1 className="page-title">Betalingen</h1>
          <p className="page-subtitle">Lidgeld — {year.name}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        {[
          { label: 'Ontvangen', value: eur(collected), color: 'bg-primary-50 text-primary-600' },
          { label: 'Openstaand', value: eur(outstanding), color: 'bg-red-50 text-red-500' },
          { label: 'Lidgeld betaald', value: `${paid.size}/${students.length}`, color: 'bg-blue-50 text-blue-600' },
        ].map(s => (
          <div key={s.label} className="stat-card">
            <div className={`stat-icon ${s.color}`}><Euro size={20} /></div>
            <div>
              <div className="text-xl font-semibold text-gray-900">{s.value}</div>
              <div className="text-sm text-gray-500">{s.label}</div>
            </div>
          </div>
        ))}
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 mb-4">{error}</div>
      )}

      <div className="card p-5 mb-6">
        <h2 className="font-semibold text-gray-900 mb-3">Lidgeld {year.name}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-lg">
          <div>
            <label className="label" htmlFor="fee-amount">Bedrag per leerling</label>
            <input id="fee-amount" type="number" min="0" step="0.01" value={configForm.membership_amount}
              onChange={e => setConfigForm(p => ({ ...p, membership_amount: e.target.value }))} className="input" placeholder="0.00" />
          </div>
          <div>
            <label className="label" htmlFor="fee-due">Vervaldatum</label>
            <input id="fee-due" type="date" value={configForm.membership_due}
              onChange={e => setConfigForm(p => ({ ...p, membership_due: e.target.value }))} className="input" />
          </div>
        </div>
        <button onClick={saveConfig} disabled={savingConfig}
          className="btn-primary text-sm mt-3 flex items-center gap-1.5">
          {savingConfig ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Tarief opslaan
        </button>
      </div>

      <div className="card divide-y divide-border overflow-hidden">
        {students.length === 0 && <p className="p-6 text-sm text-gray-400 text-center">Geen leerlingen.</p>}
        {students.map(s => {
          const pay = paid.get(s.id)
          return (
            <div key={s.id} className="flex flex-wrap items-center gap-3 p-3.5">
              <div className="w-8 h-8 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center text-xs font-semibold flex-shrink-0">
                {s.first_name?.[0]}{s.last_name?.[0]}
              </div>
              <span className="flex-1 min-w-[7rem] text-sm font-medium text-gray-800 truncate">{s.first_name} {s.last_name}</span>
              {pay ? (
                <>
                  <span className="badge bg-green-100 text-green-700 flex-shrink-0">
                    Betaald {format(new Date(pay.paid_at), 'd MMM', { locale: nl })} · {eur(pay.amount)}
                  </span>
                  <button onClick={() => undoPayment(pay.id)} title="Ongedaan maken" aria-label={`Betaling van ${s.first_name} ongedaan maken`}
                    className="text-gray-400 hover:text-red-500 transition-colors flex-shrink-0"><X size={14} /></button>
                </>
              ) : (
                <>
                  {overdue && (
                    <span className="badge bg-red-100 text-red-600 flex items-center gap-1 flex-shrink-0">
                      <AlertCircle size={11} /> Vervallen
                    </span>
                  )}
                  <button onClick={() => markPaid(s.id)} disabled={payingId === s.id}
                    className="text-xs px-2.5 py-1 rounded-lg border border-primary-200 bg-primary-50 text-primary-600 hover:bg-primary-100 font-medium transition-colors flex items-center gap-1 flex-shrink-0">
                    <Check size={11} /> Betaald
                  </button>
                </>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
