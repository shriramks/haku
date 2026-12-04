import { rowBudget, GOLD_SYMBOL } from './sleeves'
import type { MFund, MFTransaction, SGBTransaction } from './portfolio-types'
import type { StockAllocation, Transaction, FYTxn, StockRow, FiscalYear } from './types'

/** Net deployed = buys minus sell proceeds; the one definition behind FY carryover. `amount` is INR for every instrument. */
export function netDeployed(txns: Pick<FYTxn, 'trade_type' | 'amount'>[]): number {
  return txns.reduce((s, t) => s + (t.trade_type === 'buy' ? t.amount : -t.amount), 0)
}

// ── Sequential cost basis ─────────────────────────────────────────────────────

/**
 * Process transactions in date order using the sequential average-cost method.
 * Sells retire `soldQty × currentAvg` from the cost basis — a full exit resets
 * the basis to zero so a subsequent re-entry starts fresh. A day's buys come before
 * its sells (trades carry no time), so the result does not depend on the input order.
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
    a.trade_date.localeCompare(b.trade_date) || Number(a.trade_type === 'sell') - Number(b.trade_type === 'sell'))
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

/** A plan row's FY: money put in and taken out (INR), and the cost of what was bought this year and is still held. */
export interface RowActivity { bought: number; sold: number; held: number }

export const NO_ACTIVITY: RowActivity = { bought: 0, sold: 0, held: 0 }

/**
 * What is left of a row: its plan, plus what was sold this FY, less what was bought. A sale can take it above the plan.
 * Whole rupees, so a row whose share matches what is invested (#215) has exactly nothing left.
 */
export function rowLeft(budget: number, { bought, sold }: RowActivity): number {
  return Math.round(budget - bought + sold) || 0   // `|| 0`: never -0
}

/** One row's activity from its FY transactions. `quantity` is shares, fund units or grams. */
export function rowActivity(txns: Pick<FYTxn, 'trade_date' | 'trade_type' | 'quantity' | 'amount'>[]): RowActivity {
  const total = (type: 'buy' | 'sell') => txns.filter(t => t.trade_type === type).reduce((s, t) => s + t.amount, 0)
  return { bought: total('buy'), sold: total('sell'), held: seqCost(txns).cost }
}

/** `rowActivity` for every key that has FY transactions. */
export function activityBy<T extends Pick<FYTxn, 'trade_date' | 'trade_type' | 'quantity' | 'amount'>>(
  txns: T[],
  keyOf: (t: T) => string | null | undefined,
): Record<string, RowActivity> {
  const byKey = new Map<string, T[]>()
  for (const t of txns) {
    const key = keyOf(t)
    if (!key) continue
    const list = byKey.get(key)
    if (list) list.push(t)
    else byKey.set(key, [t])
  }
  return Object.fromEntries([...byKey].map(([key, list]) => [key, rowActivity(list)]))
}

/**
 * Each debt-fund plan row's FY activity, by AMFI scheme code: buys and redemptions dated in [start, end]
 * (inclusive). Only funds with FY activity appear.
 */
export function fundActivityByScheme(
  funds: Pick<MFund, 'id' | 'scheme_code'>[],
  txns: Pick<MFTransaction, 'fund_id' | 'trade_date' | 'trade_type' | 'units' | 'amount'>[],
  start: string,
  end: string,
): Record<string, RowActivity> {
  const codeOf = new Map(funds.map(f => [f.id, f.scheme_code]))
  return activityBy(
    txns.filter(t => t.trade_date >= start && t.trade_date <= end).map(t => ({ ...t, quantity: t.units })),
    t => codeOf.get(t.fund_id),
  )
}

/**
 * Each SGB plan row's FY activity, keyed by its row symbol (`GOLD_SYMBOL`): buys and sells dated in [start, end]
 * (inclusive). Only SGB lives in `sgb_transactions`: the gold ETF is read from `transactions` (#197) and physical
 * gold is not planned, so both are left out.
 */
export function goldActivityByInstrument(
  txns: Pick<SGBTransaction, 'trade_date' | 'trade_type' | 'grams' | 'amount' | 'gold_type'>[],
  start: string,
  end: string,
): Record<string, RowActivity> {
  return activityBy(
    txns.filter(t => t.gold_type === 'sgb' && t.trade_date >= start && t.trade_date <= end).map(t => ({ ...t, quantity: t.grams })),
    () => GOLD_SYMBOL.sgb,
  )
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
  sleeveBudget: number | ((alloc: StockAllocation) => number),
): StockRow[] {
  return allocations.map(alloc => {
    // This FY's money in and out, and its position at cost — the same scope as the budget.
    const activity = rowActivity(transactions.filter(t => t.symbol === alloc.symbol))
    const { bought, sold, held: currentCost } = activity
    const budget = rowBudget(alloc.allocation_pct, typeof sleeveBudget === 'function' ? sleeveBudget(alloc) : sleeveBudget)
    return { symbol: alloc.symbol, budget, bought, sold, remaining: rowLeft(budget, activity), currentCost }
  })
}

/** Two transaction lists as one, newest first — the order `getTransactions` returns (trade date, then entry time). */
export function mergeByRecency<T extends { trade_date: string; created_at?: string }>(a: T[], b: T[]): T[] {
  if (b.length === 0) return a
  return [...a, ...b].sort((x, y) =>
    y.trade_date.localeCompare(x.trade_date) || (y.created_at ?? '').localeCompare(x.created_at ?? ''))
}
