// In-app messages instead of the browser's alert(). On a phone alert() shows
// the site's address as its title and looks like a warning from the browser
// itself; it also blocks the page until tapped away. toast() shows the same
// text inside the app, at the top, and goes away by itself.
//
// Any client code can call toast(); <Toaster /> in the dashboard layout shows it.

export type ToastKind = 'error' | 'success' | 'info'
export interface ToastDetail { id: number; message: string; kind: ToastKind }

export const TOAST_EVENT = 'mc-toast'
let next = 1

export function toast(message: string, kind: ToastKind = 'error'): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<ToastDetail>(TOAST_EVENT, { detail: { id: next++, message, kind } }))
}
