/**
 * A score as people type it: "7,5" and "7.5" are the same. Used with a TEXT field:
 * in a number field some browsers drop the comma, and 7,5 became 75.
 * null = empty, NaN = not a number.
 */
export function parseScore(raw: string): number | null {
  const t = raw.trim().replace(',', '.')
  if (t === '') return null
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN
}
export const showScore = (n: number | null | undefined) => (n === null || n === undefined || Number.isNaN(n) ? '' : String(n).replace('.', ','))
