// "Lijkt op een bestaande gebruiker": catches a second account for the same
// person before it is made. On 2026-12-20 one pupil had two active accounts for
// two months (two spellings of the surname, one letter doubled), and her
// per-pupil homework went to the account she never used.
//
// Pure functions: no Supabase here, so the matching can be tested on its own.

export interface NamedPerson { id: string; first_name: string | null; last_name: string | null; role: string; is_active?: boolean | null }

/** Lower case, no accents, no spaces, hyphens or apostrophes: "El Abbousi" = "elabbousi". */
export function normName(s: string | null | undefined): string {
  return (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '')
}

/** Edit distance (insert, delete, replace), stopping early once it passes `max`. */
export function editDistance(a: string, b: string, max = Infinity): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      rowMin = Math.min(rowMin, cur[j])
    }
    if (rowMin > max) return max + 1
    prev = cur
  }
  return prev[b.length]
}

/**
 * People whose name is the same or nearly the same as the one being typed, in
 * either order (first-last or last-first), closest first. "Nearly" = at most one
 * typo per five letters, minimum two: "Yasmine El abbousi" matches
 * "Yasmin Elaboussi", but "Adam Test" does not match "Ines Test".
 */
export function similarPeople<T extends NamedPerson>(first: string, last: string, people: T[], limit = 3): T[] {
  const typed = normName(first) + normName(last)
  if (normName(first).length < 2 || normName(last).length < 2) return []
  const max = Math.max(2, Math.floor(typed.length / 5))
  const scored: { p: T; d: number }[] = []
  for (const p of people) {
    const a = normName(p.first_name) + normName(p.last_name)
    const b = normName(p.last_name) + normName(p.first_name)
    const d = Math.min(editDistance(typed, a, max), editDistance(typed, b, max))
    if (d <= max) scored.push({ p, d })
  }
  return scored.sort((x, y) => x.d - y.d).slice(0, limit).map(x => x.p)
}
