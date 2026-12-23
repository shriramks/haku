/**
 * Where each holding's daily closes come from (progress log #262): NSE's end-of-day file for an NSE listing,
 * CNBC for US and London ones, Yahoo's hourly bars for anything else.
 */

import { fetchDailyCloses, type QuoteTarget } from './market-data'
import type { Bar, DayCloses } from './price-day'
import { istDay } from './price-freshness'
import { parseDDMonYYYY } from './formatter'

const DAY_MS = 86_400_000
/** CNBC and NSE's file host refuse a bare user agent. */
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const sourceInit = (): RequestInit => ({
  headers: { 'User-Agent': BROWSER_UA, Accept: '*/*', 'Accept-Language': 'en-US' },
  cache: 'no-store',
  signal: AbortSignal.timeout(15_000),
})

/** Calendar days of NSE files asked for: enough for the 5 sessions the Portfolio can read, holidays included. */
const NSE_DAYS = 12
/** Equity, trade-to-trade, SME, REIT and InvIT series. The file's other series are debt. */
const NSE_SERIES = new Set(['EQ', 'BE', 'BZ', 'SM', 'ST', 'RR', 'IV'])

/**
 * Official close by NSE symbol from the end-of-day CSV asked for `date`; only rows dated that day count,
 * because NSE answers some non-trading days with a copy of the previous session's file. Null when none is.
 * Throws if the reply is not a price file.
 */
export function parseNseCloseFile(text: string, date: string): Map<string, number> | null {
  const [head, ...rows] = text.split('\n').map(line => line.split(',').map(cell => cell.trim()))
  const symbol = head.indexOf('SYMBOL'), series = head.indexOf('SERIES'), close = head.indexOf('CLOSE_PRICE'), day = head.indexOf('DATE1')
  if (symbol < 0 || series < 0 || close < 0 || day < 0) throw new Error('Not an NSE price file')
  const closes = new Map<string, number>()
  for (const row of rows) {
    const price = Number(row[close])
    if (NSE_SERIES.has(row[series]) && price > 0 && parseDDMonYYYY(row[day] ?? '') === date) closes.set(row[symbol], price)
  }
  return closes.size > 0 ? closes : null
}

/** One day's closes; null when NSE has none for that day (a holiday, or not published yet). */
async function fetchNseCloseFile(date: string): Promise<Map<string, number> | null> {
  const [y, m, d] = date.split('-')
  const res = await fetch(`https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${d}${m}${y}.csv`, sourceInit())
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`NSE price file: ${res.status}`)
  return parseNseCloseFile(await res.text(), date)
}

/** The files of the days before `today`, oldest first. Null if any could not be read, or none exists. */
async function fetchNseSessions(today: string): Promise<[date: string, closes: Map<string, number>][] | null> {
  const dates = Array.from({ length: NSE_DAYS }, (_, i) =>
    new Date(Date.parse(`${today}T00:00:00Z`) - (NSE_DAYS - i) * DAY_MS).toISOString().slice(0, 10))
  try {
    const files = await Promise.all(dates.map(fetchNseCloseFile))
    const sessions = dates.flatMap((date, i): [string, Map<string, number>][] => files[i] ? [[date, files[i]]] : [])
    return sessions.length > 0 ? sessions : null
  } catch {
    return null
  }
}

interface CnbcListing {
  symbol: string
  timeZone: string
  /** The exchange's closing time, HH:MM in its own zone. */
  closesAt: string
}

/** CNBC's name for a US or London listing, by its Yahoo symbol. Null for any other exchange. */
export function cnbcListing(yahooSymbol: string): CnbcListing | null {
  if (yahooSymbol.endsWith('.L')) return { symbol: `${yahooSymbol.slice(0, -2)}-GB`, timeZone: 'Europe/London', closesAt: '16:30' }
  // A US ticker has no suffix; Yahoo writes a share class with a dash (BRK-B), CNBC with a dot.
  if (/^[A-Z]+(-[A-Z])?$/.test(yahooSymbol)) return { symbol: yahooSymbol.replace('-', '.'), timeZone: 'America/New_York', closesAt: '16:00' }
  return null
}

/**
 * Completed daily closes from a CNBC bars reply, dated before the IST day of `now`. A day whose session has
 * not closed on the exchange is left out. Null when there is none.
 */
export function parseCnbcCloses(json: unknown, listing: CnbcListing, now: Date): DayCloses | null {
  const priceBars = (json as { barData?: { priceBars?: { close?: string; tradeTime?: string }[] } })?.barData?.priceBars ?? []
  const on = istDay(now.toISOString())!
  const there = new Intl.DateTimeFormat('sv-SE', {
    timeZone: listing.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(now)
  const bars = priceBars.flatMap(({ close, tradeTime }): Bar[] => {
    const day = tradeTime?.replace(/^(\d{4})(\d{2})(\d{2}).*/, '$1-$2-$3')
    const price = Number(close)
    return day && price > 0 && day < on && `${day} ${listing.closesAt}` <= there ? [[day, price]] : []
  }).sort(([a], [b]) => a.localeCompare(b))
  return bars.length > 0 ? { on, bars } : null
}

async function fetchCnbcCloses(listing: CnbcListing, now: Date): Promise<DayCloses | null> {
  const stamp = (ms: number) => `${new Date(ms).toISOString().slice(0, 10).replaceAll('-', '')}000000`
  try {
    const res = await fetch(
      `https://ts-api.cnbc.com/harmony/app/bars/${encodeURIComponent(listing.symbol)}/1D/${stamp(now.getTime() - 40 * DAY_MS)}/${stamp(now.getTime() + DAY_MS)}/unadjusted/EST5EDT.json`,
      sourceInit(),
    )
    if (!res.ok) return null
    return parseCnbcCloses(await res.json(), listing, now)
  } catch {
    return null
  }
}

/** Each target's daily closes, keyed by its app symbol. Null for one whose source could not give any. */
export async function fetchHoldingCloses(targets: QuoteTarget[]): Promise<[symbol: string, closes: DayCloses | null][]> {
  const now = new Date()
  const on = istDay(now.toISOString())!
  // One set of files serves every NSE symbol.
  const sessions = targets.some(t => t.yahooSymbol.endsWith('.NS')) ? await fetchNseSessions(on) : null

  return Promise.all(targets.map(async ({ symbol, yahooSymbol }): Promise<[string, DayCloses | null]> => {
    if (yahooSymbol.endsWith('.NS')) {
      const nseSymbol = yahooSymbol.slice(0, -3)
      const bars = (sessions ?? []).flatMap(([date, closes]): Bar[] => {
        const close = closes.get(nseSymbol)
        return close === undefined ? [] : [[date, close]]
      })
      return [symbol, bars.length > 0 ? { on, bars } : null]
    }
    const listing = cnbcListing(yahooSymbol)
    return [symbol, listing ? await fetchCnbcCloses(listing, now) : await fetchDailyCloses(yahooSymbol)]
  }))
}
