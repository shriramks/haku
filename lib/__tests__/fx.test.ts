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
  it('returns [] for a malformed response', () => {
    expect(parseYahooFxHistory({})).toEqual([])
  })
})
