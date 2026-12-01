// The four marks a school can put on its rapport instead of a score
// (tenants.rapport_mode = 'mark', migration 53). The one place their keys and
// labels live: card page, overview, print and the Hulp texts all read this.
//
// The database holds the same rules (53): a closed line with Voldoende or
// Onvoldoende needs a comment, and a mark card can't be published while a
// subject has no mark or lacks that comment. These helpers only let the screens
// say so before the database refuses.

export type RapportMode = 'score' | 'mark'
export type MarkKey = 'uitstekend' | 'goed' | 'voldoende' | 'onvoldoende'

// Arabic: proposed 2026-12-01, to be confirmed by De Kroon.
export const MARKS: { key: MarkKey; nl: string; ar: string }[] = [
  { key: 'uitstekend',  nl: 'Uitstekend',  ar: 'ممتاز' },
  { key: 'goed',        nl: 'Goed',        ar: 'جيد' },
  { key: 'voldoende',   nl: 'Voldoende',   ar: 'مقبول' },
  { key: 'onvoldoende', nl: 'Onvoldoende', ar: 'غير كافٍ' },
]

export function markLabel(key: string | null | undefined): { nl: string; ar: string } | null {
  return MARKS.find(m => m.key === key) ?? null
}

/** Voldoende and Onvoldoende need a teacher's comment before the subject can be closed. */
export function needsComment(mark: string | null | undefined): boolean {
  return mark === 'voldoende' || mark === 'onvoldoende'
}

export function hasComment(comment: string | null | undefined): boolean {
  return (comment ?? '').trim().length > 0
}

/** Why this line can't be closed or published yet, or null when it can. */
export function lineProblem(l: { mark: string | null; comment: string | null }): string | null {
  if (!l.mark) return 'nog geen beoordeling'
  if (needsComment(l.mark) && !hasComment(l.comment)) return `commentaar is verplicht bij ${markLabel(l.mark)!.nl}`
  return null
}

/** The error the publish trigger raises; shown as is would read like a crash. */
export function isNotReadyError(message: string | undefined): boolean {
  return !!message && message.includes('rapport niet klaar')
}
