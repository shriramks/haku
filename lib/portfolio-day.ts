// Prices the Portfolio as of one trading day (progress log #260): picks the day from what has been saved
// (lib/price-day.ts) and hands buildPortfolio that day's prices and the previous session's. Pure.
import { computeMFLots } from './mf-compute'
import { closesThrough, priceOn, resolvePriceDay, type DayCloses } from './price-day'
import type { PortfolioInput, MFNavRow } from './portfolio-compute'
import type { StockPriceInfo } from './resolve-cmp'
import { seqCost } from './compute'
import { HELD_QTY_EPSILON } from './stock-prices'

/** Key of gold's saved price in `through` / `stuck`; symbols and scheme codes cannot collide with it. */
export const GOLD_DAY_KEY = '_GOLD'

export interface SavedPrices {
  stockPrices: Record<string, StockPriceInfo>
  mfNavs: Record<string, MFNavRow>
  gold: StockPriceInfo | null
  usdInr: StockPriceInfo | null
  /** The Nifty's closes: the trading days. Null before the first Prices tap. */
  market: DayCloses | null
}

export type DayInput = Omit<PortfolioInput, 'stockPrices' | 'mfNavs' | 'goldPrice' | 'prevGoldPrice' | 'usdInr' | 'day'>

export function atPriceDay(input: DayInput, saved: SavedPrices, today: string): PortfolioInput {
  // The last day each holding has a price for; one with none is left out and holds nothing back.
  const through: Record<string, string> = {}
  const know = (key: string, day: string | null | undefined) => { if (day) through[key] = day }

  const bySymbol: Record<string, typeof input.stockTxns> = {}
  for (const t of input.stockTxns) (bySymbol[t.symbol] ??= []).push(t)
  for (const [symbol, txns] of Object.entries(bySymbol)) {
    const closes = saved.stockPrices[symbol]?.closes
    if (!closes || seqCost(txns).qty <= HELD_QTY_EPSILON) continue
    know(symbol, closesThrough(closes, (input.instruments[symbol]?.currency ?? 'INR') !== 'INR'))
  }
  for (const fund of input.mfFunds) {
    if (computeMFLots(input.mfTransactions.filter(t => t.fund_id === fund.id)).units < 0.001) continue
    know(fund.scheme_code, saved.mfNavs[fund.scheme_code]?.recent?.at(-1)?.[0])
  }
  const grams = input.sgbTransactions.reduce((s, t) => s + (t.trade_type === 'sell' ? -t.grams : t.grams), 0)
  if (grams > 0.001 && saved.gold?.closes) know(GOLD_DAY_KEY, closesThrough(saved.gold.closes, true))

  // A day any NSE holding traded is a trading day, even if the Nifty's series has a hole there.
  const traded = new Map((saved.market?.bars ?? []).map(b => [b[0], b[1]]))
  for (const symbol of Object.keys(bySymbol)) {
    if ((input.instruments[symbol]?.currency ?? 'INR') !== 'INR') continue
    for (const [date] of saved.stockPrices[symbol]?.closes?.bars ?? []) if (!traded.has(date)) traded.set(date, 0)
  }
  const market = saved.market && { on: saved.market.on, bars: [...traded].sort(([a], [b]) => a.localeCompare(b)) }

  const day = resolvePriceDay(today, market, through)

  // A saved price re-read as of the day. Without a day (nothing tapped yet) the live price stands and no 1D.
  const asOf = (info: StockPriceInfo, key: string | null): StockPriceInfo => {
    const bars = info.closes?.bars
    return {
      ...info,
      cmp: (day && priceOn(bars, day.date)) || info.cmp,
      prevClose: day && !(key && day.stuck[key]) ? priceOn(bars, day.prev) : null,
    }
  }

  const stockPrices: Record<string, StockPriceInfo> = {}
  for (const [symbol, info] of Object.entries(saved.stockPrices)) stockPrices[symbol] = asOf(info, symbol)

  const mfNavs: Record<string, MFNavRow> = {}
  for (const [code, row] of Object.entries(saved.mfNavs)) {
    const nav = day ? priceOn(row.recent, day.date) : null
    mfNavs[code] = {
      nav: nav ?? row.nav,
      prevNav: day && !day.stuck[code] ? priceOn(row.recent, day.prev) : null,
      navDate: (day ? row.recent?.findLast(([d]) => d <= day.date)?.[0] : null) ?? row.navDate,
    }
  }

  const gold = saved.gold ? asOf(saved.gold, GOLD_DAY_KEY) : null
  const usdInr = saved.usdInr ? asOf(saved.usdInr, null) : null

  return {
    ...input,
    day,
    stockPrices,
    mfNavs,
    goldPrice: gold?.cmp ?? null,
    prevGoldPrice: gold?.prevClose ?? null,
    usdInr: usdInr ? { rate: usdInr.cmp, prevRate: usdInr.prevClose } : null,
  }
}
