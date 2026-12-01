import { supabaseAdmin } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/api-auth'
import { checkRateLimit } from '@/lib/rate-limit'

// Stores a school's logo in our own bucket (tenant-logos/<tenant_id>/...) and
// points tenants.logo_url / logo_icon_url at it, with logo_bg (migration 54).
//
// The browser already did the image work (lib/logo-image.ts): this route only
// accepts two PNGs of the expected size, so nothing here decodes an image, and
// nothing fetches a URL (the old /api/tenant/logo-icon did both).
//
// admin: own school only. super_admin: any school, named by tenantId.
// The bucket has no client write policy; only this route (service role) writes.

const BUCKET = 'tenant-logos'
const MAX_BYTES = 2 * 1024 * 1024          // the bucket's own cap (migration 21)
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Width/height from a PNG's IHDR, or null when it isn't a PNG. */
function pngSize(buf: Buffer): { w: number; h: number } | null {
  if (buf.length < 24 || !PNG_SIG.every((b, i) => buf[i] === b)) return null
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }
}

async function resolveTenant(request: Request, wanted: string | null) {
  const auth = await requireRole(request, ['admin', 'super_admin'])
  if ('error' in auth) return auth
  const { caller } = auth
  if (caller.role === 'admin') {
    // An admin can only ever change their own school, whatever they send.
    if (wanted && wanted !== caller.tenant_id) {
      return { error: NextResponse.json({ error: 'Niet toegestaan.' }, { status: 403 }) }
    }
    return { caller, tenantId: caller.tenant_id }
  }
  if (!wanted) return { error: NextResponse.json({ error: 'Geen school gekozen.' }, { status: 400 }) }
  const { data, error } = await supabaseAdmin.from('tenants').select('id').eq('id', wanted).maybeSingle()
  if (error) { console.error('[/api/tenant/logo] tenant:', error.message); return { error: NextResponse.json({ error: 'Er is een fout opgetreden.' }, { status: 500 }) } }
  if (!data) return { error: NextResponse.json({ error: 'School niet gevonden.' }, { status: 404 }) }
  return { caller, tenantId: data.id as string }
}

/** Remove this school's files except `keep`. A failure is logged, never fatal. */
async function removeOld(tenantId: string, keep: string[]) {
  const { data, error } = await supabaseAdmin.storage.from(BUCKET).list(tenantId, { limit: 100 })
  if (error) { console.error('[/api/tenant/logo] list:', error.message); return }
  const old = (data ?? []).map(f => `${tenantId}/${f.name}`).filter(p => !keep.includes(p))
  if (!old.length) return
  const { error: rmErr } = await supabaseAdmin.storage.from(BUCKET).remove(old)
  if (rmErr) console.error('[/api/tenant/logo] remove:', rmErr.message)
}

async function limited(callerId: string) {
  const rl = await checkRateLimit('/api/tenant/logo', callerId)
  return rl.limited
    ? NextResponse.json({ error: 'Te veel verzoeken. Probeer later opnieuw.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfter ?? 3600) } })
    : null
}

export async function POST(request: Request) {
  let form: FormData
  try { form = await request.formData() } catch {
    return NextResponse.json({ error: 'Ongeldig verzoek.' }, { status: 400 })
  }
  const who = await resolveTenant(request, (form.get('tenantId') as string | null) || null)
  if ('error' in who) return who.error
  const tooMany = await limited(who.caller.id)
  if (tooMany) return tooMany

  const bg = form.get('bg')
  if (bg !== 'light' && bg !== 'dark') return NextResponse.json({ error: 'Ongeldige achtergrond.' }, { status: 400 })
  const logoFile = form.get('logo'), iconFile = form.get('icon')

  // Only the background changes: no files, the stored logo stays.
  if (logoFile === null && iconFile === null) {
    const { data, error } = await supabaseAdmin.from('tenants')
      .update({ logo_bg: bg }).eq('id', who.tenantId).not('logo_url', 'is', null).select('logo_url, logo_icon_url, logo_bg')
    if (error) { console.error('[/api/tenant/logo] bg:', error.message); return NextResponse.json({ error: 'Opslaan mislukte.' }, { status: 500 }) }
    if (!data?.length) return NextResponse.json({ error: 'Er is nog geen logo.' }, { status: 400 })
    return NextResponse.json(data[0])
  }
  if (!(logoFile instanceof Blob) || !(iconFile instanceof Blob)) {
    return NextResponse.json({ error: 'Logo en icoon ontbreken.' }, { status: 400 })
  }
  if (logoFile.size > MAX_BYTES || iconFile.size > MAX_BYTES) {
    return NextResponse.json({ error: 'Het logo is te groot.' }, { status: 400 })
  }
  const logo = Buffer.from(await logoFile.arrayBuffer())
  const icon = Buffer.from(await iconFile.arrayBuffer())
  const ls = pngSize(logo), is = pngSize(icon)
  if (!ls || !is) return NextResponse.json({ error: 'Alleen PNG-bestanden.' }, { status: 400 })
  if (ls.w < 16 || ls.h < 16 || ls.w > 1200 || ls.h > 1200) return NextResponse.json({ error: 'Ongeldige afmetingen van het logo.' }, { status: 400 })
  if (is.w !== 256 || is.h !== 256) return NextResponse.json({ error: 'Ongeldige afmetingen van het icoon.' }, { status: 400 })

  // New names every time: browsers and the CDN cache the old URL for a long time.
  const id = crypto.randomUUID()
  const logoPath = `${who.tenantId}/${id}-logo.png`, iconPath = `${who.tenantId}/${id}-icon.png`
  for (const [path, body] of [[logoPath, logo], [iconPath, icon]] as const) {
    const { error } = await supabaseAdmin.storage.from(BUCKET).upload(path, body, { contentType: 'image/png', upsert: false })
    if (error) {
      console.error('[/api/tenant/logo] upload:', error.message)
      // Take back only what this request wrote; the school's current logo stays.
      const { error: rmErr } = await supabaseAdmin.storage.from(BUCKET).remove([logoPath, iconPath])
      if (rmErr) console.error('[/api/tenant/logo] cleanup:', rmErr.message)
      return NextResponse.json({ error: 'Opslaan van het logo mislukte.' }, { status: 500 })
    }
  }
  const pub = (p: string) => supabaseAdmin.storage.from(BUCKET).getPublicUrl(p).data.publicUrl
  const { error: upErr } = await supabaseAdmin.from('tenants')
    .update({ logo_url: pub(logoPath), logo_icon_url: pub(iconPath), logo_bg: bg }).eq('id', who.tenantId)
  if (upErr) {
    console.error('[/api/tenant/logo] tenant update:', upErr.message)
    const { error: rmErr } = await supabaseAdmin.storage.from(BUCKET).remove([logoPath, iconPath])
    if (rmErr) console.error('[/api/tenant/logo] cleanup:', rmErr.message)
    return NextResponse.json({ error: 'Opslaan van het logo mislukte.' }, { status: 500 })
  }
  await removeOld(who.tenantId, [logoPath, iconPath])
  return NextResponse.json({ logo_url: pub(logoPath), logo_icon_url: pub(iconPath), logo_bg: bg })
}

export async function DELETE(request: Request) {
  const url = new URL(request.url)
  const who = await resolveTenant(request, url.searchParams.get('tenantId'))
  if ('error' in who) return who.error
  const tooMany = await limited(who.caller.id)
  if (tooMany) return tooMany
  const { error } = await supabaseAdmin.from('tenants')
    .update({ logo_url: null, logo_icon_url: null, logo_bg: 'light' }).eq('id', who.tenantId)
  if (error) {
    console.error('[/api/tenant/logo] clear:', error.message)
    return NextResponse.json({ error: 'Verwijderen mislukte.' }, { status: 500 })
  }
  await removeOld(who.tenantId, [])
  return NextResponse.json({ ok: true })
}
