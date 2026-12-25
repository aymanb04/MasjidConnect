import { supabaseAdmin } from '@/lib/supabase/admin'
import { readOptOut } from '@/lib/weekly-mail'

// "Geen mails meer" under the Monday mail. No login: the signed link is the proof.
// GET only shows a button, because mail scanners open links by themselves. POST
// is that button, and the one-click unsubscribe of Gmail and others (RFC 8058).

const page = (title: string, body: string, status = 200) => new Response(
  `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>
<body style="margin:0;padding:48px 20px;background:#f8f7f4;font-family:Arial,sans-serif;color:#1f2937;font-size:17px;line-height:1.5">
<main style="max-width:440px;margin:0 auto;background:#fff;border-radius:16px;padding:28px"><h1 style="font-size:22px;margin:0 0 12px">${title}</h1>${body}</main></body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })

const invalid = () => page('Deze link klopt niet', '<p style="margin:0">Open de link opnieuw vanuit de laatste mail, of vraag het aan de school.</p>', 400)

function read(request: Request) {
  const secret = process.env.CRON_SECRET
  return secret ? readOptOut(new URL(request.url).searchParams.get('t'), secret) : null
}

export async function GET(request: Request) {
  if (!read(request)) return invalid()
  return page('Geen mails meer?', `<p style="margin:0 0 20px">U krijgt dan geen wekelijkse mail meer van de school.</p>
<form method="post"><button style="background:#1b6b4a;color:#fff;border:0;border-radius:10px;padding:14px 20px;font-size:16px;cursor:pointer">Ja, stop de mails</button></form>`)
}

export async function POST(request: Request) {
  const who = read(request)
  if (!who) return invalid()
  const { error } = await supabaseAdmin.from('parent_mail_optout')
    .upsert({ tenant_id: who.tenantId, email_hash: who.emailHash }, { onConflict: 'tenant_id,email_hash', ignoreDuplicates: true })
  if (error) {
    console.error('[mail-uit]', error.message)
    return page('Dat is niet gelukt', '<p style="margin:0">Probeer het later opnieuw, of vraag het aan de school.</p>', 500)
  }
  return page('U krijgt geen mails meer', '<p style="margin:0">Wilt u ze later toch terug? Vraag het aan de school.</p>')
}
