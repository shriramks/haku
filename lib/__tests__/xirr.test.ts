import { describe, it, expect, afterEach, vi } from 'vitest'
import { xirr, computePPFBalance, computeEPFBalance, stockXirr, portfolioXirr, epfXirr, mfXirr, sgbXirr, ppfXirr } from '../xirr'

function d(s: string): Date { return new Date(s) }

// ── Minimal record builders ────────────────────────────────────────────────────

function dep(date: string, amount: number) {
  return { trade_date: date, trade_type: 'deposit' as const, amount }
}
function withdrawal(date: string, amount: number) {
  return { trade_date: date, trade_type: 'withdrawal' as const, amount }
}
function stockBuy(date: string, amount: number) {
  return { trade_date: date, trade_type: 'buy' as const, amount }
}
function stockSell(date: string, amount: number) {
  return { trade_date: date, trade_type: 'sell' as const, amount }
}

// ── xirr solver ───────────────────────────────────────────────────────────────

describe('xirr solver', () => {
  it('returns null for fewer than 2 cashflows', () => {
    expect(xirr([])).toBeNull()
    expect(xirr([{ date: d('2023-01-01'), amount: -100 }])).toBeNull()
  })

  it('computes ~10% for a simple one-year investment', () => {
    const result = xirr([
      { date: d('2023-01-01'), amount: -10000 },
      { date: d('2024-01-01'), amount: 11000 },
    ])
    expect(result).not.toBeNull()
    expect(result!).toBeCloseTo(0.10, 3)
  })

  it('returns ~0 for break-even (same amount in and out, one year apart)', () => {
    const result = xirr([
      { date: d('2023-01-01'), amount: -10000 },
      { date: d('2024-01-01'), amount: 10000 },
    ])
    expect(result).not.toBeNull()
    expect(result!).toBeCloseTo(0, 3)
  })

  it('handles multiple cashflows (buy, interim inflow, terminal sale)', () => {
    // Invest 10000, receive 500 at 6 months, sell at 12000 a year later
    const result = xirr([
      { date: d('2022-01-01'), amount: -10000 },
      { date: d('2022-07-01'), amount: 500 },
      { date: d('2023-01-01'), amount: 12000 },
    ])
    expect(result).not.toBeNull()
    expect(result!).toBeGreaterThan(0.20)
  })

  it('produces a negative rate for a loss', () => {
    const result = xirr([
      { date: d('2023-01-01'), amount: -10000 },
      { date: d('2024-01-01'), amount: 8000 },
    ])
    expect(result).not.toBeNull()
    expect(result!).toBeCloseTo(-0.20, 3)
  })
})

// ── computePPFBalance ─────────────────────────────────────────────────────────
// A plain sum of stored rows; the estimate since the latest interest row is added elsewhere (interest-estimate.ts).

describe('computePPFBalance', () => {
  const ppfInterest = (date: string, amount: number) => ({ trade_date: date, trade_type: 'interest' as const, amount })

  it('returns 0 for empty transactions', () => {
    expect(computePPFBalance([])).toBe(0)
  })

  it('deposits alone sum to exactly the deposited amount — no interest is invented', () => {
    expect(computePPFBalance([dep('2016-02-11', 100000), dep('2020-04-01', 150000)])).toBe(250000)
  })

  it('adds interest rows and subtracts withdrawals', () => {
    expect(computePPFBalance([
      dep('2020-01-01', 200000),
      ppfInterest('2020-03-31', 14200),
      withdrawal('2021-01-03', 50000),
    ])).toBe(164200)
  })
})

// ── stockXirr ─────────────────────────────────────────────────────────────────

describe('stockXirr', () => {
  it('computes ~10% for a simple one-year stock holding', () => {
    const result = stockXirr([stockBuy('2023-01-01', 100000)], 110000, d('2024-01-01'))
    expect(result).not.toBeNull()
    expect(result!).toBeCloseTo(0.10, 2)
  })

  it('returns null when currentValue is 0 and no sells (no positive flows)', () => {
    expect(stockXirr([stockBuy('2023-01-01', 100000)], 0, d('2024-01-01'))).toBeNull()
  })

  it('returns ~0 for break-even position', () => {
    const result = stockXirr([stockBuy('2023-01-01', 100000)], 100000, d('2024-01-01'))
    expect(result).not.toBeNull()
    expect(result!).toBeCloseTo(0, 2)
  })

  it('produces negative XIRR for a loss', () => {
    const result = stockXirr([stockBuy('2023-01-01', 100000)], 85000, d('2024-01-01'))
    expect(result).not.toBeNull()
    expect(result!).toBeLessThan(0)
  })

  it('handles partial sell: sell proceeds + remaining value → valid XIRR', () => {
    // Buy 100000, sell 60000 at 6 months, remaining worth 60000 at 1 year → profitable
    const result = stockXirr(
      [stockBuy('2023-01-01', 100000), stockSell('2023-07-01', 60000)],
      60000,
      d('2024-01-01')
    )
    expect(result).not.toBeNull()
    expect(result!).toBeGreaterThan(0.20) // ~27% from the math
  })

  it('handles multiple buys (averaging in)', () => {
    const result = stockXirr(
      [stockBuy('2023-01-01', 50000), stockBuy('2023-07-01', 50000)],
      120000,
      d('2024-01-01')
    )
    expect(result).not.toBeNull()
    expect(result!).toBeGreaterThan(0) // profitable overall
  })
})

// ── portfolioXirr ─────────────────────────────────────────────────────────────

describe('portfolioXirr', () => {
  it('returns null for zero investments with zero terminal value', () => {
    expect(portfolioXirr([], [], [], [], [], 0, d('2024-01-01'))).toBeNull()
  })

  it('matches stockXirr for a stock-only portfolio', () => {
    const stocks = [stockBuy('2023-01-01', 100000)]
    const asOf   = d('2024-01-01')
    const pXirr  = portfolioXirr(stocks, [], [], [], [], 110000, asOf)
    const sXirr  = stockXirr(stocks, 110000, asOf)
    expect(pXirr).not.toBeNull()
    expect(pXirr!).toBeCloseTo(sXirr!, 6)
  })

  it('blended XIRR lies between per-asset XIRRs for two assets at same horizon', () => {
    // Stocks: 100000 → 110000 (~10% pa), MF: 100000 → 108000 (~8% pa)
    // Blended total: 200000 → 218000 (~9% pa)
    const stocks = [stockBuy('2023-01-01', 100000)]
    const mfs    = [{ trade_date: '2023-01-01', trade_type: 'buy' as const, amount: 100000 }]
    const asOf   = d('2024-01-01')
    const result = portfolioXirr(stocks, mfs, [], [], [], 218000, asOf)
    expect(result).not.toBeNull()
    expect(result!).toBeCloseTo(0.09, 2)
  })

  it('PPF deposit at 7.1% rate yields ~7.1% XIRR over one year', () => {
    const ppf    = [dep('2023-01-01', 50000)]
    const asOf   = d('2024-01-01')
    const result = portfolioXirr([], [], [], ppf, [], 50000 * 1.071, asOf)
    expect(result).not.toBeNull()
    expect(result!).toBeCloseTo(0.071, 3)
  })

  it('gold purchase: buy negative, current value positive', () => {
    const sgb  = [{ trade_date: '2023-01-01', trade_type: 'buy' as const, amount: 80000 }]
    const asOf = d('2024-01-01')
    const result = portfolioXirr([], [], sgb, [], [], 88000, asOf)
    expect(result).not.toBeNull()
    expect(result!).toBeCloseTo(0.10, 2)
  })

  it('returns null when all cashflows are outflows (no sells and zero terminal)', () => {
    const stocks = [stockBuy('2023-01-01', 100000)]
    expect(portfolioXirr(stocks, [], [], [], [], 0, d('2024-01-01'))).toBeNull()
  })
})

// ── epfXirr ───────────────────────────────────────────────────────────────────
// Deposits are the only outflows; interest rows are not cashflows — they are
// already inside the terminal balance.

describe('epfXirr', () => {
  const interest = (date: string, amount: number) => ({ trade_date: date, trade_type: 'interest' as const, amount })

  it('one deposit growing 8% over a year is ~8%', () => {
    const r = epfXirr([dep('2025-01-01', 100_000)], 108_000, d('2026-01-01'))
    expect(r).toBeCloseTo(0.08, 2)
  })

  it('interest rows do not count as outflows — only the terminal balance carries them', () => {
    const withInterest = epfXirr([dep('2025-01-01', 100_000), interest('2025-12-31', 8_000)], 108_000, d('2026-01-01'))
    const without      = epfXirr([dep('2025-01-01', 100_000)], 108_000, d('2026-01-01'))
    expect(withInterest).toBeCloseTo(without!, 10)
  })

  it('a balance missing not-yet-credited interest understates the return', () => {
    const deposits = [dep('2025-04-01', 100_000)]
    const credited = epfXirr(deposits, 100_000, d('2025-10-01'))          // no interest credited yet
    const accrued  = epfXirr(deposits, 100_000 * 1.0413, d('2025-10-01')) // ~6 months at ~8.25%
    expect(credited).toBeCloseTo(0, 2)
    expect(accrued!).toBeGreaterThan(0.08)
  })

  it('returns null with no deposits', () => {
    expect(epfXirr([interest('2025-03-31', 5_000)], 5_000, d('2026-01-01'))).toBeNull()
  })
})

// ── solver edge cases ─────────────────────────────────────────────────────────

describe('xirr solver — edge cases', () => {
  it('does not depend on the order the cash flows are given in', () => {
    const flows = [
      { date: d('2023-01-01'), amount: -1000 },
      { date: d('2023-07-01'), amount: -500 },
      { date: d('2024-01-01'), amount: 1700 },
    ]
    expect(xirr([...flows].reverse())).toBeCloseTo(xirr(flows)!, 10)
  })

  it('finds a high return (doubling in a year is ~100%)', () => {
    const r = xirr([{ date: d('2023-01-01'), amount: -1000 }, { date: d('2024-01-01'), amount: 2000 }])
    expect(r).toBeCloseTo(1.0, 1)
  })

  it('finds a loss (losing 40% in a year is ~-40%)', () => {
    const r = xirr([{ date: d('2023-01-01'), amount: -1000 }, { date: d('2024-01-01'), amount: 600 }])
    expect(r).toBeCloseTo(-0.40, 2)
  })

  it('finds a deep loss (losing three quarters in a year is ~-75%)', () => {
    const r = xirr([{ date: d('2023-01-01'), amount: -1000 }, { date: d('2024-01-01'), amount: 250 }])
    expect(r).toBeCloseTo(-0.75, 3)
  })

  it('finds a near-total loss (keeping 2% in a year is ~-98%)', () => {
    const r = xirr([{ date: d('2023-01-01'), amount: -1000 }, { date: d('2024-01-01'), amount: 20 }])
    expect(r).toBeCloseTo(-0.98, 2)
  })

  it('a two-year hold compounds: 21% over two years is ~10% a year', () => {
    const r = xirr([{ date: d('2022-01-01'), amount: -1000 }, { date: d('2024-01-01'), amount: 1210 }])
    expect(r).toBeCloseTo(0.10, 2)
  })

  it('returns null when every cash flow falls on the same day', () => {
    expect(xirr([{ date: d('2023-01-01'), amount: -1000 }, { date: d('2023-01-01'), amount: 1100 }])).toBeNull()
  })
})

// ── mfXirr / sgbXirr ──────────────────────────────────────────────────────────
// These read the clock for the terminal date, so pin it.

describe('mfXirr / sgbXirr', () => {
  afterEach(() => { vi.useRealTimers() })
  const pin = (iso: string) => { vi.useFakeTimers(); vi.setSystemTime(d(iso)) }

  it('mfXirr: one purchase growing 10% over a year is ~10%', () => {
    pin('2024-01-01')
    expect(mfXirr([stockBuy('2023-01-01', 100_000)], 110_000)).toBeCloseTo(0.10, 2)
  })

  it('mfXirr: a redemption is an inflow, the remaining value is the terminal flow', () => {
    pin('2024-01-01')
    const r = mfXirr([stockBuy('2023-01-01', 100_000), stockSell('2023-07-01', 55_000)], 55_000)
    expect(r).not.toBeNull()
    expect(r!).toBeGreaterThan(0.05)
  })

  it('mfXirr: SIPs weight each instalment by how long it was held', () => {
    pin('2024-01-01')
    const sips = [stockBuy('2023-01-01', 10_000), stockBuy('2023-07-01', 10_000)]
    // 20,000 in, 22,000 out: the later instalment was held half as long, so the rate is above 10%.
    expect(mfXirr(sips, 22_000)!).toBeGreaterThan(0.10)
  })

  it('mfXirr: null with a single purchase and nothing left (no inflow)', () => {
    pin('2024-01-01')
    expect(mfXirr([stockBuy('2023-01-01', 100_000)], 0)).toBeNull()
  })

  it('sgbXirr: buy then current value, ~10%', () => {
    pin('2024-01-01')
    expect(sgbXirr([stockBuy('2023-01-01', 80_000)], 88_000)).toBeCloseTo(0.10, 2)
  })

  it('sgbXirr: a loss is negative', () => {
    pin('2024-01-01')
    expect(sgbXirr([stockBuy('2023-01-01', 80_000)], 72_000)!).toBeLessThan(0)
  })
})

// ── ppfXirr ───────────────────────────────────────────────────────────────────
// Interest rows are not cash flows; the balance carries them. Interest is credited once
// a year, so the figure sags until the row is entered and then jumps.

describe('ppfXirr', () => {
  afterEach(() => { vi.useRealTimers() })
  const pin = (iso: string) => { vi.useFakeTimers(); vi.setSystemTime(d(iso)) }
  const ppfInterest = (date: string, amount: number) => ({ trade_date: date, trade_type: 'interest' as const, amount })

  it('one deposit at 7.1% over a year is ~7.1%', () => {
    pin('2024-01-01')
    expect(ppfXirr([dep('2023-01-01', 50_000)], 50_000 * 1.071)).toBeCloseTo(0.071, 3)
  })

  it('interest rows are not outflows: with the same balance they change nothing', () => {
    pin('2024-01-01')
    const withRow = ppfXirr([dep('2023-01-01', 50_000), ppfInterest('2023-12-31', 3_550)], 53_550)
    const without = ppfXirr([dep('2023-01-01', 50_000)], 53_550)
    expect(withRow).toBeCloseTo(without!, 10)
  })

  it('a withdrawal is an inflow', () => {
    pin('2025-01-01')
    const r = ppfXirr([dep('2023-01-01', 100_000), withdrawal('2024-01-01', 20_000)], 90_000)
    expect(r).not.toBeNull()
    expect(r!).toBeGreaterThan(0.05)
  })

  it('before the yearly interest is entered the figure sags; entering it lifts it back', () => {
    const deposits = [dep('2023-04-01', 100_000)]
    pin('2024-03-30')
    const before = ppfXirr(deposits, computePPFBalance(deposits))
    const credited = [...deposits, ppfInterest('2024-03-31', 7_100)]
    pin('2024-04-01')
    const after = ppfXirr(credited, computePPFBalance(credited))
    expect(before!).toBeCloseTo(0, 2)
    expect(after!).toBeGreaterThan(0.06)
  })

  it('returns null with no deposits', () => {
    pin('2024-01-01')
    expect(ppfXirr([ppfInterest('2023-03-31', 5_000)], 5_000)).toBeNull()
  })
})

// ── computeEPFBalance ─────────────────────────────────────────────────────────

describe('computeEPFBalance', () => {
  it('is 0 for no rows', () => {
    expect(computeEPFBalance([])).toBe(0)
  })

  it('sums deposits and credited interest', () => {
    expect(computeEPFBalance([
      { trade_type: 'deposit', amount: 10_000 },
      { trade_type: 'deposit', amount: 10_000 },
      { trade_type: 'interest', amount: 1_650 },
    ])).toBe(21_650)
  })
})

describe('epfXirr — interest entered later', () => {
  it('entering the yearly interest lifts the figure', () => {
    const deposits = [dep('2025-04-01', 100_000)]
    const asOf = d('2026-03-30')
    const before = epfXirr(deposits, computeEPFBalance(deposits), asOf)
    const credited = [...deposits, { trade_date: '2026-03-31', trade_type: 'interest' as const, amount: 8_250 }]
    const after = epfXirr(credited, computeEPFBalance(credited), d('2026-04-01'))
    expect(before!).toBeCloseTo(0, 2)
    expect(after!).toBeGreaterThan(0.07)
  })
})
