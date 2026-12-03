import { describe, it, expect } from 'vitest'
import { computeStockRows, computeAllTimeHoldings, seqCost, netDeployed, rowLeft, rowActivity, activityBy, fundActivityByScheme, goldActivityByInstrument, mergeByRecency } from '../compute'
import type { StockAllocation, Transaction, BuyBand } from '../types'

const FY25 = 'fy25-id'
const FY26 = 'fy26-id'

function mkAlloc(symbol: string, pct: number, fyId = FY25): StockAllocation {
  return {
    id: `alloc-${symbol}`, fy_id: fyId, user_id: 'u1',
    symbol, exchange: 'NSE', kind: 'stock',
    allocation_pct: pct, category: 'large',
  }
}

function mkTxn(
  symbol: string,
  type: 'buy' | 'sell',
  qty: number,
  price: number,
): Transaction {
  return {
    id: Math.random().toString(), symbol, exchange: 'NSE',
    trade_date: '2025-06-01', trade_type: type,
    quantity: qty, price, fx_rate: 1, amount: qty * price,
    notes: '',
  }
}

function mkBand(symbol: string, overrides: Partial<BuyBand> = {}): BuyBand {
  return {
    id: `band-${symbol}`, symbol, anchor_type: 'PE',
    pat_now: null, pat_3yr_ago: null, roce_3yr_avg: null, mcap: null, index_level: null, index_pe: null,
    eps: null, buy_low: null, buy_high: null, mid_low: null, mid_high: null, trim_price: null,
    cmp: null, week_52_low: null, week_52_high: null, last_updated_at: '', generated_at: '', is_current: true, notes: '',
    ...overrides,
  }
}

const noBands: BuyBand[] = []
const totalBudget = 1_000_000

// ── computeStockRows — basic spend ────────────────────────────────────────────

describe('computeStockRows — basic spend', () => {
  it('bought and sold are this FY’s money out and in', () => {
    const allocs = [mkAlloc('INFY', 10)]
    const txns   = [mkTxn('INFY', 'buy', 100, 1500), mkTxn('INFY', 'sell', 20, 1600)]
    const [row]  = computeStockRows(allocs, txns, noBands, totalBudget)
    expect(row.bought).toBe(100 * 1500)
    expect(row.sold).toBe(20 * 1600)
  })

  it('sells also reduce qty', () => {
    const allocs = [mkAlloc('INFY', 10)]
    const txns   = [mkTxn('INFY', 'buy', 100, 1500), mkTxn('INFY', 'sell', 20, 1600)]
    const [row]  = computeStockRows(allocs, txns, noBands, totalBudget)
    expect(row.qty).toBe(80)
  })

  it('remaining = budget - bought + sold', () => {
    const allocs = [mkAlloc('INFY', 10)]   // budget = 10% of 1_000_000 = 100_000
    const txns   = [mkTxn('INFY', 'buy', 100, 500)]
    const [row]  = computeStockRows(allocs, txns, noBands, totalBudget)
    expect(row.budget).toBe(100_000)
    expect(row.bought).toBe(50_000)
    expect(row.remaining).toBe(50_000)
  })

  it('sell-high-buy-low: sell proceeds free up budget for rebuy', () => {
    const allocs = [mkAlloc('ITC', 20)]   // budget = 200_000
    const txns   = [
      mkTxn('ITC', 'buy',  100, 1000),
      mkTxn('ITC', 'sell', 100, 1100),
      mkTxn('ITC', 'buy',  200,  900),
    ]
    const [row] = computeStockRows(allocs, txns, noBands, totalBudget)
    expect(row.remaining).toBe(200_000 - (100*1000 - 100*1100 + 200*900))   // 30_000
    expect(row.qty).toBe(200)
  })
})

// ── computeStockRows — qty ────────────────────────────────────────────────────

describe('computeStockRows — qty calculation', () => {
  it('net qty = bought - sold', () => {
    const allocs = [mkAlloc('TCS', 12)]
    const txns   = [mkTxn('TCS', 'buy', 100, 3500), mkTxn('TCS', 'sell', 30, 3600)]
    const [row]  = computeStockRows(allocs, txns, noBands, totalBudget)
    expect(row.qty).toBe(70)
  })

  it('qty does not go below zero', () => {
    const allocs = [mkAlloc('TCS', 12)]
    const txns   = [mkTxn('TCS', 'buy', 10, 3500), mkTxn('TCS', 'sell', 20, 3600)]
    const [row]  = computeStockRows(allocs, txns, noBands, totalBudget)
    expect(row.qty).toBe(0)
  })
})

// ── computeStockRows — currentCost (all-time invested) ───────────────────────

// currentCost = FY sequential cost (same scope as budget/remaining)
// qty/avgCost = all-time sequential (for unrealised PnL)
describe('computeStockRows — currentCost (FY-scoped)', () => {
  it('currentCost = FY buy cost when no sells', () => {
    const allocs = [mkAlloc('INFY', 10)]
    const txns   = [mkTxn('INFY', 'buy', 100, 1500)]
    const [row]  = computeStockRows(allocs, txns, noBands, totalBudget)
    expect(row.currentCost).toBe(150_000)
  })

  it('full FY harvest: currentCost=0, nothing held from this FY', () => {
    const allocs = [mkAlloc('ITC', 10)]
    const txns   = [mkTxn('ITC', 'buy', 100, 400), mkTxn('ITC', 'sell', 100, 380)]
    const [row]  = computeStockRows(allocs, txns, noBands, totalBudget)
    expect(row.currentCost).toBe(0)
  })

  it('FY harvest + re-entry: currentCost = re-entry cost only', () => {
    const allocs = [mkAlloc('ITC', 10)]
    const txns   = [
      mkTxn('ITC', 'buy',  100, 400),
      mkTxn('ITC', 'sell', 100, 380),
      { ...mkTxn('ITC', 'buy',   50, 360), trade_date: '2025-08-01' },
    ]
    const [row]  = computeStockRows(allocs, txns, noBands, totalBudget)
    expect(row.currentCost).toBe(50 * 360)  // 18000 — old pre-harvest cost doesn't bleed in
  })

  it('no FY transactions → currentCost=0 even if all-time holdings have prior-FY buys', () => {
    // Stock accumulated in FY25, no activity in FY26
    const allocs  = [mkAlloc('CAMS', 10, FY26)]
    const fyTxns  : Transaction[] = []
    const allTime = computeAllTimeHoldings([mkTxn('CAMS', 'buy', 100, 1500)])
    const [row]   = computeStockRows(allocs, fyTxns, noBands, totalBudget, allTime)
    expect(row.currentCost).toBe(0)       // nothing deployed this FY
    expect(row.qty).toBe(100)             // but shares are still held (all-time)
    expect(row.avgCost).toBe(1500)        // and avg cost is known for unrealised PnL
    expect(row.bought).toBe(0)
  })

  it('all-time holdings do not affect currentCost — only qty/avgCost', () => {
    const allocs   = [mkAlloc('INFY', 10, FY26)]
    const fyTxns   = [mkTxn('INFY', 'buy', 50, 1800)]
    const allTime  = computeAllTimeHoldings([mkTxn('INFY', 'buy', 100, 1500), mkTxn('INFY', 'buy', 50, 1800)])
    const [row]    = computeStockRows(allocs, fyTxns, noBands, totalBudget, allTime)
    expect(row.currentCost).toBe(50 * 1800)   // FY26 only
    expect(row.qty).toBe(150)                  // all-time
    expect(row.avgCost).toBe(1600)             // all-time avg
    expect(row.bought).toBe(50 * 1800)
  })
})


// ── sales add to what is left ────────────────────────────────────────────────

describe('computeStockRows — a sale raises what is left', () => {
  it('selling shares from an earlier year takes Left above the plan, with nothing invested this FY', () => {
    const [row] = computeStockRows([mkAlloc('INFY', 10)], [mkTxn('INFY', 'sell', 20, 2000)], noBands, totalBudget)
    expect(row.budget).toBe(100_000)
    expect(row.remaining).toBe(140_000)
    expect(row.currentCost).toBe(0)
  })

  it('profit counts: the money received is what comes back', () => {
    const txns = [mkTxn('INFY', 'buy', 100, 500), mkTxn('INFY', 'sell', 100, 600)]
    const [row] = computeStockRows([mkAlloc('INFY', 10)], txns, noBands, totalBudget)
    expect(row.remaining).toBe(110_000)
  })
})

// ── seqCost ───────────────────────────────────────────────────────────────────

describe('seqCost', () => {
  it('no transactions → qty=0, cost=0, avgCost=0', () => {
    const r = seqCost([])
    expect(r).toEqual({ qty: 0, cost: 0, avgCost: 0, buyAvgCost: 0 })
  })

  it('buys only → qty and cost accumulate', () => {
    const txns = [mkTxn('X', 'buy', 100, 500), mkTxn('X', 'buy', 50, 600)]
    const r = seqCost(txns)
    expect(r.qty).toBe(150)
    expect(r.cost).toBe(100 * 500 + 50 * 600)
    expect(r.avgCost).toBeCloseTo((100 * 500 + 50 * 600) / 150)
  })

  it('partial sell retires proportional cost', () => {
    // Buy 100 at ₹500 → cost ₹50k, avg ₹500. Sell 40 → retires 40×500=₹20k.
    const txns = [mkTxn('X', 'buy', 100, 500), mkTxn('X', 'sell', 40, 600)]
    const r = seqCost(txns)
    expect(r.qty).toBe(60)
    expect(r.cost).toBeCloseTo(60 * 500)   // remaining 60 shares at ₹500
    expect(r.avgCost).toBeCloseTo(500)
  })

  it('full exit → qty=0, cost=0', () => {
    const txns = [mkTxn('X', 'buy', 100, 400), mkTxn('X', 'sell', 100, 450)]
    const r = seqCost(txns)
    expect(r.qty).toBe(0)
    expect(r.cost).toBe(0)
    expect(r.avgCost).toBe(0)
  })

  it('same day: buys are applied before sells, whatever order they arrive in', () => {
    const buy = mkTxn('X', 'buy', 10, 100), sell = mkTxn('X', 'sell', 10, 110)
    for (const txns of [[buy, sell], [sell, buy]]) expect(seqCost(txns).qty).toBe(0)
  })

  it('exit then re-entry → cost reflects only re-entry, not blended avg', () => {
    // Buy 100 at ₹400, sell all, re-buy 50 at ₹360
    // Aggregate avg would be (40k + 18k) / 150 ≈ ₹386 — WRONG
    // Sequential: after exit cost=0; re-entry cost = 50×360 = ₹18k
    const txns = [
      mkTxn('X', 'buy',  100, 400),
      mkTxn('X', 'sell', 100, 450),
      { ...mkTxn('X', 'buy',   50, 360), trade_date: '2025-08-01' },
    ]
    const r = seqCost(txns)
    expect(r.qty).toBe(50)
    expect(r.cost).toBe(50 * 360)
    expect(r.avgCost).toBe(360)
  })

  it('processes in date order, not array order', () => {
    // Same transactions as above but submitted in reverse array order
    const buy1  = { ...mkTxn('X', 'buy',  100, 400), trade_date: '2025-04-01' }
    const sell1 = { ...mkTxn('X', 'sell', 100, 450), trade_date: '2025-06-01' }
    const buy2  = { ...mkTxn('X', 'buy',   50, 360), trade_date: '2025-08-01' }
    const r = seqCost([buy2, sell1, buy1])   // scrambled order
    expect(r.qty).toBe(50)
    expect(r.cost).toBe(50 * 360)
  })

  it('oversell guard: qty and cost floor at 0', () => {
    // Sell 20 when only 10 held — should not go negative
    const txns = [mkTxn('X', 'buy', 10, 500), mkTxn('X', 'sell', 20, 600)]
    const r = seqCost(txns)
    expect(r.qty).toBe(0)
    expect(r.cost).toBe(0)
    expect(r.avgCost).toBe(0)
  })
})

// ── seqCost — buyAvgCost ──────────────────────────────────────────────────────

describe('seqCost — buyAvgCost (buy-only weighted average, sells ignored)', () => {
  it('no transactions → buyAvgCost = 0', () => {
    expect(seqCost([]).buyAvgCost).toBe(0)
  })

  it('single buy → buyAvgCost = buy price', () => {
    const r = seqCost([mkTxn('X', 'buy', 100, 900)])
    expect(r.buyAvgCost).toBeCloseTo(900)
  })

  it('two buys at different prices → buyAvgCost = weighted average of both', () => {
    // 100 @ 900 + 200 @ 600 → (90000 + 120000) / 300 = 700
    const txns = [mkTxn('X', 'buy', 100, 900), mkTxn('X', 'buy', 200, 600)]
    expect(seqCost(txns).buyAvgCost).toBeCloseTo(700)
  })

  it('sell does NOT affect buyAvgCost', () => {
    // User sold half their CAMS — avg cost of what they paid should not shift
    const txns = [mkTxn('X', 'buy', 100, 900), mkTxn('X', 'sell', 50, 950)]
    const r = seqCost(txns)
    expect(r.buyAvgCost).toBeCloseTo(900)   // only the buy matters
    expect(r.qty).toBe(50)                   // net qty is correct
  })

  it('full exit then re-entry: buyAvgCost spans ALL buys, not just current', () => {
    // Historical buy at 900, exit, re-buy at 700
    // The user wants to know their all-time buy average (800), not just the re-entry price
    // 100@900 + 200@700 → (90000 + 140000) / 300 = 766.67
    const txns = [
      mkTxn('X', 'buy',  100, 900),
      mkTxn('X', 'sell', 100, 950),   // irrelevant to buyAvgCost
      { ...mkTxn('X', 'buy',  200, 700), trade_date: '2025-08-01' },
    ]
    const r = seqCost(txns)
    expect(r.buyAvgCost).toBeCloseTo((100 * 900 + 200 * 700) / 300)   // ≈ 766.67
    expect(r.avgCost).toBeCloseTo(700)      // only current holding (re-entry) for P&L
    expect(r.qty).toBe(200)
  })

  it('multiple buy-sell cycles: buyAvgCost accumulates all buy legs', () => {
    // 200@900, sell 100, 200@700, sell 50 → buys: (200×900 + 200×700)/400 = 800
    const txns = [
      mkTxn('X', 'buy',  200, 900),
      mkTxn('X', 'sell', 100, 950),
      mkTxn('X', 'buy',  200, 700),
      mkTxn('X', 'sell',  50, 720),
    ]
    const r = seqCost(txns)
    expect(r.buyAvgCost).toBeCloseTo((200 * 900 + 200 * 700) / 400)   // 800
    expect(r.qty).toBe(250)   // 200-100+200-50
  })

  it('sell-only ledger (no buys) → buyAvgCost = 0 and qty = 0', () => {
    // Pathological case — shouldn't occur in practice but must not crash
    const txns = [mkTxn('X', 'sell', 50, 900)]
    const r = seqCost(txns)
    expect(r.buyAvgCost).toBe(0)
    expect(r.qty).toBe(0)
  })
})

// ── computeStockRows — unrealised P&L price source (#151) ────────────────────

describe('computeStockRows — price source', () => {
  const allocs = [mkAlloc('TCS', 100)]
  const txns   = [mkTxn('TCS', 'buy', 10, 100)]
  const bands  = [mkBand('TCS', { cmp: 120 })]
  const saved  = { TCS: { cmp: 150, prevClose: 148, fetchedAt: '2026-10-11T10:00:00Z' } }

  it('prefers the saved price over the band snapshot', () => {
    const [row] = computeStockRows(allocs, txns, bands, totalBudget, undefined, saved)
    expect(row.cmp).toBe(150)
    expect(row.unrealisedPnL).toBe(500)
  })

  it('falls back to the band snapshot when no saved price exists', () => {
    const [row] = computeStockRows(allocs, txns, bands, totalBudget)
    expect(row.cmp).toBe(120)
    expect(row.unrealisedPnL).toBe(200)
  })
})

describe('computeStockRows — foreign instrument P&L', () => {
  // 10 units bought at $100 with a 80 INR/USD trade-date rate: amount (INR) = 80,000, so avg cost 8,000 INR.
  const allocs = [mkAlloc('VUAA', 100)]
  const txns   = [{ ...mkTxn('VUAA', 'buy', 10, 100), fx_rate: 80, amount: 80000 }]
  const saved  = { VUAA: { cmp: 150, prevClose: 148, fetchedAt: '2026-10-11T10:00:00Z' } }

  it('converts the native price to INR before comparing with the INR average cost', () => {
    const [row] = computeStockRows(allocs, txns, [], totalBudget, undefined, saved, { VUAA: 90 })
    expect(row.cmp).toBe(150)                          // still the native price
    expect(row.unrealisedPnL).toBe((150 * 90 - 8000) * 10)
    expect(row.unrealisedPnLPct).toBeCloseTo((13500 - 8000) / 8000 * 100)
  })

  it('shows no figure when the rate is unknown, instead of mixing currencies', () => {
    const [row] = computeStockRows(allocs, txns, [], totalBudget, undefined, saved, { VUAA: null })
    expect(row.unrealisedPnL).toBeNull()
    expect(row.unrealisedPnLPct).toBeNull()
  })
})

describe('netDeployed', () => {
  it('is buys minus sell proceeds', () => {
    expect(netDeployed([
      { trade_type: 'buy', amount: 80_000 }, { trade_type: 'buy', amount: 20_000 }, { trade_type: 'sell', amount: 18_480 },
    ])).toBe(81_520)
  })

  it('is zero with no trades', () => {
    expect(netDeployed([])).toBe(0)
  })

  it('a USD trade counts at its INR amount, so carryover shrinks by it like any other stock', () => {
    // 100,000 NSE buy + 10 units at $100 x 80 = 80,000 bought, 2 x $110 x 84 = 18,480 sold
    const month = [
      { trade_type: 'buy' as const, amount: 100_000 },
      { trade_type: 'buy' as const, amount: 10 * 100 * 80 },
      { trade_type: 'sell' as const, amount: 2 * 110 * 84 },
    ]
    expect(1_000_000 - netDeployed(month)).toBe(838_480)
  })
})

const act = (trade_type: 'buy' | 'sell', amount: number, quantity = 1, trade_date = '2026-06-01') => ({ trade_type, amount, quantity, trade_date })

describe('rowActivity / rowLeft', () => {
  it('Left is the plan, plus what was sold, less what was bought', () => {
    const a = rowActivity([act('buy', 100, 10), act('sell', 30, 2, '2026-07-01')])
    expect(a).toEqual({ bought: 100, sold: 30, held: 80 })
    expect(rowLeft(500, a)).toBe(430)
  })
  it('a sale larger than the buys is not floored away', () => {
    const a = rowActivity([act('buy', 100), act('sell', 250, 5, '2026-07-01')])
    expect(a.held).toBe(0)
    expect(rowLeft(500, a)).toBe(650)
  })
  it('is all zeros with no transactions', () => {
    expect(rowActivity([])).toEqual({ bought: 0, sold: 0, held: 0 })
  })
  it('groups by key and drops rows without one', () => {
    const rows = [{ ...act('buy', 100), s: 'AAA' }, { ...act('buy', 40), s: 'BBB' }, { ...act('buy', 9), s: '' }]
    expect(Object.keys(activityBy(rows, t => t.s))).toEqual(['AAA', 'BBB'])
  })
})

describe('fundActivityByScheme', () => {
  const funds = [{ id: 'f1', scheme_code: '100' }]
  const t = (fund_id: string, trade_date: string, trade_type: 'buy' | 'sell', amount: number) => ({ fund_id, trade_date, trade_type, amount, units: amount / 10 })
  it('is the FY’s buys and redemptions by scheme code', () => {
    const out = fundActivityByScheme(funds, [t('f1', '2026-04-01', 'buy', 500), t('f1', '2027-03-31', 'sell', 100)], '2026-04-01', '2027-03-31')
    expect(out['100']).toMatchObject({ bought: 500, sold: 100 })
  })
  it('ignores other FYs and unknown funds', () => {
    expect(fundActivityByScheme(funds, [t('f1', '2026-03-31', 'buy', 5), t('zz', '2026-06-01', 'buy', 5)], '2026-04-01', '2027-03-31')).toEqual({})
  })
  it('keeps a redemption of units bought in an earlier year', () => {
    const out = fundActivityByScheme(funds, [t('f1', '2026-06-01', 'sell', 9_000)], '2026-04-01', '2027-03-31')
    expect(out['100']).toEqual({ bought: 0, sold: 9_000, held: 0 })
  })
})

describe('goldActivityByInstrument', () => {
  const t = (gold_type: 'sgb' | 'physical', trade_date: string, trade_type: 'buy' | 'sell', amount: number) => ({ gold_type, trade_date, trade_type, amount, grams: amount / 1000 })
  it('is the FY’s SGB buys and sells, by row symbol', () => {
    const out = goldActivityByInstrument([t('sgb', '2026-04-01', 'buy', 50_000), t('sgb', '2027-03-31', 'sell', 20_000)], '2026-04-01', '2027-03-31')
    expect(out.SGB).toMatchObject({ bought: 50_000, sold: 20_000 })
  })
  it('leaves physical gold and other FYs out', () => {
    expect(goldActivityByInstrument([t('physical', '2026-06-01', 'buy', 90_000), t('sgb', '2026-03-31', 'buy', 5)], '2026-04-01', '2027-03-31')).toEqual({})
  })
})

describe('mergeByRecency', () => {
  it('interleaves two lists newest first, breaking date ties by entry time', () => {
    const a = [{ id: 'a1', trade_date: '2026-06-01', created_at: '2026-06-01T09:00' }, { id: 'a2', trade_date: '2026-04-01' }]
    const b = [{ id: 'b1', trade_date: '2026-06-01', created_at: '2026-06-01T10:00' }, { id: 'b2', trade_date: '2026-05-01' }]
    expect(mergeByRecency(a, b).map(t => t.id)).toEqual(['b1', 'a1', 'b2', 'a2'])
  })
  it('returns the first list untouched when the second is empty', () => {
    const a = [{ trade_date: '2026-06-01' }]
    expect(mergeByRecency(a, [])).toBe(a)
  })
})

describe('computeStockRows — a budget per row (the gold ETF sits in the Gold sleeve, #199)', () => {
  const alloc = (symbol: string, kind: 'stock' | 'gold') => ({ id: symbol, fy_id: 'fy', symbol, exchange: 'NSE', kind, allocation_pct: 50, category: null }) as never
  it('applies each row its own sleeve amount when given a function', () => {
    const rows = computeStockRows([alloc('TCS', 'stock'), alloc('GOLDCASE', 'gold')], [], [], a => (a.kind === 'gold' ? 100_000 : 700_000))
    expect(rows.map(r => [r.symbol, r.budget])).toEqual([['TCS', 350_000], ['GOLDCASE', 50_000]])
  })
  it('a plain number still applies to every row', () => {
    expect(computeStockRows([alloc('TCS', 'stock')], [], [], 200_000)[0].budget).toBe(100_000)
  })
})
