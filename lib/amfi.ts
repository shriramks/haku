import { parseDDMonYYYY, MONTH_ABBR } from '@/lib/formatter'

const AMFI_NAV_HISTORY_URL = 'https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx'
const AMFI_NAV_ALL_URL = 'https://portal.amfiindia.com/spages/NAVAll.txt'

export interface AmfiNavHistoryRow {
  schemeCode: string
  nav: number
  navDate: string // "YYYY-MM-DD"
}

/**
 * Parses AMFI's semicolon-delimited NAV rows — "Scheme Code;ISIN;ISIN;Scheme
 * Name;Plan;Option;NAV;Date" — interleaved with blank lines and category/
 * fund-house header lines (no semicolons, or a non-numeric first field), which
 * are skipped. Shared by NAVAll.txt (one row per scheme) and the dated history
 * report (one row per scheme per date in range) — same 8 fields either way.
 */
export function parseAmfiNavHistory(text: string): AmfiNavHistoryRow[] {
  const rows: AmfiNavHistoryRow[] = []
  for (const line of text.split('\n')) {
    const fields = line.split(';')
    if (fields.length !== 8) continue
    const schemeCode = fields[0].trim()
    if (!/^\d+$/.test(schemeCode)) continue
    const nav = parseFloat(fields[6])
    const navDate = parseDDMonYYYY(fields[7].trim())
    if (!navDate || isNaN(nav) || nav <= 0) continue
    rows.push({ schemeCode, nav, navDate })
  }
  return rows
}

/** "DD-Mon-YYYY", AMFI's own request-param format — the inverse of parseDDMonYYYY. */
function formatDDMonYYYY(date: Date): string {
  const dd = String(date.getDate()).padStart(2, '0')
  return `${dd}-${MONTH_ABBR[date.getMonth()]}-${date.getFullYear()}`
}

export interface AmfiScheme {
  schemeCode: string
  /** "<scheme name> - <plan> - <option>", e.g. "Example Liquid Fund - Direct Plan - Growth". */
  schemeName: string
  /** AMFI's category header, e.g. "Debt Scheme - Liquid Fund"; '' when a row precedes any header. */
  schemeType: string
}

/** "Open Ended Schemes(Debt Scheme - Liquid Fund)" -> "Debt Scheme - Liquid Fund". */
function parseCategoryHeader(line: string): string | null {
  const m = line.match(/Schemes?\s*\(\s*(.+?)\s*\)\s*$/)
  return m ? m[1] : null
}

/** Display name for one AMFI row: the name field carries neither plan nor option. */
function composeSchemeName(name: string, plan: string, option: string): string {
  return [name, plan, option.replace(/\s+Option$/i, '')]
    .map(s => s.trim())
    .filter(s => s !== '' && s !== '-')
    .join(' - ')
}

/**
 * Parses the scheme master out of NAVAll.txt — the same 8-field rows parseAmfiNavHistory
 * reads, plus the category header lines it skips ("Open Ended Schemes(Debt Scheme - Liquid
 * Fund)"), which give each following row its scheme_type. One entry per scheme code (a repeat
 * keeps the first); rows with a non-numeric code or an empty name are skipped.
 */
export function parseAmfiSchemes(text: string): AmfiScheme[] {
  const byCode = new Map<string, AmfiScheme>()
  let schemeType = ''
  for (const line of text.split('\n')) {
    const fields = line.split(';')
    if (fields.length !== 8) {
      const header = parseCategoryHeader(line)
      if (header) schemeType = header
      continue
    }
    const schemeCode = fields[0].trim()
    if (!/^\d+$/.test(schemeCode) || byCode.has(schemeCode)) continue
    const schemeName = composeSchemeName(fields[3], fields[4], fields[5])
    if (!fields[3].trim()) continue
    byCode.set(schemeCode, { schemeCode, schemeName, schemeType })
  }
  return [...byCode.values()]
}

/**
 * Fetches `url` and parses it with `parse`. AMFI sometimes answers HTTP 200 with an HTML
 * form page instead of a report, which parses to zero rows — that throws rather than
 * passing for "nothing new". No `next: revalidate`: syncMfNav is only ever run by the
 * Portfolio Prices button, which must get a fresh feed, not a cached one.
 */
async function fetchAmfi<T>(url: string, label: string, noun: string, parse: (text: string) => T[]): Promise<T[]> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })   // the history report is ~9 MB
  if (!res.ok) throw new Error(`AMFI ${label} fetch failed: ${res.status}`)
  const rows = parse(await res.text())
  if (rows.length === 0) throw new Error(`AMFI ${label} had no ${noun}`)
  return rows
}

const fetchAmfiRows = (url: string, label: string) => fetchAmfi(url, label, 'NAV rows', parseAmfiNavHistory)

/**
 * Fetches AMFI's dated NAV history report for [fromDate, toDate] (inclusive,
 * calendar days) — every scheme repeated once per trading date in range, not
 * just the latest.
 */
export function fetchAmfiNavHistory(fromDate: Date, toDate: Date): Promise<AmfiNavHistoryRow[]> {
  const url = `${AMFI_NAV_HISTORY_URL}?frmdt=${formatDDMonYYYY(fromDate)}&todt=${formatDDMonYYYY(toDate)}`
  return fetchAmfiRows(url, 'NAV history')
}

/**
 * Fetches AMFI's latest-only feed (NAVAll.txt) — one row per scheme at its most
 * recent NAV date. ~1.5 MB / ~0.3 s against ~9 MB / 2–5 s for the 10-day history
 * report, so it is the syncMfNav fast path.
 */
export function fetchAmfiLatestNavs(): Promise<AmfiNavHistoryRow[]> {
  return fetchAmfiRows(AMFI_NAV_ALL_URL, 'latest NAV')
}

/** Fetches NAVAll.txt as the scheme master (code, composed name, category) — see parseAmfiSchemes. */
export function fetchAmfiSchemes(): Promise<AmfiScheme[]> {
  return fetchAmfi(AMFI_NAV_ALL_URL, 'scheme list', 'schemes', parseAmfiSchemes)
}

/**
 * True when `navDate` is more than `maxDays` calendar days behind `today` —
 * guards the 1D-gain calc, which assumes the latest NAV is from a genuine
 * single trading day back. 4 days covers an ordinary weekend/holiday gap
 * without flagging it; a wider gap means the feed itself is stuck, and
 * blending that move into "1D" would overstate the day's gain — the failure
 * mode behind #112's 202% figure (then an annualised 1D XIRR, since retired).
 */
export function isNavStale(navDate: string, today: Date = new Date(), maxDays = 4): boolean {
  const nav = new Date(navDate + 'T00:00:00')
  const asOf = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const days = (asOf.getTime() - nav.getTime()) / 86_400_000
  return days > maxDays
}
