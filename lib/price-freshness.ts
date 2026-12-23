// Pure date helpers for saved prices — no server imports.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000
const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The IST calendar day (YYYY-MM-DD) of a timestamp, or null if it does not parse. */
export function istDay(iso: string): string | null {
  const ms = new Date(iso).getTime()
  return Number.isNaN(ms) ? null : new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10)
}

/** '2026-09-24' → '24 Sep'. String parse with a fixed month table: identical on server and browser. */
export function shortDate(isoDay: string): string {
  const month = parseInt(isoDay.slice(5, 7), 10)
  const day = parseInt(isoDay.slice(8, 10), 10)
  return `${day} ${MONTH_ABBR[month - 1]}`
}
