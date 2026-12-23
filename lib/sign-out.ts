import { supabase } from '@/lib/supabase/singleton'

/**
 * Sign out, also without a connection. supabase-js keeps the session in the
 * browser when the server cannot be reached: on a shared device the next person
 * would still be logged in, and /login would send everybody back to the dashboard.
 */
export async function signOut(scope: 'global' | 'local' = 'global'): Promise<void> {
  const { error } = await supabase.auth.signOut({ scope })
  if (!error) return
  console.error('[sign-out]', error.message)
  for (const key of Object.keys(window.localStorage)) {
    if (/^sb-.+-auth-token/.test(key)) window.localStorage.removeItem(key)
  }
}
