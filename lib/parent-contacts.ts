// Beheer → Contactgegevens ouders: checking what is typed, and matching a list
// pasted from Excel to the pupils. Pure functions, no Supabase here.

export interface PupilContact { id: string; name: string; first: string; last: string; groups: string; email: string; phone: string }

const TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmail.be': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.co': 'gmail.com',
  'gamil.com': 'gmail.com', 'hotmial.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmail.con': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outlook.con': 'outlook.com', 'telent.be': 'telenet.be', 'telenet.com': 'telenet.be', 'skynet.com': 'skynet.be',
}

/** Not an address at all (blocks saving). Empty is fine. */
export function emailProblem(email: string): string | null {
  const e = email.trim()
  return !e || /^[^\s@,;<>".]+(\.[^\s@,;<>".]+)*@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(e) ? null : 'Dit is geen geldig e-mailadres.'
}

/** The address that was probably meant, or null. A hint only: it is saved as typed. */
export function emailHint(email: string): string | null {
  const [user, domain] = email.trim().split('@')
  const better = domain && TYPOS[domain.toLowerCase()]
  return better ? `${user}@${better}` : null
}

const words = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')

/** How a pupil may be written in the list: "Yassin El Amrani" or "El Amrani, Yassin", no other order. */
export const nameKeys = (p: { first: string; last: string }) =>
  Array.from(new Set([words(`${p.first} ${p.last}`), words(`${p.last} ${p.first}`)]))

/** A phone number, not a birth date or a national number: 0..., +... or 00..., 9 to 15 digits, no date.
 *  Eleven digits starting with 0 is a national number (born in 2000-2009). */
export function isPhone(cell: string): boolean {
  const digits = cell.replace(/\D/g, '')
  return /^(\+|0)[\d\s./()-]+$/.test(cell) && digits.length >= 9 && digits.length <= 15 &&
    !(digits.length === 11 && digits[0] === '0') &&
    !/^\d{1,2}[./-]\d{1,2}[./-](\d{2}|\d{4})\b/.test(cell) && !/^\d{2}\.\d{2}\.\d{2}\s*-/.test(cell)
}

/** Excel drops the first 0 of a number: 470123456 is the mobile number 0470123456. */
export function readPhone(cell: string): string | undefined {
  if (isPhone(cell)) return cell
  return /^4\d{8}$/.test(cell.replace(/\s/g, '')) ? `0${cell}` : undefined
}

export interface PasteResult {
  fill: { id: string; name: string; email?: string; phone?: string }[]
  /** Lines that change nothing, with the reason. */
  skipped: { line: string; why: string }[]
}

/**
 * Match pasted lines to pupils. Only an exact name counts, and only empty fields
 * are filled: a wrong address would send a child's news to a stranger, so
 * nothing is guessed and nothing is overwritten. `others`: pupils who are not in
 * the list any more; a line with such a name may be about them, so it is skipped.
 */
export function matchPaste(text: string, pupils: PupilContact[], others: { first: string; last: string }[] = []): PasteResult {
  const byName = new Map<string, Set<PupilContact | null>>()
  const add = (p: { first: string; last: string }, who: PupilContact | null) => {
    for (const k of nameKeys(p)) byName.set(k, (byName.get(k) ?? new Set()).add(who))
  }
  pupils.forEach(p => add(p, p)); others.forEach(o => add(o, null))

  const skipped: PasteResult['skipped'] = []
  const rows = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => {
    const cells = line.split(line.includes('\t') ? '\t' : ';').map(c => c.trim()).filter(Boolean)
    const email = cells.find(c => c.includes('@')), phoneCell = cells.find(readPhone), phone = phoneCell && readPhone(phoneCell)
    // Dates and numbers next to the name (birth date, national number) are left out.
    const key = words(cells.filter(c => c !== email && c !== phoneCell && /\p{L}/u.test(c)).join(' '))
    return { line, email, phone, key }
  })
  // The same name on two lines with other details: maybe two children. Neither is used.
  const seen = new Map<string, Set<string>>()
  for (const r of rows) seen.set(r.key, (seen.get(r.key) ?? new Set()).add(`${r.email?.toLowerCase() ?? ''}|${r.phone ?? ''}`))

  const fill = new Map<string, PasteResult['fill'][number]>()
  for (const { line, email, phone, key } of rows) {
    const skip = (why: string) => skipped.push({ line, why })
    if (!email && !phone) { skip('geen e-mailadres of telefoonnummer'); continue }
    if (email && emailProblem(email)) { skip('ongeldig e-mailadres'); continue }
    const found = Array.from(byName.get(key) ?? [])
    if (!found.length) { skip('geen leerling met deze naam'); continue }
    if (found.length > 1) { skip('meer dan één leerling met deze naam'); continue }
    if (!found[0]) { skip('deze leerling is niet meer actief'); continue }
    if (seen.get(key)!.size > 1) { skip('staat twee keer in de lijst met andere gegevens'); continue }
    const p = found[0]
    const next = { id: p.id, name: p.name, ...(email && !p.email ? { email } : {}), ...(phone && !p.phone ? { phone } : {}) }
    if (next.email || next.phone) fill.set(p.id, next)
    else skip('al ingevuld')
  }
  return { fill: Array.from(fill.values()), skipped }
}
