import { describe, it, expect } from 'vitest'
import { startDraft, draftChanges, isDirty, draftRows, draftSleeveTotal, validateChanges, type PlanDraft } from '../plan-draft'
import type { FiscalYear, StockAllocation } from '../types'

const FY: FiscalYear = {
  id: 'fy', label: 'FY27', start_date: '2026-04-01', end_date: '2027-03-31',
  total_budget_inr: 800_000, unallocated_carryover_inr: 200_000, deploy_capital_inr: null,
  equity_pct: 70, debt_pct: 20, gold_pct: 10,
}
const row = (id: string, symbol: string, pct: number, kind: StockAllocation['kind'] = 'stock'): StockAllocation =>
  ({ id, fy_id: 'fy', symbol, exchange: 'NSE', kind, allocation_pct: pct, category: 'x' })
const ROWS = [row('a', 'INFY', 25), row('b', 'NIFTYBEES', 15), row('c', 'PPF', 50, 'ppf')]

describe('draft', () => {
  it('starts equal to the saved plan, so it is not dirty', () => {
    const d = startDraft(FY, ROWS)
    expect(d).toEqual({ budget: 800_000, sleeves: { equity: 70, debt: 20, gold: 10 }, rows: { a: 25, b: 15, c: 50 }, added: [] })
    expect(isDirty(d, FY, ROWS)).toBe(false)
  })

  it('sends only the rows whose share moved', () => {
    const d: PlanDraft = { ...startDraft(FY, ROWS), rows: { a: 30, b: 15, c: 50 } }
    expect(draftChanges(d, FY, ROWS).updates).toEqual([{ id: 'a', pct: 30 }])
    expect(isDirty(d, FY, ROWS)).toBe(true)
  })

  it('is dirty when only the budget, a split or an added row changes', () => {
    const base = startDraft(FY, ROWS)
    expect(isDirty({ ...base, budget: 900_000 }, FY, ROWS)).toBe(true)
    expect(isDirty({ ...base, sleeves: { ...base.sleeves, gold: 5 } }, FY, ROWS)).toBe(true)
    expect(isDirty({ ...base, added: [{ tempId: 't1', symbol: 'TCS', exchange: 'NSE', kind: 'stock', category: 'c', pct: 5 }] }, FY, ROWS)).toBe(true)
  })

  it('lists saved rows with draft shares, then added rows under their temp id', () => {
    const d: PlanDraft = { ...startDraft(FY, ROWS), rows: { a: 30, b: 15, c: 50 }, added: [{ tempId: 't1', symbol: 'TCS', exchange: 'NSE', kind: 'stock', category: 'c', pct: 5 }] }
    const rows = draftRows(d, ROWS)
    expect(rows.map(r => [r.id, r.allocation_pct])).toEqual([['a', 30], ['b', 15], ['c', 50], ['t1', 5]])
    expect(draftSleeveTotal(rows, 'equity')).toBe(50)
    expect(draftSleeveTotal(rows, 'debt')).toBe(50)
  })
})

describe('validateChanges', () => {
  const ok = () => draftChanges(startDraft(FY, ROWS), FY, ROWS)
  it('accepts an unchanged plan and a split over 100', () => {
    expect(validateChanges(ok())).toBeNull()
    expect(validateChanges({ ...ok(), equity_pct: 120 })).toBeNull()
  })
  it('refuses a missing budget, a negative split or a zero row share', () => {
    expect(validateChanges({ ...ok(), total_budget_inr: 0 })).toBe('Enter a budget')
    expect(validateChanges({ ...ok(), debt_pct: -1 })).toMatch(/split/)
    expect(validateChanges({ ...ok(), updates: [{ id: 'a', pct: 0 }] })).toMatch(/above 0/)
  })
  it('refuses values the column cannot hold and NaN', () => {
    expect(validateChanges({ ...ok(), gold_pct: 1000 })).toMatch(/split/)
    expect(validateChanges({ ...ok(), equity_pct: NaN })).toMatch(/split/)
  })
  it('refuses an incomplete or unknown-kind added row', () => {
    const add = { symbol: 'TCS', exchange: 'NSE', kind: 'stock' as const, category: 'c', pct: 5 }
    expect(validateChanges({ ...ok(), adds: [add] })).toBeNull()
    expect(validateChanges({ ...ok(), adds: [{ ...add, symbol: ' ' }] })).toMatch(/incomplete/)
    expect(validateChanges({ ...ok(), adds: [{ ...add, kind: 'bond' as never }] })).toMatch(/incomplete/)
    expect(validateChanges({ ...ok(), adds: [{ ...add, pct: 0 }] })).toMatch(/above 0/)
  })
})
