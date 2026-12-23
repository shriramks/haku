// The Portfolio's server read, shared with the stock, fund and gold pages so every screen is priced as of
// the same day (progress log #260). Request-scoped getters only; the maths is lib/portfolio-day.ts.
import { getUserId, getTransactions, getGoldEtfTransactions, getBuyBands, getFiscalYears, getPlanAllocations, getMFFunds, getMFTransactions, getMFNavs, getStockPrices, getSGBTransactions, getPPFTransactions, getEPFTransactions } from './data'
import { stockAllocations, isGoldEtfSymbol } from './sleeves'
import { getStocks } from './stock-master'
import { getCurrentFY } from './fy-utils'
import { computeMFLots } from './mf-compute'
import { pricedSymbols, GOLD_PRICE_KEY, MARKET_KEY } from './stock-prices'
import { USDINR_PRICE_KEY } from './fx'
import { istDay } from './price-freshness'
import { atPriceDay, type DayInput } from './portfolio-day'
import type { StockTxn } from './portfolio-compute'
import type { StockAllocation } from './types'

/** Null when signed out. */
export async function loadPortfolio() {
  // getUserId is request-cached, so the getters below reuse this one auth read.
  if (!(await getUserId())) return null

  // Two fetch stages, not a chain. Stage 1: the cached getters (unstable_cache-wrapped in
  // lib/data.ts; see app/portfolio/actions.ts and TransactionsClient.tsx for the matching
  // revalidation on every write). Stage 2: the uncached reads, in parallel.
  const [
    fiscalYears, allStockTransactions, goldEtfTransactions, bands, mfFunds, mfTransactions,
    sgbTransactions, ppfTransactions, epfTransactions,
  ] = await Promise.all([
    getFiscalYears(), getTransactions(), getGoldEtfTransactions(), getBuyBands(), getMFFunds(), getMFTransactions(),
    getSGBTransactions(), getPPFTransactions(), getEPFTransactions(),
  ])

  const currentFY = getCurrentFY(fiscalYears)
  const today = istDay(new Date().toISOString())!

  // Only funds held now or traded lately need a NAV: the latter for the day they were sold on.
  const lately = new Date(Date.parse(today) - 30 * 86_400_000).toISOString().slice(0, 10)
  const activeFunds = mfFunds.filter(f => {
    const txns = mfTransactions.filter(t => t.fund_id === f.id)
    return computeMFLots(txns).units >= 0.001 || txns.some(t => t.trade_date >= lately)
  })

  // The listed gold ETF is held and priced like a stock, but counts as Gold (#197).
  const allTransactions = [...allStockTransactions, ...goldEtfTransactions]
  const priced = pricedSymbols(allTransactions, today)

  const [currentFYAllocations, mfNavs, prices, stocks] = await Promise.all([
    currentFY ? getPlanAllocations(currentFY.id) : Promise.resolve<StockAllocation[]>([]),
    getMFNavs(activeFunds.map(f => f.scheme_code)),
    getStockPrices([...priced, GOLD_PRICE_KEY, USDINR_PRICE_KEY, MARKET_KEY]),
    getStocks(priced),
  ])

  // Only five transaction fields are read (StockTxn), for priced symbols within the current FY's
  // allocation list (every priced symbol when the FY has none). bandCmps is resolveCmp's fallback.
  const pricedSet = new Set(priced)
  const inFY = new Set(stockAllocations(currentFYAllocations).map(a => a.symbol))
  const inScope = (symbol: string) => pricedSet.has(symbol) && (inFY.size === 0 || inFY.has(symbol) || isGoldEtfSymbol(symbol))
  const stockTxns: StockTxn[] = allTransactions
    .filter(t => inScope(t.symbol))
    .map(({ symbol, trade_date, trade_type, quantity, amount }) => ({ symbol, trade_date, trade_type, quantity, amount }))
  const bandCmps: Record<string, number> = {}
  for (const b of bands) if (b.cmp !== null && inScope(b.symbol)) bandCmps[b.symbol] = b.cmp

  const base: DayInput = {
    stockTxns, bandCmps, mfFunds, mfTransactions, sgbTransactions, ppfTransactions, epfTransactions,
    // A held symbol with no master row is an INR / India stock, the same default the price pull skips.
    instruments: Object.fromEntries(Object.values(stocks).map(s => [s.symbol, { currency: s.currency, region: s.region }])),
  }
  const input = atPriceDay(base, {
    stockPrices: prices, mfNavs,
    gold: prices[GOLD_PRICE_KEY] ?? null,
    usdInr: prices[USDINR_PRICE_KEY] ?? null,
    market: prices[MARKET_KEY]?.closes ?? null,
  }, today)

  // Something with a market price is held: what the Prices button's dot is about.
  const hasPriced = priced.length > 0 || sgbTransactions.length > 0 || activeFunds.length > 0

  return { input, hasPriced, ppfTransactions, epfTransactions }
}
