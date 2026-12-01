import { describe, expect, it } from 'vitest'
import { computeGoldBands, goldConviction, goldSignal, goldStoredState, goldZone, tradingDaysSince, type FundSeries, type GoldInputs } from '../gold-bands'

// 260 consecutive Mondays ending the week before `Mon 2026-11-30`.
const weeks = (n: number) => Array.from({ length: n }, (_, i) => {
  const d = new Date(Date.UTC(2026, 10, 30) - (n - i) * 7 * 86_400_000)
  return d.toISOString().slice(0, 10)
})
const series = (n: number, close: (i: number) => number, price: number, asOf = '2026-11-30T10:00:00Z'): FundSeries => ({
  closes: weeks(n).map((weekStart, i) => ({ weekStart, close: close(i) })), price, asOf,
})
const NOW = new Date('2026-11-30T11:00:00Z')

/** GOLDBEES flat at 100; GOLDCASE at a fifth of it. Ratio 2.9 (Nifty 26,100 / 9,000). */
function inputs(over: Partial<GoldInputs> & { trendPrice?: number; fundPrice?: number } = {}): GoldInputs {
  const { trendPrice = 100, fundPrice = 20, ...rest } = over
  return {
    trend: series(260, () => 100, trendPrice),
    fund: series(30, () => 20, fundPrice),
    nifty: 26_100, goldPerGram: 9_000, now: NOW,
    ...rest,
  }
}

describe('computeGoldBands', () => {
  it('at the 200-week average (d = 0) the bands are CMP x 0.96 / 1.05 / 1.5', () => {
    const r = computeGoldBands(inputs())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.bands).toMatchObject({ ma200w: 100, high52w: 100, buyLow: 19.2, buyHigh: 21, trim: 30, signal: 'ADD_SLOWLY' })
    expect(r.bands.d).toBeCloseTo(0, 10)
    expect(r.bands.ratio).toBeCloseTo(2.9, 10)
  })

  it('counts the live price as the 200th week', () => {
    const r = computeGoldBands(inputs({ trendPrice: 120, fundPrice: 24 }))
    if (!r.ok) throw new Error(r.error)
    expect(r.bands.ma200w).toBeCloseTo((199 * 100 + 120) / 200, 2)
    expect(r.bands.d).toBeCloseTo(120 / ((199 * 100 + 120) / 200) - 1, 10)
    // band(x) = GOLDCASE CMP x (1 + x) / (1 + d): the same fund price at the same distance from its trend
    expect(r.bands.buyLow).toBeCloseTo((24 * 0.96) / (1 + r.bands.d), 2)
    expect(r.bands.trim).toBeCloseTo((24 * 1.5) / (1 + r.bands.d), 2)
  })

  it('takes the 52-week high from the last 51 completed weeks and the live price', () => {
    const closes = (i: number) => (i === 260 - 52 ? 150 : i === 260 - 51 ? 110 : 100)   // 150 sits 52 weeks back, out of the window
    const r = computeGoldBands(inputs({ trend: series(260, closes, 100), fund: series(30, () => 20, 20) }))
    if (!r.ok) throw new Error(r.error)
    expect(r.bands.high52w).toBe(110)
  })

  it('fails with fewer than 200 weekly closes (199 completed + the live week is enough, 198 is not)', () => {
    expect(computeGoldBands(inputs({ trend: series(199, () => 100, 100) })).ok).toBe(true)
    const r = computeGoldBands(inputs({ trend: series(198, () => 100, 100) }))
    expect(r).toMatchObject({ ok: false })
  })

  it('fails when d is outside -40% .. +120%', () => {
    expect(computeGoldBands(inputs({ trendPrice: 250, fundPrice: 50 })).ok).toBe(false)
    expect(computeGoldBands(inputs({ trendPrice: 55, fundPrice: 11 })).ok).toBe(false)
    expect(computeGoldBands(inputs({ trendPrice: 200, fundPrice: 40 })).ok).toBe(true)
  })

  it('fails when the ratio is outside 1.23 .. 5.22', () => {
    expect(computeGoldBands(inputs({ nifty: 9_000 * 1.2 })).ok).toBe(false)
    expect(computeGoldBands(inputs({ nifty: 9_000 * 5.3 })).ok).toBe(false)
    expect(computeGoldBands(inputs({ nifty: 9_000 * 5.2 })).ok).toBe(true)
  })

  it('fails when either fund price is more than 3 trading days old', () => {
    const old = '2026-11-25T10:00:00Z'   // Wed; Thu, Fri, Mon = 3 days
    expect(computeGoldBands(inputs({ trend: series(260, () => 100, 100, old) })).ok).toBe(true)
    expect(computeGoldBands(inputs({ trend: series(260, () => 100, 100, '2026-11-24T10:00:00Z') })).ok).toBe(false)
    expect(computeGoldBands(inputs({ fund: series(30, () => 20, 20, '2026-11-24T10:00:00Z') })).ok).toBe(false)
  })

  it('fails when GOLDCASE is more than 0.5% out of line with GOLDBEES against the last four weeks', () => {
    expect(computeGoldBands(inputs({ fundPrice: 20.09 })).ok).toBe(true)     // +0.45%
    expect(computeGoldBands(inputs({ fundPrice: 20.11 })).ok).toBe(false)    // +0.55%
    expect(computeGoldBands(inputs({ fundPrice: 19.89 })).ok).toBe(false)    // -0.55%
  })

  it('fails when the funds share fewer than four weekly closes', () => {
    expect(computeGoldBands(inputs({ fund: series(3, () => 20, 20) })).ok).toBe(false)
  })

  it('uses the median of the last four weeks, so one odd week does not move the reference', () => {
    const odd = series(30, i => (i === 29 ? 25 : 20), 20)
    expect(computeGoldBands(inputs({ fund: odd })).ok).toBe(true)
  })
})

describe('goldSignal', () => {
  it('splits at 2.4 and 3.7', () => {
    expect(goldSignal(2.39)).toBe('WAIT')
    expect(goldSignal(2.4)).toBe('ADD_SLOWLY')
    expect(goldSignal(3.69)).toBe('ADD_SLOWLY')
    expect(goldSignal(3.7)).toBe('ADD_AGGRESSIVELY')
  })
})

describe('goldZone', () => {
  it('BUY includes both ends; MID runs to the trim price', () => {
    expect(goldZone(19.19, 19.2, 21, 30)).toBe('DEEP_VALUE')
    expect(goldZone(19.2, 19.2, 21, 30)).toBe('BUY')
    expect(goldZone(21, 19.2, 21, 30)).toBe('BUY')
    expect(goldZone(21.01, 19.2, 21, 30)).toBe('MID')
    expect(goldZone(30, 19.2, 21, 30)).toBe('MID')
    expect(goldZone(30.01, 19.2, 21, 30)).toBe('TRIM')
  })
})

describe('goldStoredState', () => {
  const stored = { index_level: 26_100, gold_per_gram: 9_000, trend_cmp: 96, trend_ma200w: 82, trend_high_52w: 101.8 }
  it('derives ratio, signal, d and the pullback from the stored inputs', () => {
    const s = goldStoredState(stored)!
    expect(s.ratio).toBeCloseTo(2.9, 10)
    expect(s.signal).toBe('ADD_SLOWLY')
    expect(s.d).toBeCloseTo(96 / 82 - 1, 10)
    expect(s.pullback).toBeCloseTo(96 / 101.8 - 1, 10)
    expect(s.midPath).toBe(false)
  })
  it('opens the MID path at a pullback of 8% (>= is the edge) or a ratio of 3.9', () => {
    expect(goldStoredState({ ...stored, trend_cmp: 0.92 * 101.8 })!.midPath).toBe(true)
    expect(goldStoredState({ ...stored, trend_cmp: 0.92 * 101.8 + 0.01 })!.midPath).toBe(false)
    expect(goldStoredState({ ...stored, index_level: 9_000 * 3.9 })!.midPath).toBe(true)
    expect(goldStoredState({ ...stored, index_level: 9_000 * 3.89 })!.midPath).toBe(false)
  })
  it('is null when a gold input is missing', () => {
    expect(goldStoredState({ ...stored, trend_ma200w: null })).toBeNull()
    expect(goldStoredState({ ...stored, gold_per_gram: 0 })).toBeNull()
  })
})

describe('goldConviction', () => {
  const c = (z: Parameters<typeof goldConviction>[0], s: Parameters<typeof goldConviction>[1], mid = false) => goldConviction(z, s, mid, 19.2, 21)
  it('DEEP_VALUE: 5 cubic / 4 quadratic / 3 equal, spread 10% / 7% / 5% below CMP', () => {
    expect(c('DEEP_VALUE', 'ADD_AGGRESSIVELY')).toMatchObject({ trancheCount: 5, weightMode: 'cubic', deepExtension: 0.1 })
    expect(c('DEEP_VALUE', 'ADD_SLOWLY')).toMatchObject({ trancheCount: 4, weightMode: 'quadratic', deepExtension: 0.07 })
    expect(c('DEEP_VALUE', 'WAIT')).toMatchObject({ trancheCount: 3, weightMode: 'equal', deepExtension: 0.05 })
  })
  it('BUY: 4 quadratic / 3 equal up to CMP, 2 equal up to the middle of the band when waiting', () => {
    expect(c('BUY', 'ADD_AGGRESSIVELY')).toMatchObject({ trancheCount: 4, weightMode: 'quadratic', ceilingOverride: null })
    expect(c('BUY', 'ADD_SLOWLY')).toMatchObject({ trancheCount: 3, weightMode: 'equal', ceilingOverride: null })
    expect(c('BUY', 'WAIT')).toMatchObject({ trancheCount: 2, weightMode: 'equal', ceilingOverride: 20.1 })
  })
  it('MID is blocked without the buy path and 2 equal around CMP with it, whatever the signal', () => {
    expect(c('MID', 'ADD_AGGRESSIVELY').trancheCount).toBe(0)
    expect(c('MID', 'WAIT', true)).toMatchObject({ trancheCount: 2, weightMode: 'equal', aroundCmp: true })
  })
  it('TRIM is always blocked, a pullback does not override', () => {
    expect(c('TRIM', 'ADD_AGGRESSIVELY', true).trancheCount).toBe(0)
  })
})

describe('tradingDaysSince', () => {
  it('counts weekdays after the priced day up to today, in IST', () => {
    expect(tradingDaysSince(new Date('2026-11-27T10:00:00Z'), new Date('2026-11-30T05:00:00Z'))).toBe(1)   // Fri -> Mon
    expect(tradingDaysSince(new Date('2026-11-30T10:00:00Z'), new Date('2026-11-30T11:00:00Z'))).toBe(0)
    expect(tradingDaysSince(new Date('2026-11-25T10:00:00Z'), new Date('2026-11-30T11:00:00Z'))).toBe(3)   // Thu, Fri, Mon
  })
})
