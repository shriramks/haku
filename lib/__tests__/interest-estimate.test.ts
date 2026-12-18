import { describe, it, expect } from 'vitest'
import { estimateInterest, PPF_RATES, EPF_RATES, type InterestFlow } from '../interest-estimate'

const dep = (trade_date: string, delta: number): InterestFlow => ({ trade_date, delta, interest: false })
const int = (trade_date: string, delta: number): InterestFlow => ({ trade_date, delta, interest: true })

describe('estimateInterest', () => {
  const base = [dep('2024-04-05', 90000), int('2025-03-31', 10000)]   // 100000 at the latest interest row

  it('no interest row: nothing to start from', () => {
    expect(estimateInterest([dep('2024-04-05', 90000)], PPF_RATES, '2026-09-30')).toBeNull()
    expect(estimateInterest([], PPF_RATES, '2026-09-30')).toBeNull()
  })

  it('nothing earned on the day of the row or before it', () => {
    expect(estimateInterest(base, PPF_RATES, '2025-03-31')).toBeNull()
    expect(estimateInterest(base, PPF_RATES, '2025-01-01')).toBeNull()
  })

  it('daily accrual at the rate in force: 183 days of 7.1% on 100000', () => {
    const e = estimateInterest(base, PPF_RATES, '2025-09-30')!
    expect(e.since).toBe('2025-03-31')
    expect(e.amount).toBeCloseTo(100000 * 0.071 * 183 / 365, 6)
  })

  it('compounds on 31 March: a year credits 7100, the next month earns on 107100', () => {
    expect(estimateInterest(base, PPF_RATES, '2026-03-31')!.amount).toBeCloseTo(7100, 6)
    expect(estimateInterest(base, PPF_RATES, '2026-04-30')!.amount).toBeCloseTo(7100 + 107100 * 0.071 * 30 / 365, 6)
  })

  it('a deposit after the row earns from its own date', () => {
    const e = estimateInterest([...base, dep('2025-10-01', 50000)], PPF_RATES, '2025-12-30')!
    expect(e.amount).toBeCloseTo(100000 * 0.071 * 183 / 365 + 150000 * 0.071 * 91 / 365, 6)
  })

  it('a withdrawal lowers the base; a row dated after today is ignored', () => {
    const e = estimateInterest([...base, dep('2025-06-01', -40000), dep('2026-01-01', 99999)], PPF_RATES, '2025-09-30')!
    expect(e.amount).toBeCloseTo(100000 * 0.071 * 61 / 365 + 60000 * 0.071 * 122 / 365, 6)
  })

  it('a rate change splits the period at its effective date', () => {
    const steps = [{ from: '2020-04-01', rate: 7 }, { from: '2025-07-01', rate: 8 }]
    const e = estimateInterest(base, steps, '2025-09-30')!
    expect(e.amount).toBeCloseTo(100000 * (0.07 * 91 + 0.08 * 92) / 365, 6)
  })

  it('the latest interest row is the start; an older one is already in the balance', () => {
    const flows = [dep('2023-04-05', 90000), int('2024-03-31', 6000), int('2025-03-31', 7000)]
    expect(estimateInterest(flows, EPF_RATES, '2025-09-30')!.since).toBe('2025-03-31')
    expect(estimateInterest(flows, EPF_RATES, '2025-09-30')!.amount).toBeCloseTo(103000 * 0.0825 * 183 / 365, 6)
  })

  it('a mid-year interest row (transfer claim) joins the balance from its date and starts nothing', () => {
    const e = estimateInterest([...base, int('2025-09-11', 1000)], PPF_RATES, '2025-12-30')!
    expect(e.since).toBe('2025-03-31')
    expect(e.amount).toBeCloseTo(100000 * 0.071 * 163 / 365 + 101000 * 0.071 * 111 / 365, 6)
  })

  it('only mid-year interest rows: no year-end credit to start from', () => {
    expect(estimateInterest([dep('2024-04-05', 90000), int('2025-09-11', 1000)], PPF_RATES, '2025-12-30')).toBeNull()
  })

  it('a year-end row dated after today (or mis-dated) is not the start', () => {
    const e = estimateInterest([...base, int('2026-03-31', 7000)], PPF_RATES, '2025-09-30')!
    expect(e.since).toBe('2025-03-31')
    expect(e.amount).toBeCloseTo(100000 * 0.071 * 183 / 365, 6)
  })
})
