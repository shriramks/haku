// S&P 500 trailing earnings per share from DQYDJ's monthly table (progress log #238). The PE is the live
// index level over these earnings, so the band multiples are calibrated on that reading (playbook Part C).
// Pure parser and guards live here with the fetch, so each rule is unit-tested without the network.
import { fetchSource } from '@/lib/fetch-source'

const PE_URL = 'https://dqydj.com/sp-500-pe-ratio/'

/** Sane S&P 500 trailing PE. Outside this the page is mis-parsed or the basis has changed. */
export const SP500_PE_MIN = 14
export const SP500_PE_MAX = 35
/** Days from the first of the latest row's month; older than this means the table has stopped updating. */
export const MAX_EPS_AGE_DAYS = 90
/** How far the row's own average / earnings may sit from the PE printed beside them. */
const ROW_TOLERANCE = 0.01

export interface DqydjRow {
  /** YYYY-MM */
  month: string
  indexAverage: number
  eps: number
  pe: number
}

const cellNumber = (cell: string) => Number(cell.replace(/[$,\s]/g, '') || NaN)

/** Latest month of the table (Month "MM-YYYY" | Index Average | Earnings/Sh | Price/Earnings). */
export function parseDqydjLatest(html: string): DqydjRow {
  const table = html.match(/<table[^>]*class="[^"]*\bsp500-pe-enhanced\b[^"]*"[^>]*>([\s\S]*?)<\/table>/)?.[1]
  if (!table) throw new Error('DQYDJ table not found')
  let latest: { month: string; cells: string[] } | null = null
  for (const row of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => c[1].replace(/<[^>]*>/g, '').trim())
    const date = cells[0]?.match(/^(\d{2})-(\d{4})$/)
    if (!date) continue
    const month = `${date[2]}-${date[1]}`
    if (!latest || month > latest.month) latest = { month, cells }
  }
  if (!latest) throw new Error('DQYDJ has no monthly rows')
  const [indexAverage, eps, pe] = latest.cells.slice(1).map(cellNumber)
  if (!(indexAverage > 0 && eps > 0 && pe > 0)) throw new Error(`DQYDJ row ${latest.month} is unreadable`)
  return { month: latest.month, indexAverage, eps, pe }
}

/** Throws unless the row's figures agree with each other and its month is recent enough. */
export function checkDqydjRow(row: DqydjRow, now: Date): void {
  if (Math.abs(row.indexAverage / row.eps / row.pe - 1) > ROW_TOLERANCE) {
    throw new Error(`DQYDJ row ${row.month} does not add up (${row.indexAverage} / ${row.eps} is not ${row.pe})`)
  }
  if ((now.getTime() - Date.parse(`${row.month}-01T00:00:00Z`)) / 86_400_000 > MAX_EPS_AGE_DAYS) {
    throw new Error(`DQYDJ earnings are stale (last month ${row.month})`)
  }
}

/** Spot S&P 500 trailing PE: the live index level over the latest earnings, range-guarded. */
export function sp500Pe(level: number, eps: number): number {
  const pe = level / eps
  if (!(pe >= SP500_PE_MIN && pe <= SP500_PE_MAX)) {
    throw new Error(`S&P 500 PE ${pe.toFixed(2)} outside sane range (${SP500_PE_MIN}–${SP500_PE_MAX}) — possible parse error or methodology change`)
  }
  return pe
}

/** Latest trailing earnings per share from DQYDJ, checked. */
export async function fetchSp500Eps(now = new Date()): Promise<number> {
  const res = await fetchSource('dqydj.com', PE_URL, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`DQYDJ fetch failed: ${res.status}`)
  const row = parseDqydjLatest(await res.text())
  checkDqydjRow(row, now)
  return row.eps
}
