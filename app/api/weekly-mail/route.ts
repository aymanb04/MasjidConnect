import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireRole } from '@/lib/api-auth'
import { checkRateLimit } from '@/lib/rate-limit'
import { buildMail, MAIL_FROM } from '@/lib/weekly-mail'
import { SITE_URL } from '@/lib/site'

// The Monday mail in Beheer (admin of the school): how many would get one now,
// the last results, and a test to the admin's own address. The addresses stay here.

async function guard(request: Request) {
  const auth = await requireRole(request, ['admin'])
  if ('error' in auth) return { error: auth.error }
  const rl = await checkRateLimit('/api/weekly-mail', auth.caller.id)
  if (rl.limited) return { error: NextResponse.json({ error: 'Te veel verzoeken. Probeer later opnieuw.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfter ?? 3600) } }) }
  return { caller: auth.caller }
}
const oops = (where: string, message: string) => {
  console.error('[/api/weekly-mail]', where, message)
  return NextResponse.json({ error: 'Er is een fout opgetreden.' }, { status: 500 })
}

export async function GET(request: Request) {
  // Not set up on this server: the card stays hidden.
  if (!process.env.CRON_SECRET || !process.env.RESEND_KEY) return NextResponse.json({ ready: false })
  const g = await guard(request)
  if (g.error) return g.error
  const tenant = g.caller.tenant_id, now = new Date()

  const [school, families, log] = await Promise.all([
    supabaseAdmin.from('tenants').select('name, weekly_mail').eq('id', tenant).single(),
    supabaseAdmin.rpc('parent_mail_digest', {
      p_tenant: tenant, p_from: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString(), p_to: now.toISOString(),
    }, { count: 'exact', head: true }),
    supabaseAdmin.from('parent_mail_log').select('week_start').eq('tenant_id', tenant).order('week_start', { ascending: false }).limit(1).maybeSingle(),
  ])
  const error = school.error ?? families.error ?? log.error
  if (error) return oops('load', error.message)

  let last: { week: string; sent: number; failed: number } | null = null
  if (log.data) {
    const count = (status: string) => supabaseAdmin.from('parent_mail_log').select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenant).eq('week_start', log.data!.week_start).eq('status', status)
    const [sent, failed] = await Promise.all([count('sent'), count('failed')])
    if (sent.error || failed.error) return oops('log', (sent.error ?? failed.error)!.message)
    last = { week: log.data.week_start, sent: sent.count ?? 0, failed: failed.count ?? 0 }
  }
  const { subject, text } = buildMail(school.data!.name, ['huiswerk', 'nota'], '…')
  return NextResponse.json({ ready: true, on: school.data!.weekly_mail, families: families.count ?? 0, last, example: { subject, text } })
}

/** Send the example to the admin who asks for it, and to nobody else. */
export async function POST(request: Request) {
  const g = await guard(request)
  if (g.error) return g.error
  const key = process.env.RESEND_KEY
  if (!key) return NextResponse.json({ error: 'Versturen is nog niet ingesteld.' }, { status: 500 })
  const [me, school] = await Promise.all([
    supabaseAdmin.auth.admin.getUserById(g.caller.id),
    supabaseAdmin.from('tenants').select('name').eq('id', g.caller.tenant_id).single(),
  ])
  if (me.error || school.error || !me.data.user?.email) return oops('test', (me.error ?? school.error)?.message ?? 'no address')
  try {
    const mail = buildMail(school.data!.name, ['huiswerk', 'nota'], SITE_URL)
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: `MasjidConnect <${MAIL_FROM}>`, to: [me.data.user.email], ...mail, subject: `Test: ${mail.subject}` }),
    })
    if (!res.ok) { console.error('[/api/weekly-mail] Resend refused:', res.status); return NextResponse.json({ error: 'Versturen mislukt.' }, { status: 502 }) }
  } catch { console.error('[/api/weekly-mail] Resend unreachable'); return NextResponse.json({ error: 'Versturen mislukt.' }, { status: 502 }) }
  return NextResponse.json({ ok: true, to: me.data.user.email })
}
