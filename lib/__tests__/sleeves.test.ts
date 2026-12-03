import { describe, it, expect } from 'vitest'
import {
  fyPool, sleevePct, sleeveBudget, rowBudget, allocSleeve, stockAllocations, ppfDeposited, withCarryover, GOLD_ETF_SYMBOLS, isGoldEtfSymbol,
  SLEEVES, pctStep, matchPct, absorbPct, remainderLine,
} from '../sleeves'
import { rowLeft } from '../compute'
import type { AllocationKind } from '../types'

// Pool 20 L = budget 18 L + carryover 2 L, split 75 / 25 / 0 — the numbers used in the #180 mockup.
const FY = { total_budget_inr: 1_800_000, carryover_inr: 200_000, equity_pct: 75, debt_pct: 25, gold_pct: 0 }

describe('fyPool', () => {
  it('is the budget plus carryover', () => expect(fyPool(FY)).toBe(2_000_000))
  it('treats a null carryover as zero', () => expect(fyPool({ total_budget_inr: 500, carryover_inr: 0 })).toBe(500))
  it('is zero with no FY', () => { expect(fyPool(null)).toBe(0); expect(fyPool(undefined)).toBe(0) })
})

describe('sleevePct', () => {
  it('reads each sleeve', () => {
    expect(sleevePct(FY, 'equity')).toBe(75)
    expect(sleevePct(FY, 'debt')).toBe(25)
    expect(sleevePct(FY, 'gold')).toBe(0)
  })
  it('defaults to all Equity when the columns are missing (a row cached before #180)', () => {
    expect(sleevePct({}, 'equity')).toBe(100)
    expect(sleevePct({}, 'debt')).toBe(0)
    expect(sleevePct({}, 'gold')).toBe(0)
  })
  it('defaults to all Equity with no FY', () => {
    expect(sleevePct(null, 'equity')).toBe(100)
    expect(sleevePct(undefined, 'gold')).toBe(0)
  })
  it('accepts numeric strings (numeric(5,2) can arrive as text)', () => {
    expect(sleevePct({ equity_pct: '62.50' as unknown as number }, 'equity')).toBe(62.5)
  })
})

describe('sleeveBudget', () => {
  it('is the sleeve % of the pool', () => {
    expect(sleeveBudget(FY, 'equity')).toBe(1_500_000)
    expect(sleeveBudget(FY, 'debt')).toBe(500_000)
    expect(sleeveBudget(FY, 'gold')).toBe(0)
  })
  it('the sleeves together are the whole pool when the split totals 100', () => {
    const total = SLEEVES.reduce((s, sl) => s + sleeveBudget(FY, sl), 0)
    expect(total).toBeCloseTo(fyPool(FY), 6)
  })
  it('an FY with no split gives Equity the whole pool, so stock budgets are unchanged', () => {
    const old = { total_budget_inr: 1_800_000, carryover_inr: 200_000 }
    expect(sleeveBudget(old, 'equity')).toBe(2_000_000)
    expect(sleeveBudget(old, 'debt')).toBe(0)
  })
  it('a split under 100 leaves the rest of the pool unassigned', () => {
    const under = { ...FY, equity_pct: 60, debt_pct: 20, gold_pct: 0 }
    const assigned = SLEEVES.reduce((s, sl) => s + sleeveBudget(under, sl), 0)
    expect(assigned).toBe(1_600_000)
  })
})

describe('rowBudget', () => {
  it('is the row % of its sleeve amount, not of the pool', () => {
    expect(rowBudget(40, sleeveBudget(FY, 'equity'))).toBe(600_000)   // 40% of Equity's 15 L
    expect(rowBudget(28, sleeveBudget(FY, 'debt'))).toBeCloseTo(140_000, 6) // PPF: 28% of Debt's 5 L
  })
  it('is the same as the pre-sleeve formula for an FY with no split', () => {
    const old = { total_budget_inr: 1_800_000, carryover_inr: 200_000 }
    for (const pct of [0, 12.5, 40, 100]) {
      expect(rowBudget(pct, sleeveBudget(old, 'equity'))).toBeCloseTo((pct / 100) * fyPool(old), 6)
    }
  })
  it('rows that add up to 100 in a sleeve add up to that sleeve', () => {
    const rows = [40, 35, 25].map(p => rowBudget(p, sleeveBudget(FY, 'equity')))
    expect(rows.reduce((s, r) => s + r, 0)).toBeCloseTo(sleeveBudget(FY, 'equity'), 6)
  })
  it('is zero for any row in a 0% sleeve', () => expect(rowBudget(50, sleeveBudget(FY, 'gold'))).toBe(0))
})

describe('allocSleeve / stockAllocations', () => {
  it('maps each kind to its sleeve', () => {
    expect(allocSleeve('stock')).toBe('equity')
    expect(allocSleeve('ppf')).toBe('debt')
    expect(allocSleeve('mf')).toBe('debt')
    expect(allocSleeve('gold')).toBe('gold')
  })
  it('keeps only stock rows', () => {
    const rows = (['stock', 'ppf', 'stock', 'mf', 'gold'] as AllocationKind[]).map((kind, i) => ({ kind, id: i }))
    expect(stockAllocations(rows).map(r => r.id)).toEqual([0, 2])
  })
})

describe('ppfDeposited', () => {
  const t = (trade_date: string, trade_type: 'deposit' | 'withdrawal' | 'interest', amount: number) => ({ trade_date, trade_type, amount })
  it('sums deposits dated inside the FY', () => {
    expect(ppfDeposited([t('2026-05-02', 'deposit', 50_000), t('2026-11-01', 'deposit', 90_000)], '2026-04-01', '2027-03-31')).toBe(140_000)
  })
  it('ignores interest and withdrawals — they are not invested money', () => {
    expect(ppfDeposited([t('2026-05-02', 'deposit', 50_000), t('2027-03-31', 'interest', 12_000), t('2026-08-01', 'withdrawal', 20_000)], '2026-04-01', '2027-03-31')).toBe(50_000)
  })
  it('includes both boundary dates and excludes the days outside', () => {
    const txns = [t('2026-03-31', 'deposit', 1), t('2026-04-01', 'deposit', 10), t('2027-03-31', 'deposit', 100), t('2027-04-01', 'deposit', 1000)]
    expect(ppfDeposited(txns, '2026-04-01', '2027-03-31')).toBe(110)
  })
  it('is zero with no deposits', () => expect(ppfDeposited([], '2026-04-01', '2027-03-31')).toBe(0))
})

describe('withCarryover', () => {
  const year = (id: string, start: number, total_budget_inr: number) => ({ id, start_date: `${start}-04-01`, end_date: `${start + 1}-03-31`, total_budget_inr })
  const years = [year('a', 2024, 1_000_000), year('b', 2025, 1_000_000), year('c', 2026, 1_000_000)]
  const carried = (deployed: Record<string, number>, today: string, list = years) => withCarryover(list, deployed, today).map(y => y.carryover_inr)

  it('moves what an ended FY left unspent into the next one, and on again', () => {
    expect(carried({ a: 700_000, b: 900_000 }, '2026-12-01')).toEqual([0, 300_000, 400_000])
  })
  it('money from sales (net deployment below zero) adds to the next total', () => {
    expect(carried({ a: -200_000, b: 2_200_000 }, '2026-12-01')).toEqual([0, 1_200_000, 0])
  })
  it('carries nothing when over-invested, and takes nothing off the years after', () => {
    expect(carried({ a: 1_200_000, b: 900_000 }, '2026-12-01')).toEqual([0, 0, 100_000])
  })
  it('judges over-investment against the pool, carryover included', () => {
    expect(carried({ a: 700_000, b: 1_200_000 }, '2026-12-01')).toEqual([0, 300_000, 100_000])
  })
  it('carries nothing until the previous FY has ended', () => {
    expect(carried({ a: 700_000 }, '2025-03-31')).toEqual([0, 0, 0])
    expect(carried({ a: 700_000 }, '2025-04-01')).toEqual([0, 300_000, 0])
  })
  it('orders the years by date, whatever order they arrive in', () => {
    expect(withCarryover([years[1], years[0]], { a: 0 }, '2026-12-01').map(y => [y.id, y.carryover_inr])).toEqual([['a', 0], ['b', 1_000_000]])
  })
})

describe('pctStep', () => {
  it('is 0.1 on a short range, where fine control is wanted', () => {
    expect(pctStep(10)).toBe(0.1)
    expect(pctStep(25)).toBe(0.1)
  })
  it('is 1 on a wide range, where 0.1 steps would be 1,000 slider positions', () => {
    expect(pctStep(26)).toBe(1)
    expect(pctStep(100)).toBe(1)
  })
  it('a full-range slider has at most about 100 positions', () => {
    expect(100 / pctStep(100)).toBeLessThanOrEqual(100)
  })
})

describe('matchPct', () => {
  it('plans exactly what is invested, to the rupee', () => {
    for (const [held, sleeve] of [[176_900, 2_400_000], [176_900.45, 2_400_000], [1, 3_000], [7_654_321, 90_000_000]]) {
      const pct = matchPct(held, sleeve)!
      expect(Math.abs(rowBudget(pct, sleeve) - held)).toBeLessThan(0.5)
      expect(rowLeft(rowBudget(pct, sleeve), { bought: held, sold: 0, held })).toBe(0)
    }
  })
  it('after a sale, what is left is the profit on what was sold', () => {
    // Bought 3 L, sold half (cost 1.5 L) for 1.8 L.
    const budget = rowBudget(matchPct(150_000, 2_400_000)!, 2_400_000)
    expect(rowLeft(budget, { bought: 300_000, sold: 180_000, held: 150_000 })).toBe(30_000)
  })
  it('can be over 100% of the sleeve', () => expect(matchPct(300, 200)).toBe(150))
  it('is null with nothing to match or nothing that can be saved', () => {
    expect(matchPct(0, 1000)).toBeNull()
    expect(matchPct(100, 0)).toBeNull()
    expect(matchPct(1, 1_000_000)).toBeNull()
    expect(matchPct(100_000, 1000)).toBeNull()
  })
})

describe('absorbPct', () => {
  it('takes the whole gap, up or down, so the rows make exactly 100', () => {
    expect(absorbPct(20, 99.655)).toBe(20.345)
    expect(absorbPct(20, 100.345)).toBe(19.655)
    expect(remainderLine(99.655 - 20 + absorbPct(20, 99.655)!, 90_000_000)).toBeNull()
  })
  it('is null for a row smaller than the overshoot', () => expect(absorbPct(5, 105)).toBeNull())
})

describe('gold ETF symbols', () => {
  it('names GOLDCASE and GOLDBEES, no others', () => {
    expect(GOLD_ETF_SYMBOLS).toEqual(['GOLDCASE', 'GOLDBEES'])
    expect(isGoldEtfSymbol('GOLDCASE')).toBe(true)
    expect(isGoldEtfSymbol('NIFTYBEES')).toBe(false)
  })
})
