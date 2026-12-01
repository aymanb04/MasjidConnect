// A school's logo, the one place every screen gets it from.
//
//   variant="full": the whole logo, sized by the caller's max box (sidebar,
//     phone bar). A wide logo stays wide: squeezed into a small square, a 4:1
//     logo was 6px tall (2026-12-01 review). Renders nothing without a logo.
//   variant="icon": a fixed square (superadmin list): the square icon, else the
//     logo contained, else the "م" mark.
//
// logo_bg 'dark' (migration 54) puts a light logo on a dark plate; on white it
// was invisible.

import { MeemMark } from '@/components/ui/MeemMark'

export interface LogoSource {
  logo_url?: string | null
  logo_icon_url?: string | null
  logo_bg?: string | null
}

const DARK = '#1f2937'

export function SchoolLogo({ tenant, variant, maxWidth, maxHeight, size = 40, className = '' }: {
  tenant: LogoSource | null | undefined
  variant: 'full' | 'icon'
  maxWidth?: number
  maxHeight?: number
  size?: number
  className?: string
}) {
  const dark = tenant?.logo_bg === 'dark'

  if (variant === 'full') {
    if (!tenant?.logo_url) return null
    return (
      <span className={`inline-flex items-center rounded-lg ${dark ? 'px-2 py-1.5' : ''} ${className}`}
        style={dark ? { backgroundColor: DARK } : undefined}>
        {/* eslint-disable-next-line @next/next/no-img-element -- older logos may still live on the school's own host */}
        <img src={tenant.logo_url} alt="" className="block w-auto h-auto"
          style={{ maxWidth, maxHeight }} />
      </span>
    )
  }

  const src = tenant?.logo_icon_url || tenant?.logo_url
  return (
    <span
      className={`inline-flex items-center justify-center rounded-xl overflow-hidden flex-shrink-0 ${src && !dark ? 'bg-white border border-border' : ''} ${className}`}
      style={{ width: size, height: size, backgroundColor: src ? (dark ? DARK : undefined) : '#1B6B4A' }}
    >
      {src
        // eslint-disable-next-line @next/next/no-img-element -- older logos may still live on the school's own host
        ? <img src={src} alt="" className="w-full h-full object-contain p-0.5" />
        : <MeemMark className="text-white" size={Math.round(size * 0.78)} />}
    </span>
  )
}
