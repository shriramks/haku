import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { vi } from 'vitest'
import { buildPortfolio, type PortfolioInput, type StockTxn } from '../portfolio-compute'
import type {
  EPFTransaction, MFTransaction, MFund, PPFTransaction, SGBTransaction,
} from '../portfolio-types'

// XIRR reads the clock; pin it so results are repeatable.
beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-26T06:00:00Z')) })
afterAll(() => { vi.useRealTimers() })

const buyStock = (symbol: string, trade_date: string, quantity: number, price: number): StockTxn =>
  ({ symbol, trade_date, trade_type: 'buy', quantity, amount: quantity * price })

const fund = (id: string, scheme_code: string, scheme_name: string, scheme_type: string): MFund =>
  ({ id, scheme_code, scheme_name, scheme_type })

const mfBuy = (fund_id: string, trade_date: string, units: number, nav: number): MFTransaction =>
  ({ id: `${fund_id}-${trade_date}`, fund_id, trade_date, trade_type: 'buy', units, nav, amount: units * nav })

const sgbBuy = (trade_date: string, grams: number, price_per_gram: number): SGBTransaction => ({
  id: `sgb-${trade_date}`, trade_date, trade_type: 'buy', grams, price_per_gram, amount: grams * price_per_gram,
  maturity_date: '2032-01-10', gold_type: 'sgb', name: null,
})

const ppf = (trade_date: string, trade_type: PPFTransaction['trade_type'], amount: number): PPFTransaction =>
  ({ id: `ppf-${trade_date}-${trade_type}`, trade_date, trade_type, amount, notes: '' })

const epf = (trade_date: string, trade_type: EPFTransaction['trade_type'], amount: number): EPFTransaction =>
  ({ id: `epf-${trade_date}-${trade_type}`, trade_date, wage_month: null, trade_type, amount, notes: '' })

const EMPTY: PortfolioInput = {
  stockTxns: [], bandCmps: {}, stockPrices: {}, mfFunds: [], mfTransactions: [], mfNavs: {},
  sgbTransactions: [], goldPrice: null, prevGoldPrice: null, ppfTransactions: [],
  epfTransactions: [],
  // The day of the ledgers' interest rows below, so the estimate (#253) is nil unless a test moves it.
  asOf: new Date('2025-03-31T06:00:00Z'),
  instruments: {}, usdInr: null,
}

const stockPrices = {
  AAA: { cmp: 120, prevClose: 118, fetchedAt: '2026-09-25T10:00:00Z' },
  BBB: { cmp: 190, prevClose: 195, fetchedAt: '2026-09-24T10:00:00Z' },   // a day behind AAA
}

// AAA 10 @100 → 1200 now; BBB 5 @200 → 950 now; CCC 4 @50 has no price anywhere.
const stockInput: Partial<PortfolioInput> = {
  stockTxns: [
    buyStock('AAA', '2025-01-10', 10, 100),
    buyStock('BBB', '2025-02-10', 5, 200),
    buyStock('CCC', '2025-03-10', 4, 50),
  ],
  stockPrices,
}

const mfInput: Partial<PortfolioInput> = {
  mfFunds: [
    fund('f1', '100', 'Alpha Flexi Cap Fund', 'Equity Scheme - Flexi Cap'),
    fund('f2', '200', 'Beta Liquid Fund', 'Debt Scheme - Liquid Fund'),
  ],
  mfTransactions: [mfBuy('f1', '2025-01-05', 100, 50), mfBuy('f2', '2025-01-06', 10, 1000)],
  mfNavs: {
    '100': { nav: 60, prevNav: 59, navDate: '2026-09-25' },
    '200': { nav: 1010, prevNav: 1009, navDate: '2026-09-24' },        // NAV a day late
  },
}

const goldInput: Partial<PortfolioInput> = {
  sgbTransactions: [sgbBuy('2024-01-10', 10, 6000)],
  goldPrice: 7000,
  prevGoldPrice: 6900,
}

const build = (...parts: Partial<PortfolioInput>[]) => buildPortfolio(Object.assign({}, EMPTY, ...parts))

const sec = (d: ReturnType<typeof build>, scope: 'all' | 'equity' | 'india' | 'us' | 'debt' | 'gold', k: 'stocks' | 'mf' | 'gold' | 'ppf' | 'epf') =>
  d.scopes[scope]?.sections[k]
const sum = (d: ReturnType<typeof build>, scope: 'all' | 'equity' | 'india' | 'us' | 'debt' | 'gold') => d.scopes[scope]!.summary

describe('buildPortfolio — stocks', () => {
  const d = build(stockInput)

  it('one row per open position, sorted by symbol, with the saved price applied', () => {
    expect(d.rows.stocks.map(r => r.name)).toEqual(['AAA', 'BBB', 'CCC'])
    const aaa = d.rows.stocks[0]
    expect(aaa.value).toBeCloseTo(1200)
    expect(aaa.pnl).toBeCloseTo(200)
    expect(aaa.day?.amount).toBeCloseTo(20)               // 10 × (120 − 118)
    expect(aaa.day?.pct).toBeCloseTo((120 / 118 - 1) * 100)
    expect(aaa.dayPct).toBeCloseTo((120 / 118 - 1) * 100)
    expect(aaa.href).toBe('/portfolio/stock/AAA')
    expect(aaa.retLabel).toBe('XIRR')
    expect(aaa).toMatchObject({ cls: 'equity', region: 'india' })
  })

  it('a position with no price shows empty figures but counts at cost in the header', () => {
    const ccc = d.rows.stocks[2]
    expect(ccc.value).toBeNull()
    expect(ccc.pnl).toBeNull()
    expect(ccc.day?.amount).toBeNull()
    expect(ccc.retLabel).toBe('Return')
    expect(ccc.retPct).toBeNull()
    // 1200 + 950 + 200 (CCC at cost)
    expect(sec(d, 'all', 'stocks')!.currentValue).toBeCloseTo(2350)
    expect(sec(d, 'all', 'stocks')!.invested).toBeCloseTo(1000 + 1000 + 200)
  })

  it('the header figure is an XIRR over the stocks’ own cash flows', () => {
    expect(sec(d, 'all', 'stocks')!.gainPct).not.toBeNull()
    expect(sec(d, 'all', 'stocks')!.gainPct).toBeGreaterThan(0)
  })

  it('the band snapshot is used only when there is no saved price', () => {
    const withBand = build(stockInput, { bandCmps: { CCC: 60, AAA: 999 } })
    expect(withBand.rows.stocks[0].value).toBeCloseTo(1200)   // AAA: saved price wins over the snapshot
    expect(withBand.rows.stocks[2].value).toBeCloseTo(240)    // CCC: 4 × 60
  })

  it('a holding priced a day behind the rest carries its own date', () => {
    expect(d.rows.stocks.map(r => r.staleDate)).toEqual([undefined, '24 Sep', undefined])
  })

  it('exited positions are not rows', () => {
    const sold = build({
      stockTxns: [
        buyStock('AAA', '2025-01-10', 10, 100),
        { symbol: 'AAA', trade_date: '2025-06-10', trade_type: 'sell', quantity: 10, amount: 1500 },
      ],
    })
    expect(sold.rows.stocks).toEqual([])
    expect(sec(sold, 'all', 'stocks')).toBeUndefined()
  })
})

describe('buildPortfolio — mutual funds', () => {
  const d = build(mfInput)

  it('rows are sorted by name and carry class, value and per-row NAV date', () => {
    // Names go through fundDisplayName, so the fixtures' trailing "Fund" is not shown.
    expect(d.rows.mf.map(r => r.name)).toEqual(['Alpha Flexi Cap', 'Beta Liquid'])
    expect(d.rows.mf.map(r => r.cls)).toEqual(['equity', 'debt'])
    expect(d.rows.mf.map(r => r.region)).toEqual(['india', null])
    expect(d.rows.mf[0].value).toBeCloseTo(6000)
    expect(d.rows.mf[0].day?.amount).toBeCloseTo(100)     // 100 units × (60 − 59)
    expect(d.rows.mf[0].href).toBe('/portfolio/mf/f1')
    expect(d.rows.mf.map(r => r.staleDate)).toEqual([undefined, '24 Sep'])
  })

  it('the MF header follows the scope: all funds, equity funds, or debt funds', () => {
    expect(sec(d, 'all', 'mf')!.currentValue).toBeCloseTo(6000 + 10100)
    expect(sec(d, 'all', 'mf')!.invested).toBeCloseTo(5000 + 10000)
    expect(sec(d, 'equity', 'mf')!.currentValue).toBeCloseTo(6000)
    expect(sec(d, 'debt', 'mf')!.currentValue).toBeCloseTo(10100)
    expect(sec(d, 'debt', 'mf')!.invested).toBeCloseTo(10000)
  })

  it('a fund with no saved NAV has no value but counts at cost', () => {
    const noNav = build(mfInput, { mfNavs: { '100': { nav: 60, prevNav: 59, navDate: '2026-09-25' } } })
    expect(noNav.rows.mf[1].value).toBeNull()
    expect(sec(noNav, 'all', 'mf')!.currentValue).toBeCloseTo(6000 + 10000)
  })

  it('a fund with no transactions is not a row', () => {
    const extra = build(mfInput, {
      mfFunds: [...(mfInput.mfFunds as MFund[]), fund('f3', '300', 'Gamma Fund', 'Equity')],
    })
    expect(extra.rows.mf).toHaveLength(2)
  })

  it('a fund sold out has no row, but its cash flows stay in the XIRR', () => {
    const sold: MFTransaction = { ...mfBuy('f3', '2025-06-05', 10, 70), trade_type: 'sell' }
    const withExit = build(mfInput, {
      mfFunds: [...(mfInput.mfFunds as MFund[]), fund('f3', '300', 'Gamma Fund', 'Equity Scheme - Flexi Cap')],
      mfTransactions: [...(mfInput.mfTransactions as MFTransaction[]), mfBuy('f3', '2025-01-05', 10, 50), sold],
    })
    expect(withExit.rows.mf).toHaveLength(2)
    expect(sec(withExit, 'all', 'mf')!.currentValue).toBeCloseTo(6000 + 10100)
    expect(sec(withExit, 'all', 'mf')!.gainPct).not.toBe(sec(d, 'all', 'mf')!.gainPct)
  })
})

describe('buildPortfolio — gold', () => {
  it('a batch row with its own 1D, meta under it, and the amount invested in the header', () => {
    const d = build(goldInput)
    expect(d.rows.gold).toHaveLength(1)
    const r = d.rows.gold[0]
    expect(r.name).toBe('SGB Jan 2024')
    expect(r.meta).toBe('10g · Jan 2032')
    expect(r.day!.amount).toBeCloseTo(1000)   // 10g x (7000 - 6900)
    expect(r.day!.pct).toBeCloseTo(1000 / 69000 * 100)
    expect(sum(d, 'gold').totalGain1d).toBeCloseTo(r.day!.amount!)
    expect(r.value).toBeCloseTo(70000)
    expect(r.pnl).toBeCloseTo(10000)
    expect(r).toMatchObject({ cls: 'gold', region: null })
    expect(sec(d, 'gold', 'gold')!.invested).toBeCloseTo(60000)
    expect(sec(d, 'gold', 'gold')!.currentValue).toBeCloseTo(70000)
  })

  it('no previous close: the row shows no 1D and the total adds 0', () => {
    const d = build(goldInput, { prevGoldPrice: null })
    expect(d.rows.gold[0].day).toEqual({ amount: null, pct: null })
    expect(sum(d, 'gold').totalGain1d).toBe(0)
  })

  it('a gold price older than the stocks\' puts its date on the row', () => {
    const stock = { stockTxns: [buyStock('AAA', '2026-01-10', 1, 10)], stockPrices: { AAA: { cmp: 12, prevClose: 11, fetchedAt: '2026-09-25T10:00:00Z' } } }
    expect(build(goldInput, stock, { goldFetchedAt: '2026-09-24T10:00:00Z' }).rows.gold[0].staleDate).toBe('24 Sep')
    expect(build(goldInput, stock, { goldFetchedAt: '2026-09-25T10:00:00Z' }).rows.gold[0].staleDate).toBeUndefined()
  })

  it('before the first Prices tap (no gold price) the row has no value and the batch counts at cost', () => {
    const d = build(goldInput, { goldPrice: null, prevGoldPrice: null })
    expect(d.rows.gold[0].value).toBeNull()
    expect(sec(d, 'gold', 'gold')!.currentValue).toBeCloseTo(60000)
    expect(sec(d, 'gold', 'gold')!.gainPct).toBeNull()
  })

  it('physical gold is Gold too, and a bar part of its own', () => {
    const physical: SGBTransaction = { ...sgbBuy('2024-02-10', 2, 6000), id: 'phys', gold_type: 'physical', name: 'Coin', maturity_date: null }
    const d = build(goldInput, { sgbTransactions: [...goldInput.sgbTransactions!, physical] })
    expect(d.scopes.gold!.bar.map(p => p.key)).toEqual(['sgb', 'physical'])
    expect(sum(d, 'gold').totalCurrent).toBeCloseTo(70000 + 14000)
  })
})

describe('buildPortfolio — listed gold ETF (GOLDCASE)', () => {
  // GOLDCASE 100 units @ 10 → 1000 cost, 1200 now (CMP 12, prev 11.5). A Stocks row, but Gold in every scope.
  const etf: Partial<PortfolioInput> = {
    stockTxns: [buyStock('GOLDCASE', '2026-01-10', 100, 10)],
    stockPrices: { GOLDCASE: { cmp: 12, prevClose: 11.5, fetchedAt: '2026-09-25T10:00:00Z' } },
  }

  it('is a Stocks row tagged Gold, valued units x CMP, never per gram', () => {
    const d = build(etf, goldInput)
    expect(d.rows.stocks.map(r => r.name)).toEqual(['GOLDCASE'])
    const row = d.rows.stocks[0]
    expect(row).toMatchObject({ cls: 'gold', region: null, href: '/portfolio/stock/GOLDCASE' })
    expect(row.value).toBeCloseTo(1200)
    expect(d.rows.gold.map(r => r.name)).toEqual(['SGB Jan 2024'])
  })

  it('counts once: in the Stocks header and All, and in Gold but never in Equity', () => {
    const mixed: Partial<PortfolioInput> = {
      stockTxns: [...stockInput.stockTxns!, ...etf.stockTxns!],
      stockPrices: { ...stockPrices, ...etf.stockPrices },
    }
    const d = build(mixed, goldInput)
    // stocks: AAA 1200 + BBB 950 + CCC at cost 200 + GOLDCASE 1200; gold: SGB 70000
    expect(sum(d, 'all').totalCurrent).toBeCloseTo(2350 + 1200 + 70000)
    expect(sum(d, 'all').totalInvested).toBeCloseTo(2200 + 1000 + 60000)
    expect(sec(d, 'all', 'stocks')!.currentValue).toBeCloseTo(2350 + 1200)
    expect(sec(d, 'equity', 'stocks')!.currentValue).toBeCloseTo(2350)
    expect(sec(d, 'gold', 'stocks')!.currentValue).toBeCloseTo(1200)
    expect(sec(d, 'gold', 'gold')!.currentValue).toBeCloseTo(70000)
    expect(sum(d, 'gold').totalCurrent).toBeCloseTo(71200)
    expect(d.scopes.gold!.bar.map(p => p.key)).toEqual(['sgb', 'goldcase'])
  })

  it('works with no SGB and no per-gram price; Gold XIRR needs only the ETF flows', () => {
    const d = build(etf)
    expect(sum(d, 'gold').totalCurrent).toBeCloseTo(1200)
    expect(sum(d, 'gold').totalInvested).toBeCloseTo(1000)
    expect(sum(d, 'gold').xirr).not.toBeNull()
    expect(Object.keys(d.scopes).sort()).toEqual(['all', 'gold'])
  })

  it('its 1D move joins the portfolio 1D gain', () => {
    expect(sum(build(etf), 'all').totalGain1d).toBeCloseTo(100 * 0.5)
  })
})

describe('buildPortfolio — PPF and EPF', () => {
  const ppfTxns = [ppf('2024-04-05', 'deposit', 50000), ppf('2025-04-05', 'deposit', 50000), ppf('2025-03-31', 'interest', 7000)]
  const epfTxns = [epf('2025-04-01', 'deposit', 10000), epf('2025-05-01', 'deposit', 10000), epf('2025-03-31', 'interest', 500)]

  it('PPF: invested is deposits only, balance includes interest, the figure is an XIRR', () => {
    const d = build({ ppfTransactions: ppfTxns })
    expect(sec(d, 'all', 'ppf')!.invested).toBeCloseTo(100000)
    expect(sec(d, 'all', 'ppf')!.currentValue).toBeCloseTo(107000)
    expect(Number.isFinite(sec(d, 'all', 'ppf')!.gainPct as number)).toBe(true)
  })

  it('PPF: interest earned since the latest interest row joins the value, not the ledger', () => {
    const d = build({ ppfTransactions: ppfTxns, asOf: new Date('2025-09-30T06:00:00Z') })
    // 57000 at the 31 Mar row, plus the 5 Apr deposit of 50000 (179 days, from its own date, to 30 Sep), at 7.1%
    const est = 57000 * 0.071 * 183 / 365 + 50000 * 0.071 * 179 / 365
    expect(d.estimates.ppf!.since).toBe('2025-03-31')
    expect(d.estimates.ppf!.amount).toBeGreaterThan(0)
    expect(sec(d, 'all', 'ppf')!.invested).toBeCloseTo(100000)
    expect(sec(d, 'all', 'ppf')!.currentValue).toBeCloseTo(107000 + est, 6)
    expect(d.estimates.ppf!.amount).toBeCloseTo(est, 6)
  })

  it('EPF: the estimate joins the value and the portfolio XIRR', () => {
    const asOf = new Date('2025-09-30T06:00:00Z')
    const without = build({ epfTransactions: epfTxns })
    const d = build({ epfTransactions: epfTxns, asOf })
    expect(d.estimates.epf!.amount).toBeGreaterThan(0)
    expect(sec(d, 'all', 'epf')!.currentValue).toBeCloseTo(20500 + d.estimates.epf!.amount)
    expect(sec(d, 'all', 'epf')!.gainPct as number).toBeGreaterThan(sec(without, 'all', 'epf')!.gainPct as number)
  })

  it('a ledger with no interest row has no estimate', () => {
    const d = build({ ppfTransactions: [ppf('2024-04-05', 'deposit', 50000)], asOf: new Date('2026-09-30T06:00:00Z') })
    expect(d.estimates.ppf).toBeNull()
    expect(sec(d, 'all', 'ppf')!.currentValue).toBeCloseTo(50000)
  })

  it('EPF: invested is deposits only, balance is every credit, the figure is the XIRR', () => {
    const d = build({ epfTransactions: epfTxns })
    expect(sec(d, 'all', 'epf')!.invested).toBeCloseTo(20000)
    expect(sec(d, 'all', 'epf')!.currentValue).toBeCloseTo(20500)
    expect(Number.isFinite(sec(d, 'all', 'epf')!.gainPct as number)).toBe(true)
  })

  it('both are Debt; with none held, neither section nor the Debt scope exists', () => {
    const d = build({ ppfTransactions: ppfTxns, epfTransactions: epfTxns })
    expect(Object.keys(d.scopes.debt!.sections).sort()).toEqual(['epf', 'ppf'])
    expect(d.scopes.debt!.bar.map(p => p.key)).toEqual(['ppf', 'epf'])
    const none = build()
    expect(sec(none, 'all', 'ppf')).toBeUndefined()
    expect(none.scopes.debt).toBeUndefined()
  })
})

describe('buildPortfolio — scopes', () => {
  const all: Partial<PortfolioInput>[] = [
    stockInput, mfInput, goldInput,
    { ppfTransactions: [ppf('2024-04-05', 'deposit', 50000)], epfTransactions: [epf('2025-04-01', 'deposit', 10000)] },
  ]
  const d = build(...all)

  it('All totals are the sum of the sections (no-price holdings at cost); gain is current − invested', () => {
    const current = 2350 + 16100 + 70000 + 50000 + 10000
    const invested = 2200 + 15000 + 60000 + 50000 + 10000
    expect(sum(d, 'all').totalCurrent).toBeCloseTo(current)
    expect(sum(d, 'all').totalInvested).toBeCloseTo(invested)
    expect(sum(d, 'all').totalGain).toBeCloseTo(current - invested)
  })

  it('Equity + Debt + Gold = All', () => {
    for (const f of ['totalCurrent', 'totalInvested', 'totalGain1d'] as const) {
      expect(sum(d, 'equity')[f] + sum(d, 'debt')[f] + sum(d, 'gold')[f]).toBeCloseTo(sum(d, 'all')[f])
    }
    // equity = stocks + equity MF; debt = debt MF + PPF + EPF; gold = SGB
    expect(sum(d, 'equity').totalCurrent).toBeCloseTo(2350 + 6000)
    expect(sum(d, 'debt').totalCurrent).toBeCloseTo(10100 + 50000 + 10000)
    expect(sum(d, 'gold').totalCurrent).toBeCloseTo(70000)
  })

  it('1D gain rolls in stocks + MF + gold; 1D % is against yesterday’s total', () => {
    // stocks: AAA +20, BBB 5 × (190 − 195) = −25, CCC none; MF: +100 and 10 × 1 = +10; gold: 10 × 100 = +1000
    const gain1d = 20 - 25 + 110 + 1000
    expect(sum(d, 'all').totalGain1d).toBeCloseTo(gain1d)
    expect(sum(d, 'all').dayPct).toBeCloseTo(gain1d / (sum(d, 'all').totalCurrent - gain1d) * 100)
  })

  it('overall XIRR is computed when everything is priced', () => {
    expect(Number.isFinite(sum(d, 'all').xirr as number)).toBe(true)
  })

  it('XIRR waits for the gold price when gold is held — in All and Gold, not in Equity', () => {
    const noGold = build(...all, { goldPrice: null, prevGoldPrice: null })
    expect(sum(noGold, 'all').xirr).toBeNull()
    expect(sum(noGold, 'gold').xirr).toBeNull()
    expect(sum(noGold, 'equity').xirr).not.toBeNull()
  })

  it('overall XIRR ignores a missing gold price when no gold is held', () => {
    expect(sum(build(stockInput, mfInput), 'all').xirr).not.toBeNull()
  })

  it('an empty portfolio has only the All scope, all zero / null', () => {
    const e = build()
    expect(Object.keys(e.scopes)).toEqual(['all'])
    expect(e.scopes.all!.summary).toMatchObject({
      totalCurrent: 0, totalInvested: 0, totalGain: 0, totalGain1d: 0, dayPct: null, xirr: null,
    })
    expect(e.scopes.all!.sections).toEqual({})
    expect(e.rows).toEqual({ stocks: [], mf: [], gold: [] })
  })

  it('a US-named equity fund makes the US scope; India + US = Equity', () => {
    const usFund = build(stockInput, {
      mfFunds: [fund('f9', '900', 'Edelweiss US Technology Equity FoF', 'Equity Scheme - Other')],
      mfTransactions: [mfBuy('f9', '2025-01-05', 100, 50)],
      mfNavs: { '900': { nav: 60, prevNav: 59, navDate: '2026-09-25' } },
    })
    expect(sum(usFund, 'us').totalCurrent).toBeCloseTo(6000)
    expect(sum(usFund, 'india').totalCurrent + sum(usFund, 'us').totalCurrent).toBeCloseTo(sum(usFund, 'equity').totalCurrent)
    expect(usFund.rows.mf[0]).toMatchObject({ cls: 'equity', region: 'us' })
    expect(d.scopes.us).toBeUndefined()                            // nothing US in the default mix
    expect(d.scopes.india).toBeUndefined()
  })

  it('a US-named debt fund is Debt with no region, so it never enters the US scope', () => {
    const usDebt = build({
      mfFunds: [fund('f8', '800', 'Some US Treasury Debt FoF', 'Debt Scheme - Gilt Fund')],
      mfTransactions: [mfBuy('f8', '2025-01-05', 10, 100)],
      mfNavs: { '800': { nav: 100, prevNav: 100, navDate: '2026-09-25' } },
    })
    expect(usDebt.rows.mf[0]).toMatchObject({ cls: 'debt', region: null })
    expect(usDebt.scopes.us).toBeUndefined()
  })

  it('output is plain data — it survives a JSON round-trip unchanged (it crosses the RSC boundary)', () => {
    expect(JSON.parse(JSON.stringify(d))).toEqual(d)
  })
})

// VUAA: 10 units bought at $100 when USD->INR was 80 → cost 80,000 (the trade's INR `amount`).
// Now $120 at 85 → 102,000. It is an ordinary stock transaction whose instrument is USD.
const vuaaInstrument = { currency: 'USD', region: 'us' as const }
const usBuy = (trade_date: string, quantity: number, price: number, fx_rate: number): StockTxn =>
  ({ symbol: 'VUAA', trade_date, trade_type: 'buy', quantity, amount: quantity * price * fx_rate })
const usPrices = { VUAA: { cmp: 120, prevClose: 118, fetchedAt: '2026-09-25T10:00:00Z' } }
const usInput: Partial<PortfolioInput> = {
  instruments: { VUAA: vuaaInstrument },
  stockTxns: [usBuy('2025-01-10', 10, 100, 80)],
  usdInr: { rate: 85, prevRate: 84 },
  stockPrices: usPrices,
}
// stockInput and usInput each carry stockTxns / stockPrices; merge them when both are used.
const both = {
  ...usInput,
  stockTxns: [...stockInput.stockTxns!, ...usInput.stockTxns!],
  stockPrices: { ...stockPrices, ...usPrices },
}

describe('buildPortfolio — non-INR instruments on the stock path (#153)', () => {
  it('is a row in Stocks with INR figures, the native line and its own href', () => {
    const d = build(usInput)
    expect(d.rows.stocks).toHaveLength(1)
    expect(d.rows.stocks[0]).toMatchObject({
      key: 'VUAA', name: 'VUAA', href: '/portfolio/stock/VUAA',
      value: 102_000, pnl: 22_000, native: '$120.00 · 10 units', retLabel: 'XIRR',
      cls: 'equity', region: 'us',
    })
    expect(d.rows.stocks[0].day?.amount).toBeCloseTo(10 * (120 * 85 - 118 * 84))
  })

  it('the Stocks header and every total include it alongside Indian stocks', () => {
    const d = build(both)
    expect(d.rows.stocks.map(r => r.name)).toEqual(['AAA', 'BBB', 'CCC', 'VUAA'])  // by symbol, VUAA last
    expect(sec(d, 'all', 'stocks')!.invested).toBeCloseTo(2200 + 80_000)
    expect(sec(d, 'all', 'stocks')!.currentValue).toBeCloseTo(2350 + 102_000)
    expect(sum(d, 'all').totalInvested).toBeCloseTo(2200 + 80_000)
    expect(sum(d, 'all').totalCurrent).toBeCloseTo(2350 + 102_000)
    expect(sum(d, 'all').totalGain1d).toBeCloseTo(20 - 25 + 2880)   // AAA + BBB + VUAA
  })

  it('is the US scope, and India + US = Equity', () => {
    const d = build(both)
    expect(sum(d, 'us').totalCurrent).toBeCloseTo(102_000)
    expect(sum(d, 'india').totalCurrent).toBeCloseTo(2350)
    expect(sum(d, 'india').totalCurrent + sum(d, 'us').totalCurrent).toBeCloseTo(sum(d, 'equity').totalCurrent)
    expect(d.scopes.us!.bar.map(p => p.key)).toEqual(['india', 'us'])
  })

  it('overall XIRR runs on the INR cash flows (currency gain counts)', () => {
    const weaker = build(usInput, { usdInr: { rate: 95, prevRate: 95 } })
    const flat = build(usInput, { usdInr: { rate: 80, prevRate: 80 }, stockPrices: { VUAA: { cmp: 100, prevClose: 100, fetchedAt: '2026-09-25T10:00:00Z' } } })
    expect(sum(flat, 'all').xirr!).toBeCloseTo(0, 2)
    expect(sum(weaker, 'all').xirr!).toBeGreaterThan(0.2)
  })

  it('without a USD->INR rate the row has no value but counts at cost', () => {
    const d = build(usInput, { usdInr: null })
    expect(d.rows.stocks[0]).toMatchObject({ value: null, pnl: null, retLabel: 'Return', native: '$120.00 · 10 units' })
    expect(sec(d, 'all', 'stocks')!.currentValue).toBeCloseTo(80_000)
  })

  it('without a price the native line shows units only', () => {
    const d = build(usInput, { stockPrices: {} })
    expect(d.rows.stocks[0].native).toBe('10 units')
  })

  it('a price a day behind the rest carries its own date, like stocks', () => {
    const d = build(both, { stockPrices: { ...stockPrices, VUAA: { cmp: 120, prevClose: 118, fetchedAt: '2026-09-23T10:00:00Z' } } })
    expect(d.rows.stocks.find(r => r.key === 'VUAA')?.staleDate).toBe('23 Sep')
  })

  it('a fully sold holding is not a row and adds nothing', () => {
    const d = build(usInput, { stockTxns: [usBuy('2025-01-10', 10, 100, 80), { ...usBuy('2025-06-10', 10, 110, 82), trade_type: 'sell' }] })
    expect(d.rows.stocks).toEqual([])
    expect(sec(d, 'all', 'stocks')).toBeUndefined()
    expect(d.scopes.us).toBeUndefined()
  })
})
