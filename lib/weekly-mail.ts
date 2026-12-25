// The Monday mail to parents (migration 67): the text, the opt-out link and the
// week. Who gets one is decided in the database (parent_mail_claim). Server only.

import { createHmac, timingSafeEqual } from 'node:crypto'
import { SITE_URL } from '@/lib/site'

export type NewsKind = 'huiswerk' | 'nota' | 'rapport' | 'aankondiging'
const KIND_TEXT: Record<NewsKind, string> = {
  rapport: 'een rapport', huiswerk: 'huiswerk', nota: 'een nota', aankondiging: 'een aankondiging',
}

export const MAIL_FROM = 'noreply@masjidconnect.be'

/** "een rapport, huiswerk en een nota" */
export function newsText(kinds: string[]): string {
  const parts = (Object.keys(KIND_TEXT) as NewsKind[]).filter(k => kinds.includes(k)).map(k => KIND_TEXT[k])
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} en ${parts[parts.length - 1]}` : parts[0] ?? ''
}

const escape = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

/** No name of the child, no score, no text of a note: only that there is something. */
export function buildMail(school: string, kinds: string[], optOutUrl: string): { subject: string; text: string; html: string } {
  const news = newsText(kinds), login = `${SITE_URL}/login`
  const lines = [
    'Beste ouder,',
    `Er staat iets nieuws klaar in MasjidConnect: ${news}.`,
    'Meld u aan met het account van uw kind om het te bekijken.',
  ]
  const why = `U krijgt deze mail omdat ${school} uw adres heeft doorgegeven. Hebt u een vraag? Neem dan contact op met de school.`
  return {
    subject: `Nieuws van ${school.replace(/[\r\n]+/g, ' ')}`,
    text: [...lines, login, why, `Geen mails meer: ${optOutUrl}`].join('\n\n'),
    html: `<!doctype html><html lang="nl"><body style="margin:0;padding:24px;background:#f8f7f4;font-family:Arial,sans-serif;color:#1f2937">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:24px;font-size:16px;line-height:1.5">
${lines.map(l => `<p style="margin:0 0 16px">${escape(l)}</p>`).join('\n')}
<p style="margin:24px 0"><a href="${login}" style="background:#1b6b4a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;display:inline-block">Aanmelden</a></p>
<p style="margin:0;font-size:13px;color:#6b7280">${escape(why)} <a href="${escape(optOutUrl)}" style="color:#6b7280">Geen mails meer</a></p>
</div></body></html>`,
  }
}

const sign = (value: string, secret: string) => createHmac('sha256', secret).update(`mail-uit:${value}`).digest('base64url')

/** The link holds the school and the hash of the address, never the address. */
export const optOutUrl = (tenantId: string, emailHash: string, secret: string) =>
  `${SITE_URL}/api/mail-uit?t=${tenantId}.${emailHash}.${sign(`${tenantId}.${emailHash}`, secret)}`

export function readOptOut(token: string | null, secret: string): { tenantId: string; emailHash: string } | null {
  const [tenantId, emailHash, mac] = (token ?? '').split('.')
  if (!/^[0-9a-f-]{36}$/.test(tenantId ?? '') || !/^[0-9a-f]{64}$/.test(emailHash ?? '') || !mac) return null
  const want = Buffer.from(sign(`${tenantId}.${emailHash}`, secret)), got = Buffer.from(mac)
  return want.length === got.length && timingSafeEqual(want, got) ? { tenantId, emailHash } : null
}

/** Monday of this week in Belgium, 'yyyy-MM-dd'. */
export function mondayOf(now: Date): string {
  const [y, m, d] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Brussels' }).format(now).split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d))
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7)
  return day.toISOString().slice(0, 10)
}

/** Monday 17:00 in Belgium on this date, summer and winter. */
function at17(date: string): Date {
  const summer = new Date(`${date}T15:00:00Z`)
  const hour = new Intl.DateTimeFormat('nl-BE', { timeZone: 'Europe/Brussels', hour: '2-digit', hourCycle: 'h23' }).format(summer)
  return parseInt(hour, 10) === 17 ? summer : new Date(`${date}T16:00:00Z`)
}

/**
 * The week a mail is about: from Monday 17:00 to the last Monday 17:00 before
 * now. The same for every run of that week, so nothing is missed or told twice.
 */
export function mailWeek(now: Date): { week: string; from: Date; to: Date } {
  const back = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  let week = mondayOf(now)
  if (now < at17(week)) week = back(week)
  return { week, from: at17(back(week)), to: at17(week) }
}
