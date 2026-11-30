import type { AllocationKind, FiscalYear, StockAllocation } from './types'
import { SLEEVES, allocSleeve, round1, sleevePct, type Sleeve } from './sleeves'

// Plan Edit mode (#194): every figure is changed in a draft held in the browser and saved together by `savePlan`
// (app/actions.ts), so a half-edited plan is never stored. The functions here are pure: the draft, what changed
// against the saved plan, and the validation the server repeats before it writes.

/** A row added in Edit mode, not yet in the database. `tempId` keys it in the UI until Done gives it a real id. */
export interface DraftAdd {
  tempId: string
  symbol: string
  exchange: string
  kind: AllocationKind
  category: string
  pct: number
  /** Display name for the list until the saved row comes back. */
  name?: string
}

export interface PlanDraft {
  budget: number
  sleeves: Record<Sleeve, number>
  /** Saved rows by id -> % of their sleeve. */
  rows: Record<string, number>
  added: DraftAdd[]
}

/** What Done sends: the FY's figures, only the saved rows whose % moved, and the rows added. */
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

export function startDraft(fy: Pick<FiscalYear, 'total_budget_inr' | 'equity_pct' | 'debt_pct' | 'gold_pct'>, allocations: Pick<StockAllocation, 'id' | 'allocation_pct'>[]): PlanDraft {
  return {
    budget: fy.total_budget_inr,
    sleeves: { equity: sleevePct(fy, 'equity'), debt: sleevePct(fy, 'debt'), gold: sleevePct(fy, 'gold') },
    rows: Object.fromEntries(allocations.map(a => [a.id, a.allocation_pct])),
    added: [],
  }
}

/** The saved rows with the draft's % applied, then the added rows — the list Edit mode shows. Added rows carry their `tempId` as `id`. */
export function draftRows(draft: PlanDraft, allocations: StockAllocation[]): StockAllocation[] {
  const saved = allocations.map(a => ({ ...a, allocation_pct: draft.rows[a.id] ?? a.allocation_pct }))
  const added: StockAllocation[] = draft.added.map(d => ({
    id: d.tempId, fy_id: '', symbol: d.symbol, exchange: d.exchange, kind: d.kind,
    allocation_pct: d.pct, category: d.category, name: d.name,
  }))
  return [...saved, ...added]
}

export function draftChanges(draft: PlanDraft, fy: FiscalYear, allocations: Pick<StockAllocation, 'id' | 'allocation_pct'>[]): PlanChanges {
  return {
    fyId: fy.id,
    total_budget_inr: draft.budget,
    equity_pct: draft.sleeves.equity,
    debt_pct: draft.sleeves.debt,
    gold_pct: draft.sleeves.gold,
    updates: allocations
      .filter(a => draft.rows[a.id] !== undefined && draft.rows[a.id] !== a.allocation_pct)
      .map(a => ({ id: a.id, pct: draft.rows[a.id] })),
    adds: draft.added.map(d => ({ symbol: d.symbol, exchange: d.exchange, kind: d.kind, category: d.category, pct: d.pct })),
  }
}

export function isDirty(draft: PlanDraft, fy: FiscalYear, allocations: Pick<StockAllocation, 'id' | 'allocation_pct'>[]): boolean {
  const c = draftChanges(draft, fy, allocations)
  return c.total_budget_inr !== fy.total_budget_inr
    || SLEEVES.some(s => draft.sleeves[s] !== sleevePct(fy, s))
    || c.updates.length > 0
    || c.adds.length > 0
}

/** The sum of a sleeve's row shares in the draft (rows incl. added ones). */
export function draftSleeveTotal(rows: Pick<StockAllocation, 'kind' | 'allocation_pct'>[], sleeve: Sleeve): number {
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
