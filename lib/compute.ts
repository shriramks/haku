import { resolveCmp, type StockPriceInfo } from './resolve-cmp'
import { rowBudget } from './sleeves'
import type { StockAllocation, Transaction, FYTxn, BuyBand, StockRow, FiscalYear } from './types'

/** Net deployed = buys minus sell proceeds; the one definition behind FY carryover. `amount` is INR for every instrument. */
export function netDeployed(txns: Pick<FYTxn, 'trade_type' | 'amount'>[]): number {
  return txns.reduce((s, t) => s + (t.trade_type === 'buy' ? t.amount : -t.amount), 0)
}

// ── Sequential cost basis ─────────────────────────────────────────────────────

/**
 * Process transactions in date order using the sequential average-cost method.
 * Sells retire `soldQty × currentAvg` from the cost basis — a full exit resets
 * the basis to zero so a subsequent re-entry starts fresh.
 *
 * Returns the current qty held, total cost of those shares, and avg cost per share.
 */
export function seqCost(txns: Pick<Transaction, 'trade_date' | 'trade_type' | 'quantity' | 'amount'>[]): {
  qty: number; cost: number; avgCost: number
  /** Weighted average of BUY transactions only — unaffected by sells.
   *  Use this for display ("Avg Cost") so a past sell doesn't distort
   *  the per-share price you paid. */
  buyAvgCost: number
} {
  const sorted = [...txns].sort((a, b) =>
    a.trade_date < b.trade_date ? -1 : a.trade_date > b.trade_date ? 1 : 0)
  let qty = 0, cost = 0
  let buyQty = 0, buyCost = 0
  for (const t of sorted) {
    if (t.trade_type === 'buy') {
      qty     += t.quantity
      cost    += t.amount
      buyQty  += t.quantity
      buyCost += t.amount
    } else {
      const avg = qty > 0 ? cost / qty : 0
      cost = Math.max(0, cost - t.quantity * avg)
      qty  = Math.max(0, qty  - t.quantity)
    }
  }
  return {
    qty,
    cost,
    avgCost:    qty    > 0 ? cost    / qty    : 0,
    buyAvgCost: buyQty > 0 ? buyCost / buyQty : 0,
  }
}

// ── Stock rows ────────────────────────────────────────────────────────────────

export interface AllTimeHolding { qty: number; avgCost: number }

/**
 * Per-symbol all-time {qty, avgCost} via seqCost — computed server-side so the
 * full transaction history never ships to the client just for these aggregates.
 */
export function computeAllTimeHoldings(transactions: Transaction[]): Record<string, AllTimeHolding> {
  const bySymbol = new Map<string, Transaction[]>()
  for (const t of transactions) {
    const list = bySymbol.get(t.symbol)
    if (list) list.push(t)
    else bySymbol.set(t.symbol, [t])
  }
  const holdings: Record<string, AllTimeHolding> = {}
  for (const [symbol, txns] of bySymbol) {
    const { qty, avgCost } = seqCost(txns)
    holdings[symbol] = { qty, avgCost }
  }
  return holdings
}

/** FY planning `spent` for one symbol's FY transactions: net buys, floored at 0 (docs/app-spec.md "Investment Math"). */
export function spentOf(txns: Pick<FYTxn, 'trade_type' | 'amount'>[]): number {
  return Math.max(0, netDeployed(txns))
}

/** `spentOf` for every symbol that has FY transactions. */
export function spentBySymbol(txns: Pick<FYTxn, 'symbol' | 'trade_type' | 'amount'>[]): Record<string, number> {
  const bySymbol = new Map<string, Pick<FYTxn, 'symbol' | 'trade_type' | 'amount'>[]>()
  for (const t of txns) {
    const list = bySymbol.get(t.symbol)
    if (list) list.push(t)
    else bySymbol.set(t.symbol, [t])
  }
  const out: Record<string, number> = {}
  for (const [symbol, list] of bySymbol) out[symbol] = spentOf(list)
  return out
}

/**
 * One row per stock allocation. `sleeveBudget` is the amount the rows' % apply to: the FY's Equity
 * sleeve (`sleeveBudget(fy, 'equity')` in lib/sleeves.ts) — the whole pool when no sleeves are set.
 * A function picks it per row, for a list that also carries the gold ETF row (Gold sleeve, #199).
 * Pass stock rows (and the gold ETF row) only; a PPF or fund row is not a stock.
 */
export function computeStockRows(
  allocations: StockAllocation[],
  transactions: FYTxn[],
  bands: BuyBand[],
  sleeveBudget: number | ((alloc: StockAllocation) => number),
  allTimeHoldings?: Record<string, AllTimeHolding>,
  prices: Record<string, StockPriceInfo> = {},
  /** INR per unit of a foreign instrument's quote currency (`inrPerUnit`); a symbol not listed is INR. */
  inrRates: Record<string, number | null> = {},
): StockRow[] {
  return allocations.map(alloc => {
    const txns  = transactions.filter(t => t.symbol === alloc.symbol)
    const buys  = txns.filter(t => t.trade_type === 'buy')
    const sells = txns.filter(t => t.trade_type === 'sell')

    const totalBought    = buys.reduce((s, t)  => s + t.quantity, 0)
    const totalBuyValue  = buys.reduce((s, t)  => s + t.amount,   0)
    const totalSold      = sells.reduce((s, t) => s + t.quantity,  0)

    const qty     = Math.max(0, totalBought - totalSold)
    const avgCost = totalBought > 0 ? totalBuyValue / totalBought : 0
    const spent   = spentOf(txns)

    const budget    = rowBudget(alloc.allocation_pct, typeof sleeveBudget === 'function' ? sleeveBudget(alloc) : sleeveBudget)
    const remaining = budget - spent

    // FY position at cost — sequential average-cost on FY-filtered txns.
    // Same scope as budget/remaining: only this FY's transactions.
    const { cost: currentCost } = seqCost(txns)

    // All-time holdings — qty, avgCost, unrealisedPnL only.
    // Uses the all-time map so prior-FY holdings aren't lost when
    // a stock has no transactions in the current FY.
    const { qty: allTimeQty, avgCost: allTimeAvg } = allTimeHoldings
      ? (allTimeHoldings[alloc.symbol] ?? { qty: 0, avgCost: 0 })
      : seqCost(txns)

    const band = bands.find(b => b.symbol === alloc.symbol) ?? null
    const cmp  = resolveCmp(alloc.symbol, prices, band?.cmp)

    // `cmp` is in the instrument's own currency, `allTimeAvg` is INR (amount = qty x price x fx_rate),
    // so convert the price before comparing; no rate means no figure rather than a mixed-currency one.
    const rate   = Object.hasOwn(inrRates, alloc.symbol) ? inrRates[alloc.symbol] : 1
    const cmpInr = cmp !== null && rate !== null ? cmp * rate : null
    const unrealisedPnL    = cmpInr !== null ? (cmpInr - allTimeAvg) * allTimeQty : null
    const unrealisedPnLPct = (cmpInr !== null && allTimeAvg > 0)
      ? (cmpInr - allTimeAvg) / allTimeAvg * 100 : null

    return {
      symbol:          alloc.symbol,
      allocationPct:   alloc.allocation_pct,
      budget,
      spent,
      remaining,
      pctRemaining:    budget > 0 ? (remaining / budget) * 100 : 100,
      qty:             allTimeQty,
      avgCost:         allTimeAvg,
      currentCost,
      cmp,
      unrealisedPnL,
      unrealisedPnLPct,
    }
  })
}

/** Two transaction lists as one, newest first — the order `getTransactions` returns (trade date, then entry time). */
export function mergeByRecency<T extends { trade_date: string; created_at?: string }>(a: T[], b: T[]): T[] {
  if (b.length === 0) return a
  return [...a, ...b].sort((x, y) =>
    y.trade_date.localeCompare(x.trade_date) || (y.created_at ?? '').localeCompare(x.created_at ?? ''))
}
