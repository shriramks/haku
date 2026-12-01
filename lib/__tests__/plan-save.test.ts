import { describe, it, expect } from 'vitest'
import { planChanges, sleeveRowsTotal, validateChanges } from '../plan-save'
import type { FiscalYear, StockAllocation } from '../types'

const FY: FiscalYear = {
  id: '11111111-1111-4111-8111-111111111111', label: 'FY27', start_date: '2026-04-01', end_date: '2027-03-31',
  total_budget_inr: 800_000, unallocated_carryover_inr: 200_000, deploy_capital_inr: null,
  equity_pct: 70, debt_pct: 20, gold_pct: 10,
}
const row = (id: string, symbol: string, pct: number, kind: StockAllocation['kind'] = 'stock'): StockAllocation =>
  ({ id, fy_id: FY.id, symbol, exchange: 'NSE', kind, allocation_pct: pct, category: 'x' })
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const ROWS = [row(A, 'INFY', 25), row(B, 'NIFTYBEES', 15), row(C, 'PPF', 50, 'ppf')]

describe('planChanges', () => {
  it('with no change, sends the FY as saved and nothing else', () => {
    expect(planChanges(FY)).toEqual({ fyId: FY.id, total_budget_inr: 800_000, equity_pct: 70, debt_pct: 20, gold_pct: 10, updates: [], adds: [] })
  })
  it('a pool change replaces the budget and split', () => {
    const c = planChanges(FY, { pool: { total_budget_inr: 900_000, equity_pct: 60, debt_pct: 30, gold_pct: 10 } })
    expect([c.total_budget_inr, c.equity_pct, c.debt_pct, c.gold_pct]).toEqual([900_000, 60, 30, 10])
  })
  it('a row change keeps the pool as saved', () => {
    const c = planChanges(FY, { updates: [{ id: A, pct: 30 }] })
    expect(c.updates).toEqual([{ id: A, pct: 30 }])
    expect([c.total_budget_inr, c.equity_pct, c.debt_pct, c.gold_pct]).toEqual([800_000, 70, 20, 10])
  })
  it('an FY with no split set is all Equity', () => {
    const c = planChanges({ ...FY, equity_pct: undefined as unknown as number, debt_pct: undefined as unknown as number, gold_pct: undefined as unknown as number })
    expect([c.equity_pct, c.debt_pct, c.gold_pct]).toEqual([100, 0, 0])
  })
})

describe('sleeveRowsTotal', () => {
  it('sums a sleeve\'s row shares', () => {
    expect(sleeveRowsTotal(ROWS, 'equity')).toBe(40)
    expect(sleeveRowsTotal(ROWS, 'debt')).toBe(50)
    expect(sleeveRowsTotal(ROWS, 'gold')).toBe(0)
  })
})

describe('validateChanges', () => {
  const ok = () => planChanges(FY)
  it('accepts an unchanged plan and a split over 100', () => {
    expect(validateChanges(ok())).toBeNull()
    expect(validateChanges({ ...ok(), equity_pct: 120 })).toBeNull()
  })
  it('refuses a missing budget, a negative split or a zero row share', () => {
    expect(validateChanges({ ...ok(), total_budget_inr: 0 })).toBe('Enter a budget')
    expect(validateChanges({ ...ok(), debt_pct: -1 })).toMatch(/split/)
    expect(validateChanges({ ...ok(), updates: [{ id: A, pct: 0 }] })).toMatch(/above 0/)
  })
  it('refuses an id that is not a UUID before any query runs', () => {
    expect(validateChanges({ ...ok(), fyId: "x'; drop table y;--" })).toBe('Plan not found')
    expect(validateChanges({ ...ok(), updates: [{ id: 'not-a-uuid', pct: 5 }] })).toMatch(/above 0/)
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
