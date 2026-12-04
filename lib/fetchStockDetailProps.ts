import {
  getFiscalYears, getAllocations, getTransactions, getBuyBands, getBuyTranches,
  getCurrentFY, getTransactionsBySymbol, getInvestabilityForSymbol,
  getLatestSnapshots, getStockPrices, getInrPerUnit, getGoldEtfTransactions,
} from './data'
import { sleeveBudget, allocSleeve, GOLD_BAND_SYMBOL } from './sleeves'
import { getStocks } from './stock-master'
import { computeStockRows, seqCost } from './compute'
import type { StockPriceInfo } from './resolve-cmp'
import type { FiscalYear, StockAllocation, BuyBand, BuyTranche, StockRow, Investability, BuyBandSnapshot } from './types'

export interface StockDetailProps {
  fy: FiscalYear | null
  fyRow: StockRow | null
  band: BuyBand | null
  allocation: StockAllocation | null
  tranches: BuyTranche[]  // filtered to symbol, sorted price desc
  allTimeQty: number
  allTimeCost: number
  investability: Investability | null
  initialSnapshot: BuyBandSnapshot | null
  initialPriorSnapshot: BuyBandSnapshot | null
  /** Quote currency of the symbol's prices, and INR per unit of it (1 for INR). */
  currency: string
  /** For sizing buy levels; 1 when a foreign symbol has no saved rate. */
  inrPerUnit: number
  /** For showing a rupee value: null when a foreign symbol has no saved rate. */
  inrRate: number | null
  /** The symbol's saved price, if any — the client shows it through `resolveCmp`. */
  savedPrices: Record<string, StockPriceInfo>
}

/**
 * Shared data pipeline for the per-symbol detail pages (/bands/[symbol] and
 * /stocks/[symbol]). Both pages fetch the same FY data and compute the same
 * derived values; only backHref/backLabel differ and are set by each page.
 *
 * Pass fallbackToLast=true for the bands route, which should always show a
 * symbol even when no FY param is present (falls back to the last FY).
 */
export async function fetchStockDetailProps(
  symbol: string,
  fyParam: string | undefined,
  fallbackToLast = false,
): Promise<StockDetailProps> {
  const fiscalYears = await getFiscalYears()
  const fy = fallbackToLast
    ? (getCurrentFY(fiscalYears, fyParam) ?? fiscalYears[fiscalYears.length - 1])
    : getCurrentFY(fiscalYears, fyParam)

  const [
    allocations, transactions, goldEtfTxns, bands, tranches,
    symbolTxns, investability, snapshots, prices, inrRates, stocks,
  ] = await Promise.all([
    fy ? getAllocations(fy.id) : [],
    fy ? getTransactions(fy.id) : [],
    // The gold ETF's buys are kept apart from the stock transactions (#197); this FY's count toward its row.
    fy && symbol === GOLD_BAND_SYMBOL ? getGoldEtfTransactions(fy.id) : [],
    getBuyBands(),
    fy ? getBuyTranches(fy.id) : [],
    getTransactionsBySymbol(symbol),
    getInvestabilityForSymbol(symbol),
    getLatestSnapshots(symbol),
    getStockPrices([symbol]),
    getInrPerUnit([symbol]),
    getStocks([symbol]),
  ])

  const rows = computeStockRows(allocations, [...transactions, ...goldEtfTxns], a => sleeveBudget(fy, allocSleeve(a.kind)))
  const fyRow = rows.find(r => r.symbol === symbol) ?? null
  const allTimePosition = seqCost(symbolTxns as Parameters<typeof seqCost>[0])

  const band       = bands.find(b => b.symbol === symbol) ?? null
  const allocation = (allocations as StockAllocation[]).find(a => a.symbol === symbol) ?? null
  const stockTranches = (tranches as BuyTranche[])
    .filter(t => t.symbol === symbol)
    .sort((a, b) => b.price - a.price)

  const snapshotArr = snapshots as BuyBandSnapshot[]
  const currency = stocks[symbol]?.currency ?? 'INR'
  return {
    fy,
    fyRow,
    band,
    allocation,
    tranches: stockTranches,
    allTimeQty: allTimePosition.qty,
    allTimeCost: allTimePosition.cost,
    investability: (investability as Investability | null) ?? null,
    initialSnapshot: snapshotArr[0] ?? null,
    initialPriorSnapshot: snapshotArr[1] ?? null,
    currency,
    // A foreign symbol with no saved rate falls back to 1; tranche generation already refuses to size without one.
    inrPerUnit: (inrRates as Record<string, number | null>)[symbol] ?? 1,
    inrRate: Object.hasOwn(inrRates, symbol) ? (inrRates as Record<string, number | null>)[symbol] : 1,
    savedPrices: prices as Record<string, StockPriceInfo>,
  }
}
