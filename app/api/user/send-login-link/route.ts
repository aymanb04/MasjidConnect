import { supabaseAdmin } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/api-auth'
import { checkRateLimit } from '@/lib/rate-limit'

// Mail a staff member a fresh link to set their password and sign in.
//
// Why: /api/invite can't re-invite (inviteUserByEmail refuses an existing
// address), so a teacher whose first link expired could only be told to walk
// /forgot-password themselves. Same mail as that page sends.
//
// Staff only: pupils log in with school-issued addresses on a domain that
// receives no mail. For them the admin sets a new password instead
// (/api/user/set-password). The address is read here from the auth user, never
// taken from the browser.

const STAFF = ['teacher', 'admin', 'leerlingenbegeleiding']

export async function POST(request: Request) {
  const auth = await requireRole(request, ['admin', 'super_admin'])
  if ('error' in auth) return auth.error
  const { caller } = auth

  const rl = await checkRateLimit('/api/user/send-login-link', caller.id)
  if (rl.limited) {
    return NextResponse.json(
      { error: 'Te veel verzoeken. Probeer later opnieuw.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfter ?? 3600) } }
    )
  }

  try {
    const { userId } = await request.json()
    if (!userId) return NextResponse.json({ error: 'userId verplicht' }, { status: 400 })

    const { data: target, error: targetErr } = await supabaseAdmin.from('profiles')
      .select('id, role, tenant_id, is_active, is_anonymized').eq('id', userId).maybeSingle()
    if (targetErr) {
      console.error('[/api/user/send-login-link] target:', targetErr.message)
      return NextResponse.json({ error: 'Er is een fout opgetreden.' }, { status: 500 })
    }
    if (!target) return NextResponse.json({ error: 'Gebruiker niet gevonden' }, { status: 404 })
    if (caller.role === 'admin' && target.tenant_id !== caller.tenant_id) {
      return NextResponse.json({ error: 'Geen toegang tot deze gebruiker' }, { status: 403 })
    }
    if (!STAFF.includes(target.role)) {
      return NextResponse.json({ error: 'Alleen voor leerkrachten en bestuur. Een leerling krijgt een nieuw wachtwoord.' }, { status: 400 })
    }
    if (target.is_anonymized || target.is_active === false) {
      return NextResponse.json({ error: 'Dit account is gearchiveerd of gewist.' }, { status: 409 })
    }

    const { data: u, error: uErr } = await supabaseAdmin.auth.admin.getUserById(userId)
    if (uErr || !u?.user?.email) {
      console.error('[/api/user/send-login-link] auth user:', uErr?.message ?? 'no e-mail')
      return NextResponse.json({ error: 'Er is een fout opgetreden.' }, { status: 500 })
    }

    // Stateless on the service-role client: supabase-js defaults to the implicit
    // flow, so no code verifier is stored here and the link works on any device
    // (the same mail /forgot-password sends; /reset-password reads the hash).
    const origin = process.env.NEXT_PUBLIC_SITE_URL ?? request.headers.get('origin')
    const { error: mailErr } = await supabaseAdmin.auth.resetPasswordForEmail(u.user.email, {
      redirectTo: `${origin}/reset-password`,
    })
    if (mailErr) {
      console.error('[/api/user/send-login-link] mail:', mailErr.message)
      // GoTrue's own limit on mails to one address (about one a minute).
      const tooSoon = /rate limit|seconds/i.test(mailErr.message)
      return NextResponse.json(
        { error: tooSoon ? 'Er is net al een link gestuurd. Probeer het over een minuut opnieuw.' : 'Versturen is mislukt.' },
        { status: tooSoon ? 429 : 500 }
      )
    }
    // Who sent whose link, never the address.
    console.info('[/api/user/send-login-link] by', caller.id, 'for', userId)
    return NextResponse.json({ success: true })
  } catch (e: any) {
    console.error('[/api/user/send-login-link]', e.message)
    return NextResponse.json({ error: 'Er is een fout opgetreden.' }, { status: 500 })
  }
}
