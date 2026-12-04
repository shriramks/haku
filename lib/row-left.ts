import { getFiscalYears, getAllocations, getTransactions, getGoldEtfTransactions } from './data'
import { computeStockRows } from './compute'
import { sleeveBudget, allocSleeve, GOLD_BAND_SYMBOL } from './sleeves'

/** A stock (or gold ETF) row's Left in a FY, as the stock page shows it. 0 with no such row. */
export async function rowLeftFor(fyId: string, symbol: string): Promise<number> {
  const [years, allocations, stockTxns, goldTxns] = await Promise.all([
    getFiscalYears(), getAllocations(fyId), getTransactions(fyId),
    symbol === GOLD_BAND_SYMBOL ? getGoldEtfTransactions(fyId) : [],
  ])
  const fy = years.find(f => f.id === fyId) ?? null
  const rows = computeStockRows(allocations, [...stockTxns, ...goldTxns], [], a => sleeveBudget(fy, allocSleeve(a.kind)))
  return rows.find(r => r.symbol === symbol)?.remaining ?? 0
}
