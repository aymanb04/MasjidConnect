// Beheer → Contactgegevens ouders: checking what is typed, and matching a list
// pasted from Excel to the pupils. Pure functions, no Supabase here.

export interface PupilContact { id: string; name: string; groups: string; email: string; phone: string }

const TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmail.be': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.co': 'gmail.com',
  'gamil.com': 'gmail.com', 'hotmial.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmail.con': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outlook.con': 'outlook.com', 'telent.be': 'telenet.be', 'telenet.com': 'telenet.be', 'skynet.com': 'skynet.be',
}

/** Not an address at all (blocks saving). Empty is fine. */
export function emailProblem(email: string): string | null {
  const e = email.trim()
  return !e || /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>.]{2,}$/.test(e) ? null : 'Dit is geen geldig e-mailadres.'
}

/** The address that was probably meant, or null. A hint only: it is saved as typed. */
export function emailHint(email: string): string | null {
  const [user, domain] = email.trim().split('@')
  const better = domain && TYPOS[domain.toLowerCase()]
  return better ? `${user}@${better}` : null
}

/** Same name in any order, without accents, capitals and punctuation: "El Amrani, Yassin" = "Yassin El Amrani". */
export const nameKey = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^\p{L}\p{N}]+/u).filter(Boolean).sort().join(' ')

export interface PasteResult {
  fill: { id: string; name: string; email?: string; phone?: string }[]
  /** Lines that change nothing, with the reason. */
  skipped: { line: string; why: string }[]
}

/**
 * Match pasted lines to pupils. Only an exact name (nameKey) counts, and only
 * empty fields are filled: a wrong address would send a child's news to a
 * stranger, so nothing is guessed and nothing is overwritten.
 */
export function matchPaste(text: string, pupils: PupilContact[]): PasteResult {
  const byName = new Map<string, PupilContact[]>()
  for (const p of pupils) byName.set(nameKey(p.name), [...(byName.get(nameKey(p.name)) ?? []), p])
  const fill = new Map<string, PasteResult['fill'][number]>(), skipped: PasteResult['skipped'] = []

  for (const line of text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    const cells = line.split(line.includes('\t') ? '\t' : ';').map(c => c.trim()).filter(Boolean)
    const email = cells.find(c => c.includes('@'))
    const phone = cells.find(c => !c.includes('@') && /^[+\d][\d\s./()-]{7,}$/.test(c))
    const name = cells.filter(c => c !== email && c !== phone).join(' ')
    const skip = (why: string) => skipped.push({ line, why })
    if (!email && !phone) { skip('geen e-mailadres of telefoonnummer'); continue }
    if (email && emailProblem(email)) { skip('ongeldig e-mailadres'); continue }
    const found = byName.get(nameKey(name)) ?? []
    if (found.length !== 1) { skip(found.length ? 'meer dan één leerling met deze naam' : 'geen leerling met deze naam'); continue }

    const p = found[0], had = fill.get(p.id)
    if ((had?.email && email && had.email.toLowerCase() !== email.toLowerCase()) || (had?.phone && phone && had.phone !== phone)) {
      skip('staat twee keer in de lijst met andere gegevens'); continue
    }
    const next = { ...had, id: p.id, name: p.name, ...(email && !p.email ? { email } : {}), ...(phone && !p.phone ? { phone } : {}) }
    if (next.email || next.phone) fill.set(p.id, next)
    else skip('al ingevuld')
  }
  return { fill: Array.from(fill.values()), skipped }
}
