import { describe, it, expect } from 'vitest'
import { computeClassBreakdown, wholePercents } from '../class-breakdown'

// The mock's numbers: 50 L total, 62 / 27 / 11.
const base = { stocks: 23.5, mfEquity: 7.5, mfDebt: 4, ppf: 5.5, epf: 4, gold: 5.5, eqPct: 62, debtPct: 27, goldPct: 11 }

describe('wholePercents', () => {
  it('adds up to the target even when the floors fall short', () => {
    const p = wholePercents([1, 1, 1], 3, 100)
    expect(p.reduce((s, n) => s + n, 0)).toBe(100)
    expect([...p].sort()).toEqual([33, 33, 34])
  })

  it('keeps a zero value at zero and an empty total at zero', () => {
    expect(wholePercents([5, 0], 5, 100)).toEqual([100, 0])
    expect(wholePercents([0, 0], 0, 0)).toEqual([0, 0])
  })
})

describe('computeClassBreakdown', () => {
  const d = computeClassBreakdown(base)
  const cls = (k: string) => d.find(c => c.key === k)!

  it('class percents are the pie’s and add to 100', () => {
    expect(d.map(c => c.pct)).toEqual([62, 27, 11])
  })

  it('each class’s row percents add up to the class percent', () => {
    for (const c of d) expect(c.rows.reduce((s, r) => s + r.pct, 0)).toBe(c.pct)
    expect(cls('equity').rows.map(r => r.pct)).toEqual([47, 15])
    expect(cls('debt').rows.map(r => r.pct)).toEqual([8, 11, 8])
  })

  it('each class’s value is the sum of its rows', () => {
    expect(cls('equity').value).toBeCloseTo(31)
    expect(cls('debt').value).toBeCloseTo(13.5)
    expect(cls('gold').value).toBeCloseTo(5.5)
  })

  it('a class with one row takes the class percent exactly', () => {
    expect(cls('gold').rows).toHaveLength(1)
    expect(cls('gold').rows[0].pct).toBe(11)
  })

  it('rows open the section they are named after; fund rows set the pill', () => {
    const t = (k: string) => d.flatMap(c => c.rows).find(r => r.key === k)!.target
    expect(t('stocks')).toEqual({ section: 'equity' })
    expect(t('equity-mf')).toEqual({ section: 'mf', mfClass: 'equity' })
    expect(t('debt-mf')).toEqual({ section: 'mf', mfClass: 'debt' })
    expect(t('ppf')).toEqual({ section: 'ppf' })
    expect(t('epf')).toEqual({ section: 'epf' })
    expect(t('gold')).toEqual({ section: 'sgb' })
  })

  it('empty rows and empty classes are left out', () => {
    const noGold = computeClassBreakdown({ ...base, gold: 0, goldPct: 0, eqPct: 70, debtPct: 30 })
    expect(noGold.map(c => c.key)).toEqual(['equity', 'debt'])
    const noFunds = computeClassBreakdown({ ...base, mfEquity: 0, mfDebt: 0 })
    expect(noFunds.flatMap(c => c.rows.map(r => r.key))).toEqual(['stocks', 'ppf', 'epf', 'gold'])
  })

  it('an empty portfolio has no classes', () => {
    expect(computeClassBreakdown({ stocks: 0, mfEquity: 0, mfDebt: 0, ppf: 0, epf: 0, gold: 0, eqPct: 0, debtPct: 0, goldPct: 0 })).toEqual([])
  })

  it('a row under 1% reads 0 and the rest still add up', () => {
    const tiny = computeClassBreakdown({ ...base, stocks: 100, mfEquity: 0.1, mfDebt: 0, ppf: 0, epf: 0, gold: 0, eqPct: 100, debtPct: 0, goldPct: 0 })
    const eq = tiny.find(c => c.key === 'equity')!
    expect(eq.rows.reduce((s, r) => s + r.pct, 0)).toBe(100)
  })
})
