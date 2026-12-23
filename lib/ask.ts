// In-app questions instead of the browser's confirm(). On a phone confirm()
// shows the site's address as its title and "OK / Annuleer" buttons, which
// read like a browser warning and say nothing about what will happen.
//
//   if (!(await ask('Dit punt verwijderen?'))) return
//
// <AskHost /> in the dashboard layout shows the question; the answer comes
// back as a promise (Esc, the backdrop and "Nee" all answer false).

export interface AskDetail { id: number; message: string; resolve: (ok: boolean) => void }
export const ASK_EVENT = 'mc-ask'
let next = 1

export function ask(message: string): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false)
  return new Promise(resolve => {
    window.dispatchEvent(new CustomEvent<AskDetail>(ASK_EVENT, { detail: { id: next++, message, resolve } }))
  })
}

const VERBS = ['verwijderen', 'publiceren', 'archiveren', 'annuleren', 'ongedaan maken', 'overnemen', 'sturen', 'opnieuw berekenen', 'aanmaken', 'zichtbaar maken', 'uitvoeren']
/** "Ja, verwijderen" for "Dit punt verwijderen?"; red when it removes or undoes something. */
export function answerFor(message: string): { label: string; danger: boolean } {
  const first = message.split('\n')[0].toLowerCase()
  const verb = VERBS.find(v => first.includes(v + '?') || first.includes(v + ' ')) ?? VERBS.find(v => first.includes(v))
  return {
    label: verb ? `Ja, ${verb}` : 'Ja, doorgaan',
    danger: /verwijderen|annuleren|ongedaan|archiveren/.test(first),
  }
}
