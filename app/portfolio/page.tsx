import { redirect } from 'next/navigation'
import { getUserId, getTransactions, getGoldEtfTransactions, getBuyBands, getFiscalYears, getPlanAllocations, getMFFunds, getMFTransactions, getMFNavs, getStockPrices, getGoldPrice, getSGBTransactions, getPPFTransactions, getPPFOverride, getEPFTransactions, getUsdInrRate } from '@/lib/data'
import { stockAllocations, isGoldEtfSymbol } from '@/lib/sleeves'
import { getStocks } from '@/lib/stock-master'
import { getCurrentFY } from '@/lib/fy-utils'
import { filterActiveMfFunds } from '@/lib/mf-compute'
import { heldSymbols } from '@/lib/stock-prices'
import { newestTimestamp, pricesAreStale } from '@/lib/price-freshness'
import { buildPortfolio, type StockTxn } from '@/lib/portfolio-compute'
import type { StockAllocation } from '@/lib/types'
import PortfolioClient from './PortfolioClient'

export default async function PortfolioPage() {
  // getUserId is request-cached, so the getters below reuse this one auth read.
  const userId = await getUserId()
  if (!userId) redirect('/login')

  // Two fetch stages, not a chain. Stage 1: the cached getters (unstable_cache-wrapped in
  // lib/data.ts; see app/portfolio/actions.ts and TransactionsClient.tsx for the matching
  // revalidation on every write). Stage 2: the five uncached reads — none depends on another
  // (three need something from stage 1; the gold price and USD->INR rate need nothing) — so they run in parallel.
  const [
    fiscalYears,
    allStockTransactions,
    goldEtfTransactions,
    bands,
    mfFunds,
    mfTransactions,
    sgbTransactions,
    ppfTransactions,
    ppfOverride,
    epfTransactions,
  ] = await Promise.all([
    getFiscalYears(),
    getTransactions(),
    getGoldEtfTransactions(),
    getBuyBands(),
    getMFFunds(),
    getMFTransactions(),
    getSGBTransactions(),
    getPPFTransactions(),
    getPPFOverride(),
    getEPFTransactions(),
  ])

  const currentFY = getCurrentFY(fiscalYears)

  // Only funds with a live unit balance need a NAV lookup — see filterActiveMfFunds.
  const activeMfFunds = filterActiveMfFunds(mfFunds, mfTransactions)

  // The listed gold ETF is held and priced like a stock, but counts as Gold (#197).
  const allTransactions = [...allStockTransactions, ...goldEtfTransactions]
  const held = heldSymbols(allTransactions)

  const [currentFYAllocations, mfNavInfo, stockPrices, goldPrice, usdInr, stocks] = await Promise.all([
    currentFY ? getPlanAllocations(currentFY.id) : Promise.resolve<StockAllocation[]>([]),
    getMFNavs(activeMfFunds.map(f => f.scheme_code)),
    getStockPrices(held),
    getGoldPrice(),
    getUsdInrRate(),
    getStocks(held),
  ])

  // Only open positions are computed, and only five transaction fields are read (StockTxn) —
  // so pass just those, for held symbols within the current FY's allocation list (every held
  // symbol when the FY has none). bandCmps is the band-snapshot fallback for resolveCmp.
  const heldSet = new Set(held)
  const inFY = new Set(stockAllocations(currentFYAllocations).map(a => a.symbol))
  const inScope = (symbol: string) => heldSet.has(symbol) && (inFY.size === 0 || inFY.has(symbol) || isGoldEtfSymbol(symbol))
  const stockTxns: StockTxn[] = allTransactions
    .filter(t => inScope(t.symbol))
    .map(({ symbol, trade_date, trade_type, quantity, amount }) => ({ symbol, trade_date, trade_type, quantity, amount }))
  const bandCmps: Record<string, number> = {}
  for (const b of bands) if (b.cmp !== null && inScope(b.symbol)) bandCmps[b.symbol] = b.cmp

  // Holdings, totals and XIRR are computed here, not on the phone — the client gets finished rows.
  const data = buildPortfolio({
    stockTxns, bandCmps, stockPrices, mfFunds, mfTransactions, mfNavs: mfNavInfo,
    sgbTransactions, goldPrice: goldPrice?.cmp ?? null, prevGoldPrice: goldPrice?.prevClose ?? null, goldFetchedAt: goldPrice?.fetchedAt ?? null,
    ppfTransactions, ppfOverride, epfTransactions,
    // A held symbol with no master row is an INR / India stock, the same default the price pull skips.
    instruments: Object.fromEntries(Object.values(stocks).map(s => [s.symbol, { currency: s.currency, region: s.region }])),
    usdInr: usdInr ? { rate: usdInr.cmp, prevRate: usdInr.prevClose } : null,
  })

  // Drives the amber dot on the Prices button: the newest saved stock/gold/US price predates the last
  // market close. Only meaningful with something to price — an MF-only user has no stock/gold price
  // to go stale (their NAVs show per-row dates instead). Computed here, not in the client, so the
  // clock read never differs between server render and hydration.
  const hasPricedHoldings = held.length > 0 || sgbTransactions.length > 0
  const pricesStale = hasPricedHoldings && pricesAreStale(
    newestTimestamp([...Object.values(stockPrices).map(p => p.fetchedAt), goldPrice?.fetchedAt, usdInr?.fetchedAt]),
    new Date(),
  )

  return (
    <>
      <PortfolioClient
        data={data}
        pricesStale={pricesStale}
        ppfTransactions={ppfTransactions}
        epfTransactions={epfTransactions}
      />
    </>
  )
}
