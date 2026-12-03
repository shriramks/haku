import type { AllocationKind, FiscalYear } from './types'
import type { PPFTransaction } from './portfolio-types'

// Plan sleeves (#180): an FY's pool is split into Equity / Debt / Gold by %, and each plan row
// takes a % of its own sleeve. Every budget figure in the app comes from the functions here, so the
// formula lives in one place (Allocation, Bands, Stock Detail, tranches, Plan).

/** Plan % move in 0.1 steps; rounding keeps float sums exact. */
export const round1 = (n: number) => Math.round(n * 10) / 10

/** A share is stored to 6 decimals (`NUMERIC(9,6)`), fine enough to match an amount to the rupee (#215). */
export const round6 = (n: number) => Math.round(n * 1e6) / 1e6

/**
 * Match Invested (#215): the share of `sleeveAmount` that plans exactly `invested`. Null when there is nothing to
 * match (nothing invested, or no money in the sleeve) or the share cannot be saved (under 0.01, over `MAX_PCT`).
 */
export function matchPct(invested: number, sleeveAmount: number): number | null {
  if (invested <= 0 || sleeveAmount <= 0) return null
  const pct = round6((invested / sleeveAmount) * 100)
  return pct >= 0.01 && pct <= MAX_PCT ? pct : null
}

/**
 * The share a row needs to take a sleeve's whole gap, up or down, so the rows add up to exactly 100 (#220). Null when
 * it cannot: the share would fall under 0.01 or pass `MAX_PCT`.
 */
export function absorbPct(own: number, totalPct: number): number | null {
  const pct = round6(own + 100 - totalPct)
  return pct >= 0.01 && pct <= MAX_PCT ? pct : null
}

/** The most a row share or a split can be saved as. */
export const MAX_PCT = 999.99

/**
 * Slider / stepper granularity for a % control: 0.1 on a short range, 1 on a wide one — a 0-100 slider in 0.1
 * steps is 1,000 positions across ~350px and jumps under the finger. A value can still be typed to the 0.1.
 */
export function pctStep(max: number): number {
  return max > 25 ? 1 : 0.1
}

export type Sleeve = 'equity' | 'debt' | 'gold'
export const SLEEVES: readonly Sleeve[] = ['equity', 'debt', 'gold']
/** The PPF plan row's symbol — it is the one PPF row of an FY, keyed like a stock symbol. */
export const PPF_SYMBOL = 'PPF'

/** The gold instruments a plan row can be: Sovereign Gold Bonds and the listed gold ETF (GOLDCASE). Physical gold is not planned. */
export const GOLD_INSTRUMENTS = ['sgb', 'etf'] as const
export type GoldInstrument = typeof GOLD_INSTRUMENTS[number]
/** A gold row's `symbol` — also the key of its figure in `spent`. The ETF row's symbol is the traded symbol itself. */
export const GOLD_SYMBOL: Record<GoldInstrument, string> = { sgb: 'SGB', etf: 'GOLDCASE' }
export const GOLD_LABEL: Record<GoldInstrument, string> = { sgb: 'Sovereign Gold Bond', etf: 'Gold ETF' }
/**
 * Listed gold ETFs bought through `transactions` like a stock (#197): GOLDCASE is the one planned and bought,
 * GOLDBEES supplies its trend. They count as Gold, so Stocks, Dividends, the Equity pie and a FY's stock
 * spend all skip them — `getTransactions` filters on this list, `getGoldEtfTransactions` reads only these.
 */
export const GOLD_ETF_SYMBOLS: readonly string[] = ['GOLDCASE', 'GOLDBEES']
export const isGoldEtfSymbol = (symbol: string) => GOLD_ETF_SYMBOLS.includes(symbol)
/** The gold ETF that has bands and buy levels (playbook Part E): the fund bought. GOLDBEES only supplies its trend. */
export const GOLD_BAND_SYMBOL = 'GOLDCASE'
/** PostgREST list for `.not('symbol', 'in', …)` / `.in`. */
export const GOLD_ETF_IN_LIST = `(${GOLD_ETF_SYMBOLS.join(',')})`

export const SLEEVE_LABEL: Record<Sleeve, string> = { equity: 'Equity', debt: 'Debt', gold: 'Gold' }

type PoolFields = Pick<FiscalYear, 'total_budget_inr' | 'carryover_inr'>
type SleeveFields = Pick<FiscalYear, 'equity_pct' | 'debt_pct' | 'gold_pct'>

/** The FY pool: its budget plus carryover. */
export function fyPool(fy: PoolFields | null | undefined): number {
  return (fy?.total_budget_inr ?? 0) + (fy?.carryover_inr ?? 0)
}

const SLEEVE_FIELD: Record<Sleeve, keyof SleeveFields> = { equity: 'equity_pct', debt: 'debt_pct', gold: 'gold_pct' }

/**
 * A sleeve's % of the pool. A missing value (an FY row cached before the columns existed, or no FY at
 * all) is the default: Equity 100, everything else 0 — so such an FY behaves exactly as before sleeves.
 */
export function sleevePct(fy: Partial<SleeveFields> | null | undefined, sleeve: Sleeve): number {
  const v = Number(fy?.[SLEEVE_FIELD[sleeve]])
  if (Number.isFinite(v)) return v
  return sleeve === 'equity' ? 100 : 0
}

/** A sleeve's amount: its % of the pool. */
export function sleeveBudget(fy: (PoolFields & Partial<SleeveFields>) | null | undefined, sleeve: Sleeve): number {
  return (sleevePct(fy, sleeve) / 100) * fyPool(fy)
}

/** A row's budget: its % of the sleeve amount it sits in. */
export function rowBudget(allocationPct: number, sleeveAmount: number): number {
  return (allocationPct / 100) * sleeveAmount
}

/** Which sleeve a plan row belongs to. */
export function allocSleeve(kind: AllocationKind): Sleeve {
  return kind === 'stock' ? 'equity' : kind === 'gold' ? 'gold' : 'debt'
}

/** Only the stock rows — Bands, price refresh, tranches and Stock Detail are stock features. */
export function stockAllocations<T extends { kind: AllocationKind }>(allocs: T[]): T[] {
  return allocs.filter(a => a.kind === 'stock')
}

/** PPF money put in during [start, end] (inclusive ISO dates). Interest and withdrawals are not invested money. */
export function ppfDeposited(
  txns: Pick<PPFTransaction, 'trade_date' | 'trade_type' | 'amount'>[],
  start: string,
  end: string,
): number {
  return txns
    .filter(t => t.trade_type === 'deposit' && t.trade_date >= start && t.trade_date <= end)
    .reduce((s, t) => s + t.amount, 0)
}

/**
 * Every FY with its carryover: what the FY before it left unspent — its pool (budget plus its own carryover) less
 * its net deployment (`deployedBy`, by FY id), judged on the whole pool. Investing over the pool carries nothing; it
 * is never taken off a later FY. Nothing carries until that FY has ended, and the first FY has none.
 */
export function withCarryover<T extends Pick<FiscalYear, 'id' | 'start_date' | 'end_date' | 'total_budget_inr'>>(
  years: T[],
  deployedBy: Record<string, number>,
  today: string,
): (T & { carryover_inr: number })[] {
  const out: (T & { carryover_inr: number })[] = []
  for (const fy of [...years].sort((a, b) => a.start_date.localeCompare(b.start_date))) {
    const prev = out[out.length - 1]
    const carryover_inr = prev && prev.end_date < today ? Math.max(0, fyPool(prev) - (deployedBy[prev.id] ?? 0)) : 0
    out.push({ ...fy, carryover_inr })
  }
  return out
}

/** What is left over (or overshot) when shares add up to something other than 100 — shown as a line, never hidden. */
export interface Remainder {
  kind: 'unassigned' | 'over'
  /** Signed: positive when part is unassigned, negative by how much the shares overshoot. */
  pct: number
  /** Signed the same way: `pct` of `base`. */
  amount: number
}

/**
 * The remainder of a set of shares of `base` (a sleeve's amount, or the pool): 100 - total. Null only when it is
 * worth less than 1 rupee, so no line means fully covered. Used under a sleeve's rows and under the sleeves themselves.
 */
export function remainderLine(totalPct: number, base: number): Remainder | null {
  const free = round6(100 - totalPct)
  const amount = rowBudget(free, base)
  if (Math.abs(amount) < 1) return null
  return { kind: free > 0 ? 'unassigned' : 'over', pct: free, amount }
}
