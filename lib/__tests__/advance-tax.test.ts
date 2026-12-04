import { describe, it, expect } from 'vitest'
import {
  advanceTaxMilestones, computeInstalments, shouldSuppressInstalments, buildLiabilityAsOf,
  buildSchedule,
} from '../advance-tax'
import type { FiscalYear, Transaction, DividendTransaction } from '../types'
import type { AdvanceTaxPaid } from '../advance-tax'
import type { MFund, MFTransaction, SGBTransaction } from '../portfolio-types'

const FY: FiscalYear = {
  id: 'fy1', label: 'FY25-26', start_date: '2025-04-01', end_date: '2026-03-31',
  total_budget_inr: 0, carryover_inr: 0, equity_pct: 100, debt_pct: 0, gold_pct: 0,
}

// ── advanceTaxMilestones ───────────────────────────────────────────────────────

describe('advanceTaxMilestones', () => {
  it('Jun/Sep/Dec fall in the FY start year, Mar in the end year', () => {
    const m = advanceTaxMilestones(FY)
    expect(m.map(x => x.date)).toEqual(['2025-06-15', '2025-09-15', '2025-12-15', '2026-03-15', '2026-03-31'])
  })

  it('Jun/Sep/Dec carry a 3-month s.234C multiplier, 15 Mar 1, 31 Mar none', () => {
    const m = advanceTaxMilestones(FY)
    expect(m.map(x => x.monthsIfShort)).toEqual([3, 3, 3, 1, 0])
  })

  it('carries the s.211 cumulative percentages: 15/45/75/100%', () => {
    const m = advanceTaxMilestones(FY)
    expect(m.map(x => x.cumulativePct)).toEqual([0.15, 0.45, 0.75, 1.00, 1.00])
  })
})

// ── computeInstalments ─────────────────────────────────────────────────────────

const MILESTONES = advanceTaxMilestones(FY)

// Stand-in for the real #77 pipeline truncated to each milestone's date —
// the running cumulative tax liability at each checkpoint.
const LIABILITY_AT: Record<string, number> = {
  '2025-06-15': 5_000,
  '2025-09-15': 20_000,
  '2025-12-15': 20_000,
  '2026-03-15': 40_000,
}
// No gains after 15 Mar unless a test says so.
const liabilityAsOf = (date: string) => LIABILITY_AT[date === '2026-03-31' ? '2026-03-15' : date] ?? 0

describe('computeInstalments', () => {
  it('target is the s.211 cumulative percentage of the running liability at each date, not 100% of it', () => {
    const paid: AdvanceTaxPaid = { jun: 0, sep: 0, dec: 0, mar: 0, mar31: 0 }
    const results = computeInstalments(MILESTONES, liabilityAsOf, paid, '2026-03-15')
    // 15%*5,000=750, 45%*20,000=9,000, 75%*20,000=15,000, 100%*40,000=40,000
    expect(results.map(r => r.target)).toEqual([750, 9_000, 15_000, 40_000, 40_000])
  })

  it('shortfall = target - cumulativePaid, and 234C interest = 1%/month x shortfall x months-for-that-quarter', () => {
    // paid[key] is each quarter's own logged amount, not a running total —
    // computeInstalments accumulates them itself: cumPaid = 0, 5_000, 15_000.
    const paid: AdvanceTaxPaid = { jun: 0, sep: 5_000, dec: 10_000, mar: 0, mar31: 0 }
    const results = computeInstalments(MILESTONES, liabilityAsOf, paid, '2026-01-01')

    const [jun, sep, dec, mar] = results
    expect(jun.shortfall).toBe(750)                      // 750 - 0
    expect(jun.interest).toBeCloseTo(750 * 0.01 * 3)      // 22.5

    expect(sep.shortfall).toBe(4_000)                     // 9,000 - (0+5,000)
    expect(sep.interest).toBeCloseTo(4_000 * 0.01 * 3)    // 120

    // Dec's cumulative paid (0+5,000+10,000=15,000) exactly covers Dec's
    // 15,000 target, even though no single quarter's own field shows that —
    // the whole point of accumulating rather than reading dec's 10,000 alone.
    expect(dec.shortfall).toBe(0)                         // 15,000 - 15,000
    expect(dec.interest).toBe(0)

    // asOfToday (1 Jan) is before Mar's due date — not yet due.
    expect(mar.isPast).toBe(false)
    expect(mar.shortfall).toBe(0)
    expect(mar.interest).toBe(0)
  })

  it('a missed Jun instalment paid off together with Sep is logged entirely under sep, and still zeroes both shortfalls', () => {
    const paid: AdvanceTaxPaid = { jun: 0, sep: 9_000, dec: 0, mar: 0, mar31: 0 }
    const results = computeInstalments(MILESTONES, liabilityAsOf, paid, '2025-10-01')

    const [jun, sep] = results
    // Jun's own row is unaffected by a payment logged later, under sep — its
    // shortfall/interest reflect what was on record at Jun's own due date.
    expect(jun.shortfall).toBe(750)
    expect(jun.interest).toBeCloseTo(750 * 0.01 * 3)

    // Sep's cumulative paid (0+9,000=9,000) exactly covers Sep's own 9,000
    // target — the combined jun+sep catch-up, however it's split across the
    // two fields, nets out correctly as long as the total by Sep is right.
    expect(sep.shortfall).toBe(0)
    expect(sep.interest).toBe(0)
  })

  it('ownPaid is the raw per-milestone field, not the accumulated running total', () => {
    const paid: AdvanceTaxPaid = { jun: 0, sep: 5_000, dec: 10_000, mar: 0, mar31: 0 }
    const [jun, sep, dec] = computeInstalments(MILESTONES, liabilityAsOf, paid, '2026-01-01')
    expect(jun.ownPaid).toBe(0)
    expect(sep.ownPaid).toBe(5_000)     // matches `paid` here only because jun contributed 0
    expect(dec.ownPaid).toBe(10_000)    // diverges from `paid` (15,000, the cumulative field) below
    expect(dec.paid).toBe(15_000)
  })

  it('a milestone before its due date never accrues shortfall/interest even if underpaid', () => {
    const paid: AdvanceTaxPaid = { jun: 0, sep: 0, dec: 0, mar: 0, mar31: 0 }
    const results = computeInstalments(MILESTONES, liabilityAsOf, paid, '2025-05-01')
    for (const r of results) {
      expect(r.isPast).toBe(false)
      expect(r.shortfall).toBe(0)
      expect(r.interest).toBe(0)
    }
  })

  it('a later quarter\'s payment never retroactively erases an earlier quarter\'s shortfall', () => {
    const basePaid: AdvanceTaxPaid = { jun: 0, sep: 10_000, dec: 20_000, mar: 0, mar31: 0 }
    const withMarPaid: AdvanceTaxPaid = { ...basePaid, mar: 40_000 }

    const a = computeInstalments(MILESTONES, liabilityAsOf, basePaid, '2026-03-16')
    const b = computeInstalments(MILESTONES, liabilityAsOf, withMarPaid, '2026-03-16')

    // Jun/Sep/Dec results are identical regardless of what Mar's paid figure is.
    expect(b[0]).toEqual(a[0])
    expect(b[1]).toEqual(a[1])
    expect(b[2]).toEqual(a[2])
    // Only Mar itself changes. a's cumulative through mar is 0+10,000+20,000
    // = 30,000 against a 40,000 target — 10,000 short, not 40,000 (that would
    // be ignoring what jun+sep+dec already paid toward it).
    expect(b[3].shortfall).toBe(0)
    expect(a[3].shortfall).toBe(10_000)
  })

  it('overpaying does not go negative — shortfall floors at 0', () => {
    const paid: AdvanceTaxPaid = { jun: 50_000, sep: 0, dec: 0, mar: 0, mar31: 0 }
    const results = computeInstalments(MILESTONES, liabilityAsOf, paid, '2025-06-16')
    expect(results[0].shortfall).toBe(0)
    expect(results[0].interest).toBe(0)
  })
})

// ── shouldSuppressInstalments ───────────────────────────────────────────────────

describe('buildSchedule', () => {
  // targets 750 / 9,000 / 15,000 / 40,000 -> shares 750 / 8,250 / 6,000 / 25,000
  const NONE: AdvanceTaxPaid = { jun: 0, sep: 0, dec: 0, mar: 0, mar31: 0 }
  const run = (paid: Partial<AdvanceTaxPaid>, today: string, liability = liabilityAsOf) =>
    buildSchedule(computeInstalments(MILESTONES, liability, { ...NONE, ...paid }, today), today)
  const dues = (s: ReturnType<typeof run>) => s.rows.reduce((sum, r) => sum + (r.due ?? 0), 0)

  it('left is the year plus interest less paid, and the upcoming dues add up to it', () => {
    // jun paid in full, sep 1,250 short: interest 1,250 x 3% = 37.5
    const s = run({ jun: 750, sep: 7_000 }, '2025-11-12')
    expect(s.interest).toBeCloseTo(37.5)
    expect(s.paid).toBe(7_750)
    expect(s.left).toBeCloseTo(40_000 + 37.5 - 7_750)
    expect(dues(s)).toBeCloseTo(s.left)
    expect(s.rows.map(r => r.due === null)).toEqual([true, true, false, false])
    const [, , dec, mar] = s.rows
    expect(dec).toMatchObject({ isNext: true, share: 6_000 })
    expect(dec.unpaid).toBeCloseTo(1_250)
    expect(dec.interest).toBeCloseTo(37.5)
    expect(dec.due).toBeCloseTo(7_287.5)
    expect(mar.due).toBeCloseTo(25_000)
  })

  it('holds both sums for any payments on any day', () => {
    const payments: Partial<AdvanceTaxPaid>[] = [{}, { jun: 750, sep: 7_000 }, { jun: 50_000 }, { dec: 20_000 }, { mar: 45_000 }]
    for (const paid of payments)
      for (const today of ['2025-05-01', '2025-09-15', '2025-11-12', '2026-03-20', '2026-04-02']) {
        const s = run(paid, today)
        expect(s.left).toBeCloseTo(40_000 + s.interest - s.paid)
        if (!s.closed) expect(dues(s)).toBeCloseTo(Math.max(0, s.left))
        for (const r of s.rows) expect(r.share + r.unpaid + r.interest - r.ahead).toBeCloseTo(r.totalDue)
      }
  })

  it('a payment settles the date and moves "next" on; anything extra comes off later dates', () => {
    const s = run({ jun: 750, sep: 8_250, dec: 10_000 }, '2025-11-12')
    expect(s.rows[2]).toMatchObject({ due: 0, isNext: false, paid: 10_000, totalDue: 10_000 })
    expect(s.rows[3]).toMatchObject({ due: 21_000, isNext: true, ahead: 4_000 })
  })

  it('paid beyond the year: left goes negative and nothing is due', () => {
    const s = run({ jun: 50_000 }, '2025-11-12')
    expect(s.left).toBe(-10_000)
    expect(dues(s)).toBe(0)
  })

  it('a loss later in the year never leaves more due than the year still owes', () => {
    const fallen = (d: string) => (d <= '2025-09-15' ? 100_000 : 20_000)
    const s = run({ jun: 15_000 }, '2025-11-12', fallen)
    expect(dues(s)).toBeCloseTo(s.left)
  })

  it('a date is still upcoming, with no interest, on its due date', () => {
    expect(run({}, '2025-06-15').rows[0]).toMatchObject({ isPast: false, isNext: true })
    expect(run({}, '2025-06-15').interest).toBe(0)
    expect(run({}, '2025-06-16').rows[0]).toMatchObject({ isPast: true, due: null })
  })

  it('gains after 15 Mar are due on 31 Mar without interest', () => {
    const late = (d: string) => (d === '2026-03-31' ? 50_000 : liabilityAsOf(d))
    const s = run({ jun: 750, sep: 8_250, dec: 6_000, mar: 25_000 }, '2026-03-20', late)
    expect(s.interest).toBe(0)
    expect(s.rows[4]).toMatchObject({ key: 'mar31', due: 10_000, share: 10_000, isNext: true })
  })

  it('31 Mar shows only for late gains, a payment on it, or a balance after 15 Mar', () => {
    const has31 = (s: ReturnType<typeof run>) => s.rows.some(r => r.key === 'mar31')
    const settled = { jun: 750, sep: 8_250, dec: 6_000, mar: 25_000 }
    expect(has31(run({}, '2025-11-12'))).toBe(false)
    expect(has31(run(settled, '2026-03-20'))).toBe(false)
    expect(has31(run({}, '2026-03-20'))).toBe(true)
    expect(has31(run({ mar31: 1 }, '2025-11-12'))).toBe(true)
  })

  it('the year is closed only after 31 Mar', () => {
    expect(run({}, '2026-03-31').closed).toBe(false)
    expect(run({}, '2026-04-01').closed).toBe(true)
  })

  it('below the advance-tax threshold there is no interest', () => {
    const s = run({ jun: 100 }, '2026-04-01', () => 9_000)
    expect(s.interest).toBe(0)
    expect(s.left).toBe(8_900)
  })
})

describe('shouldSuppressInstalments', () => {
  it('suppresses below the s.208 10,000 threshold', () => {
    expect(shouldSuppressInstalments(0)).toBe(true)
    expect(shouldSuppressInstalments(9_999.99)).toBe(true)
  })

  it('shows the section at or above the threshold', () => {
    expect(shouldSuppressInstalments(10_000)).toBe(false)
    expect(shouldSuppressInstalments(15_000)).toBe(false)
  })
})

// ── buildLiabilityAsOf ───────────────────────────────────────────────────────

const NO_CF = { shortTerm: 0, longTerm: 0 }
const FY_START = '2025-04-01'

function stkBuy(date: string, qty: number, price: number): Transaction {
  return { id: Math.random().toString(), symbol: 'ITC', exchange: 'NSE', trade_date: date, trade_type: 'buy', quantity: qty, price, fx_rate: 1, amount: qty * price, notes: '' }
}
function stkSell(date: string, qty: number, price: number): Transaction {
  return { id: Math.random().toString(), symbol: 'ITC', exchange: 'NSE', trade_date: date, trade_type: 'sell', quantity: qty, price, fx_rate: 1, amount: qty * price, notes: '' }
}
function mfBuy(date: string, units: number, nav: number): MFTransaction {
  return { id: Math.random().toString(), fund_id: 'f1', trade_date: date, trade_type: 'buy', units, nav, amount: units * nav }
}
function mfSell(date: string, units: number, nav: number): MFTransaction {
  return { id: Math.random().toString(), fund_id: 'f1', trade_date: date, trade_type: 'sell', units, nav, amount: units * nav }
}
function gldBuy(date: string, grams: number, price: number, goldType: 'sgb' | 'etf' | 'physical'): SGBTransaction {
  return { id: Math.random().toString(), trade_date: date, trade_type: 'buy', grams, price_per_gram: price, amount: grams * price, maturity_date: null, gold_type: goldType, name: null }
}
function gldSell(date: string, grams: number, price: number, goldType: 'sgb' | 'etf' | 'physical'): SGBTransaction {
  return { id: Math.random().toString(), trade_date: date, trade_type: 'sell', grams, price_per_gram: price, amount: grams * price, maturity_date: null, gold_type: goldType, name: null }
}
function dividend(exDate: string, amount: number): DividendTransaction {
  return { id: Math.random().toString(), symbol: 'ITC', exchange: 'NSE', ex_date: exDate, per_share: amount, shares: 1, amount }
}

const DEBT_FUND: MFund = { id: 'f1', scheme_code: 'C1', scheme_name: 'ABC Debt Fund', scheme_type: 'Debt' }
const EMPTY_MAP = new Map<string, never[]>()

describe('buildLiabilityAsOf', () => {
  it('only counts sells through the cutoff date, not ones after it', () => {
    // Both sells are well within 365 days of the buy, so both are STCG —
    // avoids the 1.25L LTCG exemption masking the truncation effect.
    const stockMap = new Map([['ITC', [
      stkBuy('2025-04-10', 100, 100),
      stkSell('2025-05-01', 50, 300),   // gain 10,000, before the cutoff
      stkSell('2025-08-01', 50, 300),   // gain 10,000, after the cutoff
    ]]])
    const liabilityAsOf = buildLiabilityAsOf({
      stockMap, mfMap: EMPTY_MAP, mfFunds: [], goldMap: EMPTY_MAP, foreignMap: EMPTY_MAP, dividends: [],
      fyStart: FY_START, incomingCarryForward: NO_CF, slabRatePct: 30, surchargeBracket: 'NONE',
    })

    // Only the first sell: 10,000 * 20% = 2,000 + 4% cess = 2,080.
    expect(liabilityAsOf('2025-06-15')).toBeCloseTo(2_080)
    // Both sells: 20,000 * 20% = 4,000 + 4% cess = 4,160.
    expect(liabilityAsOf('2025-09-15')).toBeCloseTo(4_160)
  })

  it('folds debt MF and gold ETF sells into the debt bucket; sgb/physical gold is excluded', () => {
    const mfMap = new Map([['f1', [mfBuy('2025-04-05', 1_000, 10), mfSell('2025-05-01', 1_000, 11)]]])
    const goldMap = new Map([
      ['etf',      [gldBuy('2025-04-01', 10, 5_000, 'etf'),      gldSell('2025-05-01', 10, 5_100, 'etf')]],
      ['sgb',      [gldBuy('2025-04-01', 10, 5_000, 'sgb'),      gldSell('2025-05-01', 10, 15_000, 'sgb')]],       // huge gain, must not count
      ['physical', [gldBuy('2025-04-01', 10, 5_000, 'physical'), gldSell('2025-05-01', 10, 15_000, 'physical')]],  // huge gain, must not count
    ])
    const liabilityAsOf = buildLiabilityAsOf({
      stockMap: EMPTY_MAP, mfMap, mfFunds: [DEBT_FUND], goldMap, foreignMap: EMPTY_MAP, dividends: [],
      fyStart: FY_START, incomingCarryForward: NO_CF, slabRatePct: 30, surchargeBracket: 'NONE',
    })

    // Debt MF gain 1,000 + ETF gain 1,000 = 2,000 debt STCG (s.50AA slab-only
    // cutoff on the MF; ETF has no such cutoff but is well under 24 months
    // either way). Taxed at the 30% slab: 600 + 4% cess = 624.
    expect(liabilityAsOf('2025-06-15')).toBeCloseTo(624)
  })

  it('dividend income is truncated to the cutoff date and credited via TDS', () => {
    const dividends = [dividend('2025-04-15', 5_000), dividend('2025-07-01', 3_000)]
    const liabilityAsOf = buildLiabilityAsOf({
      stockMap: EMPTY_MAP, mfMap: EMPTY_MAP, mfFunds: [], goldMap: EMPTY_MAP, foreignMap: EMPTY_MAP, dividends,
      fyStart: FY_START, incomingCarryForward: NO_CF, slabRatePct: 30, surchargeBracket: 'NONE',
    })

    // 5,000 @ 30% slab = 1,500 + 4% cess = 1,560, minus 10% TDS (500) = 1,060.
    expect(liabilityAsOf('2025-06-15')).toBeCloseTo(1_060)
    // 8,000 @ 30% = 2,400 + cess 96 = 2,496, minus TDS 800 = 1,696.
    expect(liabilityAsOf('2025-09-15')).toBeCloseTo(1_696)
  })

  it('applies incoming carryforward before computing liability', () => {
    const stockMap = new Map([['ITC', [stkBuy('2025-04-10', 100, 100), stkSell('2025-05-01', 100, 200)]]])
    // gain = 100 * (200-100) = 10,000 STCG
    const withoutCF = buildLiabilityAsOf({
      stockMap, mfMap: EMPTY_MAP, mfFunds: [], goldMap: EMPTY_MAP, foreignMap: EMPTY_MAP, dividends: [],
      fyStart: FY_START, incomingCarryForward: NO_CF, slabRatePct: 30, surchargeBracket: 'NONE',
    })
    const withCF = buildLiabilityAsOf({
      stockMap, mfMap: EMPTY_MAP, mfFunds: [], goldMap: EMPTY_MAP, foreignMap: EMPTY_MAP, dividends: [],
      fyStart: FY_START, incomingCarryForward: { shortTerm: 4_000, longTerm: 0 }, slabRatePct: 30, surchargeBracket: 'NONE',
    })

    expect(withoutCF('2025-06-15')).toBeCloseTo(10_000 * 0.20 * 1.04)          // 2,080
    expect(withCF('2025-06-15')).toBeCloseTo((10_000 - 4_000) * 0.20 * 1.04)   // 1,248
  })
})
