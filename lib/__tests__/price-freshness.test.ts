import { describe, it, expect } from 'vitest'
import { istDay, shortDate } from '../price-freshness'

describe('istDay', () => {
  it('gives the IST calendar day, which can be a day ahead of UTC', () => {
    expect(istDay('2026-09-26T10:12:00Z')).toBe('2026-09-26')
    expect(istDay('2026-09-25T20:00:00Z')).toBe('2026-09-26') // 01:30 IST next day
    expect(istDay('2026-09-25T18:29:00Z')).toBe('2026-09-25') // 23:59 IST
  })

  it('is null when the timestamp does not parse', () => {
    expect(istDay('nope')).toBeNull()
  })
})

describe('shortDate', () => {
  it('formats as "24 Sep" with no zero padding', () => {
    expect(shortDate('2026-09-24')).toBe('24 Sep')
    expect(shortDate('2026-01-05')).toBe('5 Jan')
    expect(shortDate('2025-12-31')).toBe('31 Dec')
  })
})
