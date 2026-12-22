// Where to go after signing in. Only our own print pages are accepted: a rapport
// link copied to another browser asks for a login there, and used to end on the
// dashboard. Anything else (another site, another page) gives the dashboard.

const FALLBACK = '/dashboard'

export function nextAfterLogin(search: string, origin: string): string {
  const raw = new URLSearchParams(search).get('next')
  if (!raw) return FALLBACK
  try {
    const u = new URL(raw, origin)
    return u.origin === origin && u.pathname.startsWith('/afdrukken/') ? u.pathname + u.search : FALLBACK
  } catch { return FALLBACK }
}

export const loginWithReturn = () =>
  `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`
