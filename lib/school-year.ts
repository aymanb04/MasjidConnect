/** The school year a day falls in, for a school that has none yet. From July on: the coming one. */
export function schoolYearFor(day: Date): { name: string; start_date: string; end_date: string } {
  const year = day.getMonth() >= 6 ? day.getFullYear() : day.getFullYear() - 1
  return { name: `${year}-${year + 1}`, start_date: `${year}-09-01`, end_date: `${year + 1}-06-30` }
}
