import { describe, it, expect } from 'vitest'
import { computeScopes, inScope, wholePercents, type ScopeUnit } from '../portfolio-scope'

const unit = (o: Partial<ScopeUnit>): ScopeUnit => ({
  section: 'stocks', part: 'stock', cls: 'equity', region: 'india',
  invested: 100, value: 120, gain1d: 1, dayBase: 100, flows: {}, shown: true, ...o,
})

// The mock's money: Equity 31 (India 22 / US 9), Debt 13.5, Gold 5.5 — 50 in all (illustrative).
const book: ScopeUnit[] = [
  unit({ invested: 14, value: 17 }),
  unit({ section: 'stocks', region: 'us', invested: 2.4, value: 3 }),
  unit({ section: 'mf', part: 'mf', invested: 4, value: 5 }),
  unit({ section: 'mf', part: 'mf', region: 'us', invested: 4.1, value: 6 }),
  unit({ section: 'mf', part: 'mf', cls: 'debt', region: null, invested: 3.6, value: 4 }),
  unit({ section: 'ppf', part: 'ppf', cls: 'debt', region: null, invested: 4.2, value: 5.5 }),
  unit({ section: 'epf', part: 'epf', cls: 'debt', region: null, invested: 3.1, value: 4 }),
  unit({ section: 'gold', part: 'sgb', cls: 'gold', region: null, invested: 2.7, value: 3.05 }),
  unit({ section: 'stocks', part: 'goldcase', cls: 'gold', region: null, invested: 2.2, value: 2.45 }),
]

describe('inScope', () => {
  it('India and US are Equity only; Debt and Gold have no region', () => {
    expect(inScope('india', { cls: 'equity', region: 'india' })).toBe(true)
    expect(inScope('us', { cls: 'equity', region: 'india' })).toBe(false)
    expect(inScope('us', { cls: 'debt', region: 'us' })).toBe(false)
    expect(inScope('equity', { cls: 'gold', region: null })).toBe(false)
  })
})

describe('computeScopes', () => {
  const s = computeScopes(book)
  const v = (k: 'all' | 'equity' | 'india' | 'us' | 'debt' | 'gold') => s[k]!.summary

  it('Equity + Debt + Gold = All, for value, invested and 1D', () => {
    for (const f of ['totalCurrent', 'totalInvested', 'totalGain1d'] as const) {
      expect(v('equity')[f]! + v('debt')[f]! + v('gold')[f]!).toBeCloseTo(v('all')[f]!)
    }
    expect(v('all').totalCurrent).toBeCloseTo(50)
  })

  it('India + US = Equity', () => {
    for (const f of ['totalCurrent', 'totalInvested', 'totalGain1d'] as const) {
      expect(v('india')[f]! + v('us')[f]!).toBeCloseTo(v('equity')[f]!)
    }
    expect(v('us').totalCurrent).toBeCloseTo(9)
  })

  it('a section header is the sum of its units, and a section with nothing in the scope is absent', () => {
    expect(s.all!.sections.stocks!.currentValue).toBeCloseTo(17 + 3 + 2.45)
    expect(s.equity!.sections.stocks!.currentValue).toBeCloseTo(20)      // the gold ETF is not Equity
    expect(s.gold!.sections.stocks!.currentValue).toBeCloseTo(2.45)      // but it is Gold, under Stocks
    expect(s.debt!.sections.stocks).toBeUndefined()
    expect(s.equity!.sections.ppf).toBeUndefined()
    expect(s.debt!.sections.mf!.invested).toBeCloseTo(3.6)
  })

  it('every bar’s whole percents add up to 100', () => {
    for (const k of ['all', 'equity', 'india', 'us', 'debt', 'gold'] as const) {
      expect(s[k]!.bar.reduce((t, p) => t + p.pct, 0)).toBe(100)
    }
  })

  it('the bar is the scope’s own composition: class, region, MF / PPF / EPF, SGB / GOLDCASE', () => {
    expect(s.all!.bar.map(p => p.key)).toEqual(['equity', 'debt', 'gold'])
    expect(s.equity!.bar.map(p => p.key)).toEqual(['india', 'us'])
    expect(s.debt!.bar.map(p => p.key)).toEqual(['mf', 'ppf', 'epf'])
    expect(s.gold!.bar.map(p => p.key)).toEqual(['sgb', 'goldcase'])
  })

  it('India and US keep the whole Equity bar and mark the chosen part', () => {
    expect(s.us!.bar).toEqual(s.equity!.bar)
    expect(s.us!.barHighlight).toBe('us')
    expect(s.india!.barHighlight).toBe('india')
    expect(s.equity!.barHighlight).toBeNull()
  })

  it('a Debt or Gold bar steps its tone down part by part', () => {
    expect(s.debt!.bar.map(p => p.shade)).toEqual([0, 1, 2])
    expect(s.gold!.bar.map(p => p.shade)).toEqual([0, 1])
    expect(s.all!.bar.every(p => p.shade === 0)).toBe(true)
  })

  it('has no India or US scope while nothing US is held, and no bar for a single part', () => {
    const noUs = computeScopes(book.filter(u => u.region !== 'us'))
    expect(noUs.india).toBeUndefined()
    expect(noUs.us).toBeUndefined()
    expect(noUs.equity!.bar).toEqual([])
  })

  it('has only the scopes that hold something', () => {
    const onlyDebt = computeScopes(book.filter(u => u.cls === 'debt'))
    expect(Object.keys(onlyDebt).sort()).toEqual(['all', 'debt'])
    expect(Object.keys(computeScopes([])).sort()).toEqual(['all'])
  })

  it('a flows-only unit adds to the XIRR but never makes a section or scope appear', () => {
    const t = (d: string, ty: 'buy' | 'sell', amount: number) => ({ trade_date: d, trade_type: ty, amount })
    const flowsOnly = unit({ cls: 'debt', region: null, section: 'mf', part: 'mf', invested: 0, value: 0, gain1d: 0, shown: false,
      flows: { mf: [t('2024-01-01', 'buy', 100)] } })
    const out = computeScopes([flowsOnly])
    expect(out.debt).toBeUndefined()
    expect(out.all!.sections.mf).toBeUndefined()
  })

  it('XIRR is over the scope’s own cash flows; gold waits for its price', () => {
    const t = (d: string, ty: 'buy' | 'sell', amount: number) => ({ trade_date: d, trade_type: ty, amount })
    const one = computeScopes([unit({ invested: 100, value: 110, flows: { stock: [t('2020-01-01', 'buy', 100)] } })])
    expect(one.all!.summary.xirr!).toBeGreaterThan(0)
    expect(one.all!.sections.stocks!.gainPct!).toBeCloseTo(one.all!.summary.xirr! * 100)
    const waiting = computeScopes([
      unit({ invested: 100, value: 110, flows: { stock: [t('2020-01-01', 'buy', 100)] } }),
      unit({ section: 'gold', part: 'sgb', cls: 'gold', region: null, flows: { sgb: [t('2020-01-01', 'buy', 100)] }, awaitsPrice: true }),
    ])
    expect(waiting.all!.summary.xirr).toBeNull()
    expect(waiting.equity!.summary.xirr).not.toBeNull()
  })

  it('accrued interest closes the XIRR at every level but is in no value', () => {
    const ppf = (accrued?: number) => unit({
      section: 'ppf', part: 'ppf', cls: 'debt', region: null, invested: 100, value: 110, accrued,
      flows: { ppf: [{ trade_date: '2020-01-01', trade_type: 'deposit', amount: 100 }] },
    })
    const without = computeScopes([ppf()])
    const withIt = computeScopes([ppf(5)])
    expect(withIt.all!.summary.totalCurrent).toBe(110)
    expect(withIt.all!.sections.ppf!.currentValue).toBe(110)
    expect(withIt.all!.summary.xirr!).toBeGreaterThan(without.all!.summary.xirr!)
    expect(withIt.all!.sections.ppf!.gainPct!).toBeGreaterThan(without.all!.sections.ppf!.gainPct!)
  })

  it('1D % is against the scope’s value yesterday', () => {
    const out = computeScopes([unit({ value: 101, gain1d: 1 })])
    expect(out.all!.summary.dayPct).toBeCloseTo(1)
  })
})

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

describe('computeScopes — 1D', () => {
  it('1D % is over what moved: a ledger or an unpriced holding is in neither figure', () => {
    const s = computeScopes([
      unit({ value: 102, gain1d: 2, dayBase: 100 }),
      unit({ section: 'ppf', part: 'ppf', cls: 'debt', region: null, value: 900, gain1d: null, dayBase: 0 }),
    ])
    expect(s.all!.summary.totalGain1d).toBe(2)
    expect(s.all!.summary.dayPct).toBeCloseTo(2)
    expect(s.debt!.summary).toMatchObject({ totalGain1d: null, dayPct: null })
  })
})
