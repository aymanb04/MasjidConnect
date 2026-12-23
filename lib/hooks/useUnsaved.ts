'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { ask } from '@/lib/ask'

/**
 * Ask before someone leaves with work that is not saved: closing or reloading
 * the tab, or a link in the app. `savesOnBlur`: the fields save themselves when
 * they are left, so leave them first and only ask when that did not work.
 */
export function useUnsaved(unsaved: boolean, question: string, savesOnBlur = false): void {
  const router = useRouter()
  const now = useRef({ unsaved, question })
  useEffect(() => { now.current = { unsaved, question } })

  useEffect(() => {
    if (!unsaved) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    const click = async (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || a.target === '_blank' || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return
      const url = new URL(a.href, window.location.href)
      if (url.origin !== window.location.origin || (url.pathname === window.location.pathname && url.search === window.location.search)) return
      e.preventDefault(); e.stopPropagation()
      if (savesOnBlur) {
        (document.activeElement as HTMLElement | null)?.blur?.()
        for (let i = 0; i < 30 && now.current.unsaved; i++) await new Promise(r => setTimeout(r, 100))
      }
      if (!now.current.unsaved || await ask(now.current.question)) router.push(url.pathname + url.search + url.hash)
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', click, true)   // before next/link sees it
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('click', click, true) }
  }, [unsaved, router, savesOnBlur])
}
