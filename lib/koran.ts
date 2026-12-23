// Koran-beurten (migration 64): the soera list, and what comes next for a pupil.

/** Name and number of verses, soera 1 to 114 (Hafs count, 6236 verses together). */
export const SURAHS: readonly (readonly [string, number])[] = [
  ["Al-Fatiha", 7], ["Al-Baqara", 286], ["Aal-Imran", 200], ["An-Nisa", 176], ["Al-Ma'ida", 120],
  ["Al-An'am", 165], ["Al-A'raf", 206], ["Al-Anfal", 75], ["At-Tawba", 129], ["Yunus", 109],
  ["Hud", 123], ["Yusuf", 111], ["Ar-Ra'd", 43], ["Ibrahim", 52], ["Al-Hijr", 99],
  ["An-Nahl", 128], ["Al-Isra", 111], ["Al-Kahf", 110], ["Maryam", 98], ["Ta-Ha", 135],
  ["Al-Anbiya", 112], ["Al-Hajj", 78], ["Al-Mu'minun", 118], ["An-Nur", 64], ["Al-Furqan", 77],
  ["Ash-Shu'ara", 227], ["An-Naml", 93], ["Al-Qasas", 88], ["Al-Ankabut", 69], ["Ar-Rum", 60],
  ["Luqman", 34], ["As-Sajda", 30], ["Al-Ahzab", 73], ["Saba", 54], ["Fatir", 45],
  ["Ya-Sin", 83], ["As-Saffat", 182], ["Sad", 88], ["Az-Zumar", 75], ["Ghafir", 85],
  ["Fussilat", 54], ["Ash-Shura", 53], ["Az-Zukhruf", 89], ["Ad-Dukhan", 59], ["Al-Jathiya", 37],
  ["Al-Ahqaf", 35], ["Muhammad", 38], ["Al-Fath", 29], ["Al-Hujurat", 18], ["Qaf", 45],
  ["Adh-Dhariyat", 60], ["At-Tur", 49], ["An-Najm", 62], ["Al-Qamar", 55], ["Ar-Rahman", 78],
  ["Al-Waqi'a", 96], ["Al-Hadid", 29], ["Al-Mujadila", 22], ["Al-Hashr", 24], ["Al-Mumtahana", 13],
  ["As-Saff", 14], ["Al-Jumu'a", 11], ["Al-Munafiqun", 11], ["At-Taghabun", 18], ["At-Talaq", 12],
  ["At-Tahrim", 12], ["Al-Mulk", 30], ["Al-Qalam", 52], ["Al-Haqqa", 52], ["Al-Ma'arij", 44],
  ["Nuh", 28], ["Al-Jinn", 28], ["Al-Muzzammil", 20], ["Al-Muddaththir", 56], ["Al-Qiyama", 40],
  ["Al-Insan", 31], ["Al-Mursalat", 50], ["An-Naba", 40], ["An-Nazi'at", 46], ["Abasa", 42],
  ["At-Takwir", 29], ["Al-Infitar", 19], ["Al-Mutaffifin", 36], ["Al-Inshiqaq", 25], ["Al-Buruj", 22],
  ["At-Tariq", 17], ["Al-A'la", 19], ["Al-Ghashiya", 26], ["Al-Fajr", 30], ["Al-Balad", 20],
  ["Ash-Shams", 15], ["Al-Layl", 21], ["Ad-Duha", 11], ["Ash-Sharh", 8], ["At-Tin", 8],
  ["Al-Alaq", 19], ["Al-Qadr", 5], ["Al-Bayyina", 8], ["Az-Zalzala", 8], ["Al-Adiyat", 11],
  ["Al-Qari'a", 11], ["At-Takathur", 8], ["Al-Asr", 3], ["Al-Humaza", 9], ["Al-Fil", 5],
  ["Quraysh", 4], ["Al-Ma'un", 7], ["Al-Kawthar", 3], ["Al-Kafirun", 6], ["An-Nasr", 3],
  ["Al-Masad", 5], ["Al-Ikhlas", 4], ["Al-Falaq", 5], ["An-Nas", 6],
]

export type TurnKind = 'nieuw' | 'herhaling'
export type TurnResult = 'vlot' | 'oefenen' | 'opnieuw'
export interface KoranTurn {
  id: string; student_id: string; heard_on: string; created_at: string
  surah: number; ayah_from: number; ayah_to: number; kind: TurnKind; result: TurnResult
}
export const TURN_COLUMNS = 'id, student_id, heard_on, created_at, surah, ayah_from, ayah_to, kind, result'

export const TURN_RESULTS: { key: TurnResult; label: string; chip: string }[] = [
  { key: 'vlot',    label: 'Vlot',        chip: 'bg-green-100 text-green-800' },
  { key: 'oefenen', label: 'Nog oefenen', chip: 'bg-amber-100 text-amber-800' },
  { key: 'opnieuw', label: 'Opnieuw',     chip: 'bg-red-100 text-red-800' },
]
export const turnResult = (r: TurnResult) => TURN_RESULTS.find(x => x.key === r)!

export const passage = (t: Pick<KoranTurn, 'surah' | 'ayah_from' | 'ayah_to'>) =>
  `${SURAHS[t.surah - 1]?.[0] ?? `Soera ${t.surah}`} ${t.ayah_from === t.ayah_to ? t.ayah_from : `${t.ayah_from}–${t.ayah_to}`}`

/** Newest first; two turns on one day in the order they were entered. */
export const newestFirst = (a: KoranTurn, b: KoranTurn) =>
  b.heard_on.localeCompare(a.heard_on) || b.created_at.localeCompare(a.created_at)

export interface TurnDraft { surah: number | null; from: string; to: string; kind: TurnKind }

/**
 * What to fill in beforehand, from the pupil's turns (newest first).
 * It goes on from the last NEW passage: "Opnieuw" gives the same verses again,
 * otherwise the next verses of the soera, as many as last time. At the end of a
 * soera nothing is guessed: some classes go up through the Koran, others down.
 */
export function nextTurn(turns: KoranTurn[]): TurnDraft {
  const last = turns.find(t => t.kind === 'nieuw')
  if (!last) return { surah: null, from: '1', to: '', kind: 'nieuw' }
  if (last.result === 'opnieuw') return { surah: last.surah, from: String(last.ayah_from), to: String(last.ayah_to), kind: 'nieuw' }
  const end = SURAHS[last.surah - 1][1]
  if (last.ayah_to >= end) return { surah: null, from: '1', to: '', kind: 'nieuw' }
  return {
    surah: last.surah, from: String(last.ayah_to + 1), kind: 'nieuw',
    to: String(Math.min(end, last.ayah_to + 1 + last.ayah_to - last.ayah_from)),
  }
}

/** Message for the teacher, or null when the passage is right. */
export function draftProblem(d: TurnDraft): string | null {
  if (!d.surah) return 'Kies een soera.'
  const [name, end] = SURAHS[d.surah - 1]
  const from = Number(d.from), to = Number(d.to || d.from)
  if (!/^\d+$/.test(d.from.trim()) || from < 1) return 'Vul in vanaf welk vers.'
  if (d.to.trim() && !/^\d+$/.test(d.to.trim())) return 'Vul in tot welk vers.'
  if (to < from) return 'Het laatste vers komt vóór het eerste.'
  if (to > end) return `${name} heeft ${end} ${end === 1 ? 'vers' : 'verzen'}.`
  return null
}

/** Pupils in the order they should come: never or longest ago first, today's at the end. */
export function turnOrder<P extends { id: string; name: string }>(pupils: P[], byPupil: Map<string, KoranTurn[]>): P[] {
  const last = (p: P) => byPupil.get(p.id)?.[0]?.heard_on ?? ''
  return [...pupils].sort((a, b) => last(a).localeCompare(last(b)) || a.name.localeCompare(b.name, 'nl'))
}
