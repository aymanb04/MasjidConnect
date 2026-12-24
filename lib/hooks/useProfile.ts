'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase/singleton'
import { signOut } from '@/lib/sign-out'
import { noAnswer } from '@/lib/password'
import type { Profile } from '@/lib/types'
import { PROFILE_COLUMNS } from '@/lib/profile-contacts'

/**
 * Clear the session and leave for /login.
 *
 * A valid session whose profiles row is missing used to spin the app: the
 * dashboard layout pushes /login whenever `profile` is null, and /login pushes
 * authenticated visitors back to /dashboard — several redirects per second,
 * pinning the browser (hit 2026-08-11). It happens whenever an auth user
 * outlives its profile row, which is easy to cause: deleting a row in the
 * profiles table does NOT delete the auth user. Since the session is
 * unusable either way, drop it so the cycle cannot start.
 */
async function endSession(reason: string) {
    await signOut('local')   // this device, not the person's other ones
    window.location.href = `/login?reden=${reason}`
}

type Loaded = { profile: Profile | null; fatal: string | null }

async function loadProfile(userId: string): Promise<Loaded> {
    // maybeSingle(), not single(): zero rows comes back as data=null/error=null,
    // which is how a genuinely missing profile stays distinguishable from a
    // transient query failure. single() reports both as an error, and signing a
    // user out on a network blip would be worse than the bug being fixed.
    // init() below keeps calling this for as long as the server cannot be reached.
    for (const wait of [0, 1000]) {   // supabase-js retries a few times itself too
        if (wait) await new Promise(r => setTimeout(r, wait))
        const { data, error } = await supabase.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle()
        if (error) { console.error(error); continue }
        if (!data) return { profile: null, fatal: 'geen-profiel' }
        return { profile: data as Profile, fatal: null }
    }
    return { profile: null, fatal: 'profiel-onbereikbaar' }
}

export function useProfile() {
    const [profile, setProfile] = useState<Profile | null>(null)
    // Always start "loading", on the server and in the browser alike. (Starting
    // from the session in localStorage made the browser's first render differ
    // from the server's: a hydration error on every dashboard page.) Logged out
    // is decided by getSession() below; an expired access token is NOT logged
    // out, getSession() mints a new one from the refresh token.
    const [loading, setLoading] = useState(true)
    // The profile does not come (or slowly): say so and keep trying. Signing out for that threw
    // people out of the app, and back and forth between /login and /dashboard.
    const [offline, setOffline] = useState(false)

    useEffect(() => {
        let live = true
        const slow = setTimeout(() => { if (live) setOffline(true) }, 8000)
        async function init() {
            let loaded: Profile | null = null, fatal: string | null = null
            for (;;) {
                const { data: { session }, error } = await supabase.auth.getSession()
                if (session?.user) ({ profile: loaded, fatal } = await loadProfile(session.user.id))
                // No session, but because the expired token could not be renewed without
                // a connection: still logged in, so wait instead of asking to log in.
                else if (!error || !noAnswer(error)) { clearTimeout(slow); if (live) setLoading(false); return }
                if (!live) return
                if (session?.user && fatal !== 'profiel-onbereikbaar') break
                await new Promise(r => setTimeout(r, 3000))
                if (!live) return
            }
            clearTimeout(slow)
            if (!live) return
            setOffline(false)
            if (fatal) { await endSession(fatal); return }
            if (loaded?.is_active === false) { await endSession('gearchiveerd'); return }
            setProfile(loaded)
            setLoading(false)
        }
        init()

        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
            if (event === 'SIGNED_OUT') { setProfile(null); setLoading(false) }
            if (event === 'TOKEN_REFRESHED' && session?.user) {
                // Deferred via setTimeout: awaiting a PostgREST call inside this
                // callback deadlocks supabase-js — the auth lock is held while
                // events are emitted, and .from() waits on that same lock.
                setTimeout(async () => {
                    const { profile: loaded, fatal } = await loadProfile(session.user.id)
                    // Bad reception right after waking up: keep what we have, signing
                    // out here would throw away what someone is typing.
                    if (fatal === 'profiel-onbereikbaar') return
                    if (fatal) { await endSession(fatal); return }
                    if (loaded?.is_active === false) { await endSession('gearchiveerd'); return }
                    // The same object when nothing changed: pages reload on a new
                    // one, and that wiped unsaved text about once an hour.
                    setProfile(prev => (JSON.stringify(prev) === JSON.stringify(loaded) ? prev : loaded))
                }, 0)
            }
        })
        return () => { live = false; clearTimeout(slow); subscription.unsubscribe() }
    }, [])

    return { profile, loading, offline }
}
