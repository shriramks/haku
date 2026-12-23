import { describe, it, expect, vi } from 'vitest'
import { resolvePriceDay, dayMove, priceOn, closesThrough, type Bar, type DayCloses } from '../price-day'
import { parseYahooDailyCloses, goldCloses, fetchDailyCloses } from '../market-data'

// Dec 2026: Fri 18, Mon 21, Tue 22, Wed 23. Fri 25 is a holiday.
const bars = (...days: string[]): Bar[] => days.map((d, i) => [`2026-12-${d}`, 100 + i])
const market = (on: string, ...days: string[]): DayCloses => ({ on: `2026-12-${on}`, bars: bars(...days) })
const wed = '2026-12-23'
const nifty = market('23', '17', '18', '21', '22')

describe('resolvePriceDay', () => {
  it('everything in: the previous session, not dated', () => {
    expect(resolvePriceDay(wed, nifty, { AAA: '2026-12-22', f1: '2026-12-22' }))
      .toEqual({ date: '2026-12-22', prev: '2026-12-21', behind: null, stuck: {} })
  })

  it('one fund not out yet: the whole screen stays on the day it has, and says so', () => {
    expect(resolvePriceDay(wed, nifty, { AAA: '2026-12-22', ppfas: '2026-12-21' }))
      .toEqual({ date: '2026-12-21', prev: '2026-12-18', behind: '2026-12-21', stuck: {} })
  })

  it('today is never shown, though some holdings already have it', () => {
    const day = resolvePriceDay(wed, market('23', '21', '22', '23'), { AAA: '2026-12-23' })
    expect(day).toMatchObject({ date: '2026-12-22', behind: null })
  })

  it('not tapped since yesterday: the older day, dated', () => {
    expect(resolvePriceDay(wed, market('22', '18', '21'), { AAA: '2026-12-21' })).toMatchObject({ date: '2026-12-21', behind: '2026-12-21' })
  })

  it('a weekend and a holiday count as the last session', () => {
    // Saturday 26, tapped that day: Friday was a holiday, so Thursday is the previous session.
    expect(resolvePriceDay('2026-12-26', market('26', '23', '24'), { AAA: '2026-12-24' })).toMatchObject({ date: '2026-12-24', behind: null })
    // A liquid fund's weekend NAV does not move the day.
    expect(resolvePriceDay('2026-12-21', market('21', '17', '18'), { AAA: '2026-12-18', liquid: '2026-12-20' })).toMatchObject({ date: '2026-12-18', behind: null })
  })

  it('a holding more than three sessions behind stops holding the screen back', () => {
    const long = market('23', '15', '16', '17', '18', '21', '22')
    expect(resolvePriceDay(wed, long, { AAA: '2026-12-22', dead: '2026-12-16' }))
      .toMatchObject({ date: '2026-12-22', stuck: { dead: '2026-12-16' } })
    expect(resolvePriceDay(wed, long, { AAA: '2026-12-22', late: '2026-12-17' })).toMatchObject({ date: '2026-12-17', stuck: {} })
  })

  it('nothing to go on before the market closes are saved', () => {
    expect(resolvePriceDay(wed, null, { AAA: '2026-12-22' })).toBeNull()
  })
})

describe('closesThrough / priceOn', () => {
  it('an overseas market shut on an Indian trading day does not hold the screen back', () => {
    const us: DayCloses = { on: wed, bars: bars('18', '21') }
    expect(closesThrough(us, false)).toBe('2026-12-21')
    expect(closesThrough(us, true)).toBe('2026-12-22')
  })

  it('takes the latest price on or before the day', () => {
    expect(priceOn(bars('18', '21'), '2026-12-20')).toBe(100)
    expect(priceOn(bars('18', '21'), '2026-12-17')).toBeNull()
  })
})

describe('dayMove', () => {
  const day = { date: '2026-12-22', prev: '2026-12-21' }
  const trade = (trade_date: string, trade_type: 'buy' | 'sell', units: number, price: number) =>
    ({ trade_date, trade_type, units, amount: units * price })
  const held = trade('2026-01-05', 'buy', 10, 50)

  it('held throughout: units × the change', () => {
    expect(dayMove([held], day, 110, 100)).toEqual({ gain: 100, base: 1000 })
  })

  it('bought on the day counts from the price paid, not the previous close', () => {
    expect(dayMove([held, trade('2026-12-22', 'buy', 5, 108)], day, 110, 100)).toEqual({ gain: 100 + 10, base: 1000 + 540 })
    expect(dayMove([trade('2026-12-22', 'buy', 5, 108)], day, 110, null)).toEqual({ gain: 10, base: 540 })
  })

  it('sold on the day, partly or wholly, counts up to the sale price', () => {
    expect(dayMove([held, trade('2026-12-22', 'sell', 4, 105)], day, 110, 100)).toEqual({ gain: 60 + 20, base: 1000 })
    expect(dayMove([held, trade('2026-12-22', 'sell', 10, 105)], day, null, 100)).toEqual({ gain: 50, base: 1000 })
  })

  it('a trade after the day is not in it', () => {
    expect(dayMove([held, trade('2026-12-23', 'buy', 5, 120)], day, 110, 100)).toEqual({ gain: 100, base: 1000 })
    expect(dayMove([trade('2026-12-23', 'buy', 5, 120)], day, 110, 100)).toBeNull()
  })

  it('is nothing without a price it needs', () => {
    expect(dayMove([held], day, 110, null)).toBeNull()
  })
})

describe('parseYahooDailyCloses', () => {
  // 15:15 IST, the start of NSE's last hourly bar.
  const at = (day: string) => Date.parse(`2026-12-${day}T09:45:00Z`) / 1000
  const chart = (days: string[], closes: (number | null)[], end = at('23') + 6 * 3600) => ({ chart: { result: [{
    meta: { exchangeTimezoneName: 'Asia/Kolkata', currentTradingPeriod: { regular: { start: at('23'), end } } },
    timestamp: days.map(at), indicators: { quote: [{ close: closes }] },
  }] } })

  it('keeps completed days only, skipping blanks', () => {
    const now = new Date('2026-12-23T06:00:00Z')
    expect(parseYahooDailyCloses(chart(['18', '21', '22', '23'], [1, null, 3, 4]), now))
      .toEqual({ on: wed, bars: [['2026-12-18', 1], ['2026-12-22', 3]] })
  })

  /** A chart of hourly bars, each given as [ISO time, close]. */
  const hourly = (bars: [string, number | null][], meta: object = {}) => ({ chart: { result: [{
    meta: { exchangeTimezoneName: 'Asia/Kolkata', ...meta },
    timestamp: bars.map(([t]) => Date.parse(t) / 1000), indicators: { quote: [{ close: bars.map(([, c]) => c) }] },
  }] } })
  const ist = (day: string, time: string) => `2026-12-${day}T${time}:00+05:30`
  const now = new Date(ist('23', '11:00'))
  const barsOf = (json: unknown) => parseYahooDailyCloses(json, now)?.bars ?? []

  it('takes each day’s last hourly price, whatever order the bars come in', () => {
    const day: [string, number][] = [[ist('22', '09:15'), 1], [ist('22', '15:15'), 7], [ist('22', '14:15'), 2], [ist('21', '15:15'), 5]]
    expect(barsOf(hourly(day))).toEqual([['2026-12-21', 5], ['2026-12-22', 7]])
  })

  it('takes the last priced bar when the newest is blank', () => {
    expect(barsOf(hourly([[ist('22', '15:15'), 7], [ist('22', '15:29'), null]]))).toEqual([['2026-12-22', 7]])
  })

  it('an NSE day that stops before the last hour has no close', () => {
    const cut = hourly([[ist('21', '15:15'), 5], [ist('22', '13:15'), 6], [ist('22', '14:15'), 7], [ist('22', '15:15'), null]])
    expect(barsOf(cut)).toEqual([['2026-12-21', 5]])
  })

  it('the Nifty keeps every day it has, being the trading calendar', () => {
    expect(barsOf(hourly([[ist('22', '11:15'), 7]], { instrumentType: 'INDEX' }))).toEqual([['2026-12-22', 7]])
  })

  it('a day can end early elsewhere (a US half day)', () => {
    const half = hourly([['2026-12-22T17:30:00Z', 9]], { exchangeTimezoneName: 'America/New_York' })
    expect(barsOf(half)).toEqual([['2026-12-22', 9]])
  })

  it('leaves out an overseas session still trading', () => {
    const us = { chart: { result: [{
      meta: { exchangeTimezoneName: 'America/New_York', currentTradingPeriod: { regular: { start: Date.parse('2026-12-22T14:30:00Z') / 1000, end: Date.parse('2026-12-22T21:00:00Z') / 1000 } } },
      timestamp: [Date.parse('2026-12-21T14:30:00Z') / 1000, Date.parse('2026-12-22T14:30:00Z') / 1000],
      indicators: { quote: [{ close: [1, 2] }] },
    }] } }
    // 01:00 IST on the 23rd: New York is still in the 22nd's session.
    expect(parseYahooDailyCloses(us, new Date('2026-12-22T19:30:00Z'))!.bars).toEqual([['2026-12-21', 1]])
  })

  it('is null when there is nothing', () => {
    expect(parseYahooDailyCloses({}, new Date())).toBeNull()
  })
})

describe('goldCloses', () => {
  it('prices each COMEX day at that day’s rate, or the latest before it', () => {
    const out = goldCloses({ on: wed, bars: [['2026-12-21', 31.1035], ['2026-12-22', 62.207]] }, { on: wed, bars: [['2026-12-21', 80]] })
    expect(out.bars.map(([d, p]) => [d, Math.round(p)])).toEqual([['2026-12-21', 80], ['2026-12-22', 160]])
  })
})

describe('fetchDailyCloses', () => {
  it('asks for hourly bars: Yahoo’s daily ones have holes on recent days', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: false })
    vi.stubGlobal('fetch', fetch)
    await fetchDailyCloses('TCS.NS')
    expect(fetch.mock.calls[0][0]).toContain('/TCS.NS?range=1mo&interval=60m')
    vi.unstubAllGlobals()
  })
})
