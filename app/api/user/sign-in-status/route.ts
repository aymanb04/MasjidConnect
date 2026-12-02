import { supabaseAdmin } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/api-auth'
import { checkRateLimit } from '@/lib/rate-limit'

// When each person of the caller's school last signed in, or null for never.
//
// Why: in August 9 of De Kroon's 12 teachers had never signed in, and nobody at
// the school could see it (ROADMAP "User-admin gaps"). last_sign_in_at lives on
// the auth user, which the browser can't read; this route reads it with the
// service role and hands back only the people of the caller's own school.

export async function GET(request: Request) {
  const auth = await requireRole(request, ['admin', 'super_admin'])
  if ('error' in auth) return auth.error
  const { caller } = auth

  const rl = await checkRateLimit('/api/user/sign-in-status', caller.id)
  if (rl.limited) {
    return NextResponse.json(
      { error: 'Te veel verzoeken. Probeer later opnieuw.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfter ?? 3600) } }
    )
  }

  // super_admin passes ?tenantId=; an admin always gets their own school.
  const wanted = new URL(request.url).searchParams.get('tenantId')
  const tenantId = caller.role === 'admin' ? caller.tenant_id : wanted
  if (!tenantId) return NextResponse.json({ error: 'Geen school gekozen.' }, { status: 400 })

  try {
    // The school's people, paged past PostgREST's 1000-row cap.
    const ids = new Set<string>()
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabaseAdmin.from('profiles').select('id')
        .eq('tenant_id', tenantId).order('id').range(from, from + 999)
      if (error) throw new Error(error.message)
      for (const p of data ?? []) ids.add(p.id)
      if (!data || data.length < 1000) break
    }

    // Auth users are listed per page for the whole project; keep only this school's.
    const out: Record<string, string | null> = {}
    for (let page = 1; ; page++) {
      const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 })
      if (error) throw new Error(error.message)
      for (const u of data.users) if (ids.has(u.id)) out[u.id] = u.last_sign_in_at ?? null
      if (data.users.length < 1000) break
    }
    return NextResponse.json({ lastSignIn: out })
  } catch (e: any) {
    console.error('[/api/user/sign-in-status]', e.message)
    return NextResponse.json({ error: 'Er is een fout opgetreden.' }, { status: 500 })
  }
}
