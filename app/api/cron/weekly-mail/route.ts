import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { buildMail, MAIL_FROM, mailWeek, optOutUrl } from '@/lib/weekly-mail'

// The Monday mail (migration 67). Started by a Vercel schedule (Monday 17:00
// and again 19:00 for what failed, Europe/Brussels) that sends CRON_SECRET. Running it twice is harmless: the
// database hands out every address once per week, before anything is sent.
//
// Without CRON_SECRET this route refuses and the card in Beheer stays hidden.

export const maxDuration = 60
const BATCH = 100       // the most Resend takes in one request
const KEEP_DAYS = 56    // how long the log is kept

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET, key = process.env.RESEND_KEY
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!key) { console.error('[weekly-mail] RESEND_KEY is not set'); return NextResponse.json({ error: 'not configured' }, { status: 500 }) }

  const now = new Date(), { week, from, to } = mailWeek(now)
  let sent = 0, failed = 0, refused = 0, broken = 0

  const { error: oldErr } = await supabaseAdmin.from('parent_mail_log').delete()
    .lt('created_at', new Date(now.getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString())
  if (oldErr) { console.error('[weekly-mail] clean-up:', oldErr.message); broken++ }

  const { data: schools, error } = await supabaseAdmin.from('tenants').select('id, name').eq('weekly_mail', true).eq('is_active', true)
  if (error) { console.error('[weekly-mail] schools:', error.message); return NextResponse.json({ error: 'failed' }, { status: 500 }) }

  for (const school of schools ?? []) {
    const setStatus = async (hashes: string[], status: 'sent' | 'failed' | 'refused') => {
      if (!hashes.length) return
      const { error } = await supabaseAdmin.from('parent_mail_log').update({ status })
        .eq('tenant_id', school.id).eq('week_start', week).in('email_hash', hashes)
      if (error) { console.error('[weekly-mail] log:', error.message); broken++ }
    }
    // At most BATCH rows per round, so PostgREST's 1000-row cap never hides one.
    for (;;) {
      const { data, error } = await supabaseAdmin.rpc('parent_mail_claim', { p_tenant: school.id, p_week: week, p_from: from.toISOString(), p_to: to.toISOString(), p_max: BATCH })
      if (error) { console.error('[weekly-mail] claim:', error.message); broken++; break }
      const rows = (data ?? []) as { email: string; email_hash: string; kinds: string[] }[]
      if (!rows.length) break
      const hashes = rows.map(r => r.email_hash)
      const request = {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`, 'Content-Type': 'application/json',
          // One address Resend does not take must not stop the other 99.
          'x-batch-validation': 'permissive',
          // The same batch again within a day is not sent twice.
          'Idempotency-Key': createHash('sha256').update(`${week}:${hashes.join()}`).digest('hex'),
        },
        body: JSON.stringify(rows.map(r => {
          const stop = optOutUrl(school.id, r.email_hash, secret)
          return {
            from: `MasjidConnect <${MAIL_FROM}>`, to: [r.email], ...buildMail(school.name, r.kinds, stop),
            headers: { 'List-Unsubscribe': `<${stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
          }
        })),
      }
      const post = () => fetch('https://api.resend.com/emails/batch', request).catch(() => null)
      // No answer: it may have been sent. Asking again with the same key is safe.
      const res = await post() ?? await post()
      if (res?.ok) {
        const body = await res.json().catch(() => null) as { errors?: { index: number }[] } | null
        const wrong = new Set((body?.errors ?? []).map(e => hashes[e.index]).filter(Boolean))
        await setStatus(hashes.filter(h => !wrong.has(h)), 'sent')
        if (wrong.size) { console.error('[weekly-mail] addresses refused:', wrong.size); await setStatus(Array.from(wrong), 'refused') }
        sent += hashes.length - wrong.size; refused += wrong.size
        continue
      }
      // The status only: the answer may repeat an address.
      console.error('[weekly-mail] Resend:', res ? res.status : 'no answer')
      // 409 = this batch was sent before with other contents: it stays 'claimed'.
      if (res?.status !== 409) await setStatus(hashes, 'failed')
      failed += hashes.length
      // Quota reached or Resend down: the next batch would fail too. The evening run tries again.
      break
    }
  }
  return NextResponse.json({ week, sent, failed, refused }, { status: failed || broken ? 500 : 200 })
}
