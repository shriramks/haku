import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { atPriceDay, type DayInput, type SavedPrices } from '../portfolio-day'
import { buildPortfolio } from '../portfolio-compute'
import type { Bar } from '../price-day'

beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-23T06:00:00Z')) })
afterAll(() => { vi.useRealTimers() })

const WED = '2026-12-23'
const series = (...prices: [string, number][]): Bar[] => prices.map(([d, p]) => [`2026-12-${d}`, p])
const fetchedAt = '2026-12-23T03:30:00Z'

// One stock (10 units) and one fund (100 units); the fund's Tuesday NAV is what varies.
const input: DayInput = {
  stockTxns: [{ symbol: 'AAA', trade_date: '2026-01-05', trade_type: 'buy', quantity: 10, amount: 1000 }],
  bandCmps: {},
  mfFunds: [{ id: 'f1', scheme_code: '100', scheme_name: 'Alpha Flexi Cap Fund', scheme_type: 'Equity Scheme - Flexi Cap' }],
  mfTransactions: [{ id: 't1', fund_id: 'f1', trade_date: '2026-01-05', trade_type: 'buy', units: 100, nav: 50, amount: 5000 }],
  sgbTransactions: [], ppfTransactions: [], epfTransactions: [], instruments: {},
}

const saved = (navs: Bar[]): SavedPrices => ({
  stockPrices: { AAA: { cmp: 999, prevClose: 1, fetchedAt, closes: { on: WED, bars: series(['18', 100], ['21', 110], ['22', 130]) } } },
  mfNavs: { '100': { nav: navs.at(-1)![1], prevNav: null, navDate: navs.at(-1)![0], recent: navs } },
  gold: null, usdInr: null,
  market: { on: WED, bars: series(['18', 1], ['21', 2], ['22', 3]) },
})

const build = (navs: Bar[]) => buildPortfolio(atPriceDay(input, saved(navs), WED))

describe('the Portfolio day', () => {
  it('both in: Tuesday, labelled 1D, from the closes and not the live price', () => {
    const d = build(series(['18', 60], ['21', 61], ['22', 64]))
    expect(d.dayLabel).toBeNull()
    expect(d.scopes.all!.summary.totalGain1d).toBeCloseTo(10 * 20 + 100 * 3)
    expect(d.scopes.all!.summary.totalCurrent).toBeCloseTo(10 * 130 + 100 * 64)
    expect(d.rows.mf[0].staleDate).toBeUndefined()
  })

  it('fund not out: the whole screen is Monday, stock included, and every row says so', () => {
    const d = build(series(['18', 60], ['21', 61]))
    expect(d.dayLabel).toBe('21 Dec')
    expect(d.scopes.all!.summary.totalGain1d).toBeCloseTo(10 * 10 + 100 * 1)
    expect(d.scopes.all!.summary.totalCurrent).toBeCloseTo(10 * 110 + 100 * 61)
    expect([d.rows.stocks[0].staleDate, d.rows.mf[0].staleDate]).toEqual(['21 Dec', '21 Dec'])
  })

  it('a stock without its Tuesday close holds the whole screen on Monday', () => {
    const s = saved(series(['18', 60], ['21', 61], ['22', 64]))
    s.stockPrices.AAA.closes = { on: WED, bars: series(['18', 100], ['21', 110]) }
    expect(buildPortfolio(atPriceDay(input, s, WED)).dayLabel).toBe('21 Dec')
  })

  it('a hole in the Nifty does not hide a day a stock traded', () => {
    const s = saved(series(['18', 60], ['21', 61]))
    s.market = { on: WED, bars: series(['18', 1], ['21', 2]) }
    // AAA has Tuesday, so Tuesday traded: Monday (the fund's last) is dated, not called 1D.
    expect(buildPortfolio(atPriceDay(input, s, WED)).dayLabel).toBe('21 Dec')
  })

  it('a position sold on the day has no row but keeps its move in the total', () => {
    const sold = { ...input, stockTxns: [...input.stockTxns, { symbol: 'AAA', trade_date: '2026-12-22', trade_type: 'sell' as const, quantity: 10, amount: 1200 }] }
    const d = buildPortfolio(atPriceDay(sold, saved(series(['18', 60], ['21', 61], ['22', 64])), WED))
    expect(d.rows.stocks).toEqual([])
    expect(d.scopes.all!.summary.totalGain1d).toBeCloseTo(100 + 300)
    expect(d.scopes.all!.summary.totalCurrent).toBeCloseTo(6400)
  })

  it('before anything is saved: live values, no 1D', () => {
    const none = { ...saved(series(['22', 64])), market: null }
    const d = buildPortfolio(atPriceDay(input, none, WED))
    expect(d.scopes.all!.summary.totalGain1d).toBeNull()
    expect(d.rows.stocks[0].value).toBeCloseTo(9990)
  })
})
