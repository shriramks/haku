import type { AllocationKind, FiscalYear } from './types'
import type { MFund, MFTransaction, PPFTransaction, SGBTransaction } from './portfolio-types'

// Plan sleeves (#180): an FY's pool is split into Equity / Debt / Gold by %, and each plan row
// takes a % of its own sleeve. Every budget figure in the app comes from the functions here, so the
// formula lives in one place (Allocation, Bands, Stock Detail, tranches, Plan).

/** Plan % move in 0.1 steps; rounding keeps float sums exact. */
export const round1 = (n: number) => Math.round(n * 10) / 10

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

type PoolFields = Pick<FiscalYear, 'total_budget_inr' | 'unallocated_carryover_inr'>
type SleeveFields = Pick<FiscalYear, 'equity_pct' | 'debt_pct' | 'gold_pct'>

/** The FY pool: its budget plus carryover. */
export function fyPool(fy: PoolFields | null | undefined): number {
  return (fy?.total_budget_inr ?? 0) + (fy?.unallocated_carryover_inr ?? 0)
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
 * What each debt-fund plan row has invested in a FY, by AMFI scheme code: net buys minus redemptions dated in
 * [start, end] (inclusive), floored at 0 — the same rule as a stock's `spent`. Only funds with FY activity appear.
 */
export function fundInvestedByScheme(
  funds: Pick<MFund, 'id' | 'scheme_code'>[],
  txns: Pick<MFTransaction, 'fund_id' | 'trade_date' | 'trade_type' | 'amount'>[],
  start: string,
  end: string,
): Record<string, number> {
  const codeOf = new Map(funds.map(f => [f.id, f.scheme_code]))
  const net: Record<string, number> = {}
  for (const t of txns) {
    const code = codeOf.get(t.fund_id)
    if (!code || t.trade_date < start || t.trade_date > end) continue
    net[code] = (net[code] ?? 0) + (t.trade_type === 'buy' ? t.amount : -t.amount)
  }
  const out: Record<string, number> = {}
  for (const code of Object.keys(net)) out[code] = Math.max(0, net[code])
  return out
}

/**
 * What each gold plan row has invested in a FY, keyed by its row symbol (`GOLD_SYMBOL`): net buys minus sells dated
 * in [start, end] (inclusive), floored at 0 — the same rule as a stock's `spent`. Only SGB lives in
 * `sgb_transactions`: the gold ETF is read from `transactions` (#197) and physical gold is not planned, so
 * both are left out. Only instruments with FY activity appear.
 */
export function goldInvestedByInstrument(
  txns: Pick<SGBTransaction, 'trade_date' | 'trade_type' | 'amount' | 'gold_type'>[],
  start: string,
  end: string,
): Record<string, number> {
  const net: Record<string, number> = {}
  for (const t of txns) {
    if (t.gold_type !== 'sgb') continue
    if (t.trade_date < start || t.trade_date > end) continue
    const key = GOLD_SYMBOL.sgb
    net[key] = (net[key] ?? 0) + (t.trade_type === 'buy' ? t.amount : -t.amount)
  }
  const out: Record<string, number> = {}
  for (const key of Object.keys(net)) out[key] = Math.max(0, net[key])
  return out
}

/** A closed FY's carryover: its pool minus everything deployed — net stock spend, PPF deposits, net fund buys and net gold buys. Negative when over-invested. */
export function fyCarryover(pool: number, stockNetDeployed: number, ppfDeposits: number, fundNetDeployed = 0, goldNetDeployed = 0): number {
  return pool - stockNetDeployed - ppfDeposits - fundNetDeployed - goldNetDeployed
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
 * The remainder of a set of shares of `base` (a sleeve's amount, or the pool): 100 - total. Null when they add up
 * to exactly 100. Used under a sleeve's rows and under the sleeves themselves.
 */
export function remainderLine(totalPct: number, base: number): Remainder | null {
  const free = round1(100 - totalPct)
  if (free === 0) return null
  return { kind: free > 0 ? 'unassigned' : 'over', pct: free, amount: rowBudget(free, base) }
}
