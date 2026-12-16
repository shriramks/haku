import { describe, it, expect } from 'vitest'
import { parseYahooFxHistory } from '../fx'

describe('parseYahooFxHistory', () => {
  it('maps timestamps to dates, skips null closes, sorts', () => {
    const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 1000
    const json = { chart: { result: [{
      timestamp: [day('2026-10-06'), day('2026-10-05'), day('2026-10-07')],
      indicators: { quote: [{ close: [83.2, 83.1, null] }] },
    }] } }
    expect(parseYahooFxHistory(json)).toEqual([
      { rate_date: '2026-10-05', rate: 83.1 },
      { rate_date: '2026-10-06', rate: 83.2 },
    ])
  })
  it('dates a summer bar, stamped 23:00 UTC the day before, by London time', () => {
    const json = { chart: { result: [{
      meta: { exchangeTimezoneName: 'Europe/London' },
      timestamp: [Date.parse('2026-06-07T23:00:00Z') / 1000],
      indicators: { quote: [{ close: [95] }] },
    }] } }
    expect(parseYahooFxHistory(json)).toEqual([{ rate_date: '2026-06-08', rate: 95 }])
  })
  it('returns [] for a malformed response', () => {
    expect(parseYahooFxHistory({})).toEqual([])
  })
})
