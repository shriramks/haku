import { GOLD_BAND_SYMBOL, PPF_SYMBOL, SLEEVES, rowBudget, sleeveBudget, type Sleeve } from './sleeves'
import { rowLeft, type RowActivity } from './compute'
import type { FiscalYear, StockAllocation, StockRow } from './types'

// The Allocation screen's tree (#180): the strip (whole plan) -> one section per sleeve -> rows.
// Every level is the same three numbers — Plan (budget), Left, Invested — summed over its rows, so the
// strip is always the sum of its sections and a section the sum of its rows. Left is what the open rows
// can still take: a row with nothing left adds 0, never a negative, so Left is the figures on screen added up.

/** One row of the Allocation list, whatever it is (a stock, PPF). Only what the screen reads. */
export interface AllocationLine {
  /** Unique within the list: the symbol. */
  key: string
  /** What the row is called. */
  name: string
  /** Where tapping the row goes. */
  href: string
  budget: number
  /** budget − bought + sold this FY (`rowLeft`); can be above the budget after a sale, or negative. */
  remaining: number
  /** What is deployed this FY at cost — the figure behind Invested and the bar. */
  currentCost: number
}

export interface Totals {
  /** Sum of the rows' budgets (what the strip calls Plan). */
  budget: number
  /** Sum of `currentCost`. */
  invested: number
  /** Sum of the open rows' `remaining`; never negative. */
  remaining: number
  /** invested / budget, in %, 0 with no budget. */
  pctInvested: number
  /** remaining / budget, in %, 0 with no budget. Not 100 − pctInvested (see the Investment Math). */
  pctLeft: number
}

export interface AllocationSectionData extends Totals {
  sleeve: Sleeve
  lines: AllocationLine[]
}

/** A row with nothing left to take, exactly used up or over. */
export function isDone(line: Pick<AllocationLine, 'remaining'>): boolean {
  return line.remaining <= 0
}

export function totalsOf(lines: AllocationLine[]): Totals {
  const budget = lines.reduce((s, l) => s + l.budget, 0)
  const invested = lines.reduce((s, l) => s + l.currentCost, 0)
  const remaining = lines.reduce((s, l) => s + (isDone(l) ? 0 : l.remaining), 0)
  return {
    budget,
    invested,
    remaining,
    pctInvested: budget > 0 ? (invested / budget) * 100 : 0,
    pctLeft: budget > 0 ? (remaining / budget) * 100 : 0,
  }
}

/** A stock row of the list, from the figures `computeStockRows` produced. */
export function stockLine(row: StockRow, fyLabel: string): AllocationLine {
  return {
    key: row.symbol,
    name: row.symbol,
    href: `/stocks/${row.symbol}?fy=${encodeURIComponent(fyLabel)}`,
    budget: row.budget,
    remaining: row.remaining,
    currentCost: row.currentCost,
  }
}

/**
 * The PPF row: its budget is its % of the Debt sleeve, and what is invested is the FY's deposits (there are
 * no sells, so what is left is budget less deposits). It opens Portfolio, where PPF lives.
 */
export function ppfLine(alloc: Pick<StockAllocation, 'allocation_pct'>, fy: Parameters<typeof sleeveBudget>[0], invested: number): AllocationLine {
  const budget = rowBudget(alloc.allocation_pct, sleeveBudget(fy, 'debt'))
  return {
    key: PPF_SYMBOL,
    name: 'PPF',
    href: '/portfolio',
    budget,
    remaining: rowLeft(budget, { bought: invested, sold: 0, held: invested }),
    currentCost: invested,
  }
}

/**
 * A debt / arbitrage fund row: its budget is its % of the Debt sleeve, its figures come from the FY's MF buys and
 * redemptions (`fundActivityByScheme`). It opens the fund's Portfolio page, or Portfolio itself while the fund has
 * no holding record yet (planned, nothing bought).
 */
export function fundLine(
  alloc: Pick<StockAllocation, 'symbol' | 'allocation_pct' | 'name'>,
  fy: Parameters<typeof sleeveBudget>[0],
  activity: RowActivity,
  fundId: string | null,
): AllocationLine {
  const budget = rowBudget(alloc.allocation_pct, sleeveBudget(fy, 'debt'))
  return {
    key: alloc.symbol,
    name: alloc.name ?? alloc.symbol,
    href: fundId ? `/portfolio/mf/${fundId}` : '/portfolio',
    budget,
    remaining: rowLeft(budget, activity),
    currentCost: activity.held,
  }
}

/**
 * A gold row (SGB or gold ETF): its budget is its % of the Gold sleeve, its figures come from the FY's buys and
 * sells of that instrument. SGB opens Portfolio, where it lives; the gold ETF (GOLDCASE) has bands and buy
 * levels, so it opens its Buy Bands page like a stock (#199).
 */
export function goldLine(alloc: Pick<StockAllocation, 'symbol' | 'allocation_pct'>, fy: Parameters<typeof sleeveBudget>[0], activity: RowActivity, fyLabel = ''): AllocationLine {
  const budget = rowBudget(alloc.allocation_pct, sleeveBudget(fy, 'gold'))
  return {
    key: alloc.symbol,
    name: alloc.symbol,
    href: alloc.symbol === GOLD_BAND_SYMBOL ? `/bands/${alloc.symbol}?fy=${encodeURIComponent(fyLabel)}` : '/portfolio',
    budget,
    remaining: rowLeft(budget, activity),
    currentCost: activity.held,
  }
}

/**
 * The sections of the list: one per sleeve that has rows (Equity, Debt, Gold order), each with its rows
 * by name. A sleeve with no rows has no section here — it is only a header on the Plan screen.
 */
export function allocationSections(equityLines: AllocationLine[], debtLines: AllocationLine[], goldLines: AllocationLine[] = []): AllocationSectionData[] {
  const bySleeve: Record<Sleeve, AllocationLine[]> = { equity: equityLines, debt: debtLines, gold: goldLines }
  return SLEEVES
    .filter(sleeve => bySleeve[sleeve].length > 0)
    .map(sleeve => {
      const lines = [...bySleeve[sleeve]].sort((a, b) => a.name.localeCompare(b.name))
      return { sleeve, lines, ...totalsOf(lines) }
    })
}

/** The strip's figures: the same three numbers over every row of every section. */
export function stripTotals(sections: AllocationSectionData[]): Totals {
  return totalsOf(sections.flatMap(s => s.lines))
}
