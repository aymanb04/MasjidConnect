'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useProfile } from '@/lib/hooks/useProfile'
import { needsTermsAcceptance } from '@/lib/terms'
import { supabase } from '@/lib/supabase/singleton'
import Sidebar from '@/components/layout/Sidebar'
import { SchoolLogo } from '@/components/ui/SchoolLogo'
import { TENANT_UPDATED } from '@/components/features/admin/LogoUploader'
import { FeedbackButton } from '@/components/features/feedback/FeedbackButton'
import { RapportSeenPrompt } from '@/components/features/rapport/RapportSeenPrompt'
import { Toaster } from '@/components/ui/Toaster'
import { AskHost } from '@/components/ui/AskHost'
import type { Tenant } from '@/lib/types'
import { Menu } from 'lucide-react'

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
    const { profile, loading, offline } = useProfile()
    const router = useRouter()
    const [sidebarOpen, setSidebarOpen] = useState(false)
    const [tenant, setTenant] = useState<Tenant | null>(null)

    useEffect(() => {
        if (loading) return
        if (!profile) {
            router.push('/login')
        } else if (needsTermsAcceptance(profile)) {
            router.push('/akkoord')
        } else if (profile.must_change_password) {
            // Still on a password the school handed out on paper (migration 37).
            router.push('/wachtwoord-instellen')
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
    }, [loading, profile])

    useEffect(() => {
        if (!profile?.tenant_id) return
        const tid = profile.tenant_id
        const load = () => supabase.from('tenants').select('*').eq('id', tid).single()
            .then(({ data, error }) => { if (error) console.error(error); else setTenant(data) })
        load()
        // A new logo in Beheer shows in the sidebar and phone bar at once.
        window.addEventListener(TENANT_UPDATED, load)
        return () => window.removeEventListener(TENANT_UPDATED, load)
    }, [profile])

    if (loading) {
        return (
            <div className="flex h-dvh items-center justify-center" style={{ backgroundColor: '#F8F7F4' }}>
                <div className="flex flex-col items-center gap-3">
                    <div className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: '#1B6B4A', borderTopColor: 'transparent' }} />
                    <p role="status" className="px-6 text-center text-sm text-gray-500">
                        {offline ? 'De verbinding is traag of weg. We blijven het proberen.' : 'Laden…'}
                    </p>
                </div>
            </div>
        )
    }

    // Don't flash the dashboard while redirecting to /login, /akkoord or
    // /wachtwoord-instellen.
    if (!profile || needsTermsAcceptance(profile) || profile.must_change_password) return null

    return (
        <div className="flex h-dvh overflow-hidden" style={{ backgroundColor: '#F8F7F4' }}>
            {/* Mobile overlay */}
            {sidebarOpen && (
                <div
                    className="fixed inset-0 z-40 bg-black/50 sidenav:hidden"
                    onClick={() => setSidebarOpen(false)}
                />
            )}

            {/* Sidebar — fixed overlay on mobile, static on desktop */}
            <div className={`fixed inset-y-0 left-0 z-50 transition-transform duration-200 sidenav:static sidenav:translate-x-0 flex-shrink-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
                <Sidebar profile={profile} tenant={tenant} onClose={() => setSidebarOpen(false)} />
            </div>

            <main
                data-scroll-container
                className="flex-1 overflow-y-auto overscroll-y-contain min-w-0"
                style={{
                    // Keep content clear of the notch (landscape) and home indicator
                    paddingLeft: 'env(safe-area-inset-left, 0px)',
                    paddingRight: 'env(safe-area-inset-right, 0px)',
                    // + room for the round feedback button (bottom-right, fixed): without
                    // it the last card's delete button on /rooster sat under it (2026-11-01).
                    paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 4.5rem)',
                }}
            >
                {/* Mobile top bar */}
                {/* Full-bleed: <main> is indented by the side insets (landscape notch), so
                    the bar pulls itself back out with negative margins and pads its
                    contents in again. Otherwise it stopped short of both edges. */}
                <div className="sticky top-0 z-30 flex items-center justify-between bg-white border-b border-gray-200 sidenav:hidden" style={{
                    paddingTop: 'max(0.75rem, env(safe-area-inset-top))', paddingBottom: '0.75rem',
                    marginLeft: 'calc(-1 * env(safe-area-inset-left, 0px))', marginRight: 'calc(-1 * env(safe-area-inset-right, 0px))',
                    paddingLeft: 'calc(1rem + env(safe-area-inset-left, 0px))', paddingRight: 'calc(1rem + env(safe-area-inset-right, 0px))',
                }}>
                    <button
                        onClick={() => setSidebarOpen(true)}
                        className="p-1 -ml-1 text-gray-600 hover:text-gray-900"
                        aria-label="Menu openen"
                    >
                        <Menu size={20} />
                    </button>
                    {/* The school's logo next to its name: phones are where most people use
                        the app, and the bar used to show the name only. */}
                    <span className="flex items-center gap-2 min-w-0 px-2">
                        <SchoolLogo tenant={tenant} variant="full" maxWidth={112} maxHeight={28} className="flex-shrink-0" />
                        <span className="font-semibold text-sm text-gray-900 truncate">
                            {tenant?.name ?? 'MasjidConnect'}
                        </span>
                    </span>
                    <div className="w-7 flex-shrink-0" />
                </div>

                <div className="max-w-6xl mx-auto px-4 py-6 sm:px-6 sm:py-8">
                    {children}
                </div>
            </main>

            {/* Floating feedback button — visible on all dashboard pages */}
            <FeedbackButton />
            <Toaster />
            <AskHost />

            {/* A published rapport the pupil has not confirmed yet (migration 61). */}
            {profile.role === 'student' && profile.tenant_id && (
                <RapportSeenPrompt pupilId={profile.id} tenantId={profile.tenant_id} />
            )}
        </div>
    )
}
