import type { AllocationKind, FiscalYear, StockAllocation } from './types'
import { allocSleeve, round1, sleevePct, type Sleeve } from './sleeves'

// Plan saves (#194, #202): every change to the plan — the pool (budget and split), a row's share, an added row —
// goes through one `savePlan` (app/actions.ts), which writes it in one database transaction. The functions here are
// pure: building what a save sends, and the validation the server repeats before it writes.

/** What a save sends: the FY's figures, the saved rows whose % moved, and the rows added. */
export interface PlanChanges {
  fyId: string
  total_budget_inr: number
  equity_pct: number
  debt_pct: number
  gold_pct: number
  updates: { id: string; pct: number }[]
  adds: { symbol: string; exchange: string; kind: AllocationKind; category: string; pct: number }[]
}

/** The most a numeric(5,2) column holds. */
export const MAX_PCT = 999.99

/** The FY's own figures plus what a save changes: new pool figures, a row's share, or an added row. The rest stays as saved. */
export function planChanges(
  fy: Pick<FiscalYear, 'id' | 'total_budget_inr' | 'equity_pct' | 'debt_pct' | 'gold_pct'>,
  change: { pool?: Pick<PlanChanges, 'total_budget_inr' | 'equity_pct' | 'debt_pct' | 'gold_pct'>; updates?: PlanChanges['updates']; adds?: PlanChanges['adds'] } = {},
): PlanChanges {
  return {
    fyId: fy.id,
    total_budget_inr: change.pool?.total_budget_inr ?? fy.total_budget_inr,
    equity_pct: change.pool?.equity_pct ?? sleevePct(fy, 'equity'),
    debt_pct: change.pool?.debt_pct ?? sleevePct(fy, 'debt'),
    gold_pct: change.pool?.gold_pct ?? sleevePct(fy, 'gold'),
    updates: change.updates ?? [],
    adds: change.adds ?? [],
  }
}

/** The sum of a sleeve's row shares. */
export function sleeveRowsTotal(rows: Pick<StockAllocation, 'kind' | 'allocation_pct'>[], sleeve: Sleeve): number {
  return round1(rows.filter(r => allocSleeve(r.kind) === sleeve).reduce((s, r) => s + r.allocation_pct, 0))
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const KINDS: readonly AllocationKind[] = ['stock', 'ppf', 'mf', 'gold']
const okPct = (n: unknown, min: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= MAX_PCT

/** The reason a save is refused, or null. Repeated on the server: the browser is not trusted. */
export function validateChanges(c: PlanChanges): string | null {
  if (typeof c.fyId !== 'string' || !UUID.test(c.fyId)) return 'Plan not found'
  if (!(typeof c.total_budget_inr === 'number' && Number.isFinite(c.total_budget_inr) && c.total_budget_inr > 0)) return 'Enter a budget'
  if (![c.equity_pct, c.debt_pct, c.gold_pct].every(p => okPct(p, 0))) return 'A split must be between 0 and 999.99%'
  if (!c.updates.every(u => typeof u.id === 'string' && UUID.test(u.id) && okPct(u.pct, 0.01))) return 'A row share must be above 0%'
  for (const a of c.adds) {
    if (!a.symbol?.trim() || !a.exchange?.trim() || !KINDS.includes(a.kind) || typeof a.category !== 'string') return 'A new row is incomplete'
    if (!okPct(a.pct, 0.01)) return 'A row share must be above 0%'
  }
  return null
}
