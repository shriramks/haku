import { describe, it, expect, vi, beforeEach } from 'vitest'
import { getCurrentFY } from '../fy-utils'
import type { FiscalYear } from '../types'

// --- user_id isolation tests ---

// vi.hoisted ensures these are available inside vi.mock factory closures
const { TEST_USER_ID, OTHER_USER_ID, cacheCalls } = vi.hoisted(() => ({
  TEST_USER_ID: 'test-user-123',
  OTHER_USER_ID: 'other-user-456',
  cacheCalls: [] as { key: string[]; revalidate: number; tags: string[] }[],
}))

vi.mock('react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('react')>()
  return { ...mod, cache: (fn: unknown) => fn }
})

vi.mock('next/cache', () => ({
  unstable_cache: (fn: unknown, key: string[], opts: { revalidate: number; tags: string[] }) => {
    cacheCalls.push({ key, revalidate: opts.revalidate, tags: opts.tags })
    return fn
  },
  revalidateTag: vi.fn(),
}))

vi.mock('../supabase-server', () => ({
  createSupabaseServerClient: vi.fn().mockResolvedValue({
    auth: {
      getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: TEST_USER_ID } } }),
    },
  }),
}))

vi.mock('../supabase-service', () => ({
  createSupabaseServiceClient: vi.fn(),
}))

import { createSupabaseServiceClient } from '../supabase-service'
import { createSupabaseServerClient } from '../supabase-server'
import {
  getAllocations, getPlanRows, getTransactions, getGoldEtfTransactions, getTransactionsBySymbol,
  getTradeSymbols, getBuyBands, getBuyTranches, getMFNavs, getStockPrices,
  getFiscalYears, getAIKeyStatus, getInvestabilityForSymbol, getFxRateOn,
} from '../data'

// Builds a chainable Supabase query mock that records eq() calls
function makeQueryMock() {
  const eqCalls: [string, string][] = []
  const filterCalls: unknown[][] = []
  const mock: Record<string, unknown> = {}
  const chain = () => mock
  mock.select = chain
  mock.order = chain
  mock.range = chain
  mock.or = (expr: string) => { filterCalls.push(['or', expr]); return mock }
  mock.not = (col: string, op: string, val: string) => { filterCalls.push(['not', col, op, val]); return mock }
  mock.in = (col: string, val: string[]) => { filterCalls.push(['in', col, val]); return mock }
  mock.eq = (col: string, val: string) => { eqCalls.push([col, val]); return mock }
  mock.gte = (col: string, val: string) => { filterCalls.push(['gte', col, val]); return mock }
  mock.lte = (col: string, val: string) => { filterCalls.push(['lte', col, val]); return mock }
  mock.maybeSingle = vi.fn().mockResolvedValue({ data: null })
  // Make the mock thenable so await works on query chains
  mock.then = (resolve: (v: { data: never[] }) => void) => Promise.resolve({ data: [] as never[] }).then(resolve)
  mock._eqCalls = eqCalls
  mock._filterCalls = filterCalls
  return mock
}

function makeYearsMock() {
  const mock = makeQueryMock()
  mock.then = (resolve: (v: { data: never[] }) => void) =>
    Promise.resolve({ data: [{ id: 'fy-1', start_date: '2025-04-01', end_date: '2026-03-31' }] as never[] }).then(resolve)
  return mock
}

describe('data.ts — user_id isolation', () => {
  let queryMock: ReturnType<typeof makeQueryMock>

  beforeEach(() => {
    queryMock = makeQueryMock()
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      // One plan year, 'fy-1', so a reader narrowed to it has dates to filter by.
      from: (table: string) => table === 'fiscal_years' ? makeYearsMock() : queryMock,
    } as never)
  })

  function assertUserIdFilter() {
    const eqCalls = queryMock._eqCalls as [string, string][]
    const userIdCall = eqCalls.find(([col]) => col === 'user_id')
    expect(userIdCall, 'query must include .eq("user_id", ...)').toBeDefined()
    expect(userIdCall![1]).toBe(TEST_USER_ID)
    expect(userIdCall![1]).not.toBe(OTHER_USER_ID)
  }

  it('getAllocations filters by user_id', async () => {
    await getAllocations('fy-1')
    assertUserIdFilter()
  })

  it('getPlanRows filters by user_id', async () => {
    await getPlanRows('fy-1')
    assertUserIdFilter()
  })

  it('getAllocations is stock rows plus the GOLDCASE row, so a PPF, fund or SGB row can never reach a stock feature', async () => {
    await getAllocations('fy-1')
    expect(queryMock._filterCalls as unknown[][]).toContainEqual(['or', 'kind.eq.stock,and(kind.eq.gold,symbol.eq.GOLDCASE)'])
  })

  it('getPlanRows is every row: it does not narrow by kind', async () => {
    await getPlanRows('fy-1')
    expect((queryMock._eqCalls as [string, string][]).some(([col]) => col === 'kind')).toBe(false)
  })

  it('getTransactions filters by user_id', async () => {
    await getTransactions('fy-1')
    assertUserIdFilter()
  })

  it('getTransactions leaves the gold ETFs out; getGoldEtfTransactions reads only them', async () => {
    await getTransactions('fy-1')
    expect(queryMock._filterCalls).toContainEqual(['not', 'symbol', 'in', '(GOLDCASE,GOLDBEES)'])
    await getGoldEtfTransactions('fy-1')
    expect(queryMock._filterCalls).toContainEqual(['in', 'symbol', ['GOLDCASE', 'GOLDBEES']])
  })

  it('a FY\'s trades are picked by trade date, not by a stored year', async () => {
    for (const read of [getTransactions, getGoldEtfTransactions]) {
      (queryMock._filterCalls as unknown[][]).length = 0
      await read('fy-1')
      expect(queryMock._filterCalls).toContainEqual(['gte', 'trade_date', '2025-04-01'])
      expect(queryMock._filterCalls).toContainEqual(['lte', 'trade_date', '2026-03-31'])
    }
    expect((queryMock._eqCalls as [string, string][]).some(([col]) => col === 'fy_id')).toBe(false)
  })

  it('with no FY every trade is read; an unknown FY reads none', async () => {
    await getTransactions()
    expect((queryMock._filterCalls as unknown[][]).some(([op]) => op === 'gte')).toBe(false)
    ;(queryMock._filterCalls as unknown[][]).length = 0
    expect(await getTransactions('fy-missing')).toEqual([])
    expect(queryMock._filterCalls).toEqual([])
  })

  it('getGoldEtfTransactions filters by user_id', async () => {
    await getGoldEtfTransactions('fy-1')
    assertUserIdFilter()
  })

  it('getTransactionsBySymbol filters by user_id', async () => {
    await getTransactionsBySymbol('ITC')
    assertUserIdFilter()
  })

  it('getTradeSymbols reads the caller\'s stock-priced plan rows and trades', async () => {
    await getTradeSymbols()
    assertUserIdFilter()
    expect(queryMock._filterCalls).toContainEqual(['or', 'kind.eq.stock,and(kind.eq.gold,symbol.eq.GOLDCASE)'])
  })

  it('getBuyTranches filters by user_id', async () => {
    await getBuyTranches('fy-1')
    assertUserIdFilter()
  })
})

function mkFY(label: string, start: string, end: string): FiscalYear {
  return {
    id: `fy-${label}`, user_id: 'u1', label,
    start_date: start, end_date: end,
    total_budget_inr: 1_000_000,
    carryover_inr: 0,
    deploy_capital_inr: null, equity_pct: 100, debt_pct: 0, gold_pct: 0,
  }
}

const FY24 = mkFY('FY24', '2023-04-01', '2024-03-31')
const FY25 = mkFY('FY25', '2024-04-01', '2025-03-31')
const FY26 = mkFY('FY26', '2025-04-01', '2026-03-31')

describe('getCurrentFY', () => {
  it('returns null for empty array', () => {
    expect(getCurrentFY([])).toBeNull()
  })

  it('returns matching FY when fyParam matches a label', () => {
    expect(getCurrentFY([FY24, FY25, FY26], 'FY25')).toBe(FY25)
  })

  it('falls back to most recent FY when fyParam does not match', () => {
    expect(getCurrentFY([FY24, FY25, FY26], 'FY99')).toBe(FY26)
  })

  it('returns single-element array when fyParam does not match', () => {
    expect(getCurrentFY([FY25], 'FY99')).toBe(FY25)
  })

  it('finds current FY by today date when no fyParam', () => {
    // FY26 covers 2025-04-01 to 2026-03-31; today (2026-04-07) is in FY27 if it existed
    // Use a range that definitely contains today
    const fyNow = mkFY('FYNOW', '2020-01-01', '2099-12-31')
    expect(getCurrentFY([FY24, FY25, fyNow], undefined)).toBe(fyNow)
  })

  it('falls back to most recent FY when no FY contains today', () => {
    // All FYs are in the past (well before 2026-04-07)
    const oldFY1 = mkFY('OLD1', '2010-04-01', '2011-03-31')
    const oldFY2 = mkFY('OLD2', '2011-04-01', '2012-03-31')
    // Array is ordered ascending by start_date; most recent = last element
    const result = getCurrentFY([oldFY1, oldFY2], undefined)
    expect(result).toBe(oldFY2)
  })
})

// --- getMFNavs ---

type NavRow = { scheme_code: string; nav: number | string; prev_nav: number | string | null; nav_date: string }

// mf_navs query only chains .select()/.in() — public table, no user_id filter.
function makeMfNavsMock(rows: NavRow[]) {
  const mock: Record<string, unknown> = {}
  const chain = () => mock
  mock.select = chain
  mock.in = chain
  mock.then = (resolve: (v: { data: NavRow[] }) => void) => Promise.resolve({ data: rows }).then(resolve)
  return mock
}

describe('getMFNavs', () => {
  it('returns {} without querying when no scheme codes given', async () => {
    const fromSpy = vi.fn()
    vi.mocked(createSupabaseServiceClient).mockReturnValue({ from: fromSpy } as never)
    const result = await getMFNavs([])
    expect(result).toEqual({})
    expect(fromSpy).not.toHaveBeenCalled()
  })

  it('keys rows by scheme code and maps column names', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: () => makeMfNavsMock([{ scheme_code: '100001', nav: 50, prev_nav: 49, nav_date: '2026-09-22' }]),
    } as never)
    expect(await getMFNavs(['100001'])).toEqual({ '100001': { nav: 50, prevNav: 49, navDate: '2026-09-22' } })
  })

  it('keeps a null prev_nav null and coerces numeric strings to numbers', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: () => makeMfNavsMock([{ scheme_code: '100001', nav: '50.1234', prev_nav: null, nav_date: '2026-09-22' }]),
    } as never)
    const result = await getMFNavs(['100001'])
    expect(result['100001'].nav).toBe(50.1234)
    expect(result['100001'].prevNav).toBeNull()
  })

  it('omits schemes with no saved row', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: () => makeMfNavsMock([]),
    } as never)
    expect(await getMFNavs(['100001'])).toEqual({})
  })
})

// --- getStockPrices ---

type PriceRow = { symbol: string; cmp: number | string; prev_close: number | string | null; fetched_at: string }

// stock_prices query only chains .select()/.in() — public table, no user_id filter.
function makeStockPricesMock(rows: PriceRow[]) {
  const mock: Record<string, unknown> = {}
  const chain = () => mock
  mock.select = chain
  mock.in = chain
  mock.then = (resolve: (v: { data: PriceRow[] }) => void) => Promise.resolve({ data: rows }).then(resolve)
  return mock
}

describe('getStockPrices', () => {
  it('returns {} without querying when no symbols given', async () => {
    const fromSpy = vi.fn()
    vi.mocked(createSupabaseServiceClient).mockReturnValue({ from: fromSpy } as never)
    expect(await getStockPrices([])).toEqual({})
    expect(fromSpy).not.toHaveBeenCalled()
  })

  it('keys rows by symbol and maps column names', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: () => makeStockPricesMock([
        { symbol: 'TCS', cmp: 4000, prev_close: 3950, fetched_at: '2026-09-26T10:00:00+00:00' },
      ]),
    } as never)
    expect(await getStockPrices(['TCS'])).toEqual({
      TCS: { cmp: 4000, prevClose: 3950, fetchedAt: '2026-09-26T10:00:00+00:00' },
    })
  })

  it('keeps a null prev_close null and coerces numeric strings to numbers', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: () => makeStockPricesMock([
        { symbol: 'CAMS', cmp: '812.5000', prev_close: null, fetched_at: '2026-09-26T10:00:00+00:00' },
      ]),
    } as never)
    const result = await getStockPrices(['CAMS'])
    expect(result.CAMS.cmp).toBe(812.5)
    expect(result.CAMS.prevClose).toBeNull()
  })

  it('omits symbols with no saved row', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: () => makeStockPricesMock([]),
    } as never)
    expect(await getStockPrices(['NEWCO'])).toEqual({})
  })
})

// --- cache keys / tags / revalidate ---
// unstable_cache keys ignore the query, so a changed key part is a cache bust and a changed tag
// breaks revalidateTag — pin every fetcher's spec.

describe('data.ts — cached fetcher specs', () => {
  const expected = [
    { key: ['buy_band_snapshots'], revalidate: 300, tags: ['buy_band_snapshots'] },
    { key: ['buy_band_snapshots_two'], revalidate: 300, tags: ['buy_band_snapshots'] },
    { key: ['buy_bands'], revalidate: 300, tags: ['buy_bands'] },
    { key: ['buy_tranches'], revalidate: 120, tags: ['buy_tranches'] },
    { key: ['dividend_transactions'], revalidate: 300, tags: ['dividend_transactions'] },
    { key: ['dividend_transactions_all'], revalidate: 300, tags: ['dividend_transactions'] },
    { key: ['epf_transactions', 'wage_month'], revalidate: 3600, tags: ['epf_transactions'] },
    { key: ['fiscal_years', 'no_stored_carryover'], revalidate: 3600, tags: ['fiscal_years'] },
    { key: ['mf_funds'], revalidate: 3600, tags: ['mf_funds'] },
    { key: ['mf_transactions'], revalidate: 3600, tags: ['mf_transactions'] },
    { key: ['ppf_balance_override'], revalidate: 3600, tags: ['ppf_balance_override'] },
    { key: ['ppf_transactions'], revalidate: 3600, tags: ['ppf_transactions'] },
    { key: ['sgb_transactions'], revalidate: 3600, tags: ['sgb_transactions'] },
    { key: ['transactions', 'by_trade_date'], revalidate: 3600, tags: ['transactions'] },
    { key: ['transactions_gold_etf', 'by_trade_date'], revalidate: 3600, tags: ['transactions'] },
    { key: ['transactions_by_symbol', 'by_trade_date'], revalidate: 3600, tags: ['transactions'] },
  ]

  it('registers each cached fetcher with its key, revalidate and tags', () => {
    const byKey = (a: { key: string[] }, b: { key: string[] }) => a.key.join().localeCompare(b.key.join())
    expect([...cacheCalls].sort(byKey)).toEqual([...expected].sort(byKey))
  })
})

describe('data.ts — signed out', () => {
  function signedOut() {
    vi.mocked(createSupabaseServerClient).mockResolvedValueOnce({
      auth: { getClaims: vi.fn().mockResolvedValue({ data: null }) },
    } as never)
  }

  it('returns [] from a cached list fetcher without querying', async () => {
    const from = vi.fn()
    vi.mocked(createSupabaseServiceClient).mockReturnValue({ from } as never)
    signedOut()
    expect(await getFiscalYears()).toEqual([])
    expect(from).not.toHaveBeenCalled()
  })

  it('returns the declared fallback from uncached and nullable fetchers', async () => {
    const from = vi.fn()
    vi.mocked(createSupabaseServiceClient).mockReturnValue({ from } as never)
    signedOut()
    expect(await getAIKeyStatus()).toEqual({ hasKey: false })
    signedOut()
    expect(await getInvestabilityForSymbol('ABC')).toBeNull()
    expect(from).not.toHaveBeenCalled()
  })
})

// --- carryover ---

/** Rows by table; the filters honoured are the `transactions` ones: stocks vs gold ETFs, and the date range. */
function makeTablesMock(tables: Record<string, unknown[]>) {
  return {
    from: (table: string) => {
      let rows = (tables[table] ?? []) as { symbol?: string; trade_date?: string }[]
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.order = () => b
      b.eq = () => b
      b.gte = (_col: string, val: string) => { rows = rows.filter(r => r.trade_date! >= val); return b }
      b.lte = (_col: string, val: string) => { rows = rows.filter(r => r.trade_date! <= val); return b }
      b.not = () => { rows = rows.filter(r => r.symbol !== 'GOLDCASE'); return b }
      b.in = (col: string) => { if (col === 'symbol') rows = rows.filter(r => r.symbol === 'GOLDCASE'); return b }
      b.range = ((from: number) => Promise.resolve({ data: rows.slice(from) })) as never
      b.then = (resolve: (v: { data: unknown[] }) => void) => Promise.resolve({ data: rows }).then(resolve)
      return b
    },
  }
}

describe('getFiscalYears carryover', () => {
  const year = (id: string, y: number) => ({ id, label: id, start_date: `${y}-04-01`, end_date: `${y + 1}-03-31`, total_budget_inr: 1_000_000, equity_pct: 100, debt_pct: 0, gold_pct: 0 })

  it('passes on what the ended year did not deploy, counting every sale', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue(makeTablesMock({
      fiscal_years: [year('old', 2020), year('new', 2021)],
      transactions: [
        { trade_date: '2020-05-01', symbol: 'AAA', trade_type: 'buy', amount: 500_000 },
        { trade_date: '2021-03-31', symbol: 'BBB', trade_type: 'sell', amount: 200_000 },   // not in any plan
        { trade_date: '2020-04-01', symbol: 'GOLDCASE', trade_type: 'buy', amount: 100_000 },
        { trade_date: '2021-04-01', symbol: 'AAA', trade_type: 'buy', amount: 700_000 },   // next year's
      ],
      ppf_transactions: [{ trade_date: '2020-06-01', trade_type: 'deposit', amount: 50_000 }],
      mf_transactions: [{ trade_date: '2020-07-01', trade_type: 'sell', units: 1, amount: 30_000 }],
      sgb_transactions: [
        { trade_date: '2020-08-01', trade_type: 'buy', gold_type: 'sgb', grams: 1, amount: 20_000 },
        { trade_date: '2020-08-01', trade_type: 'buy', gold_type: 'physical', grams: 1, amount: 900_000 },
      ],
    }) as never)
    const years = await getFiscalYears()
    // deployed: 500k - 200k + 100k + 50k - 30k + 20k = 440k
    expect(years.map(y => y.carryover_inr)).toEqual([0, 560_000])
  })
})

describe('getFxRateOn', () => {
  function mockRates(rows: { rate: string }[]) {
    const lte = vi.fn(() => ({ order: () => ({ limit: async () => ({ data: rows }) }) }))
    vi.mocked(createSupabaseServiceClient).mockReturnValue({ from: () => ({ select: () => ({ eq: () => ({ lte }) }) }) } as never)
    return lte
  }

  it('asks for the latest rate on or before the date, whatever the history length', async () => {
    const lte = mockRates([{ rate: '83.1000' }])
    expect(await getFxRateOn('2026-10-04')).toBe(83.1)
    expect(lte).toHaveBeenCalledWith('rate_date', '2026-10-04')
  })

  it('is null before the first known rate', async () => {
    mockRates([])
    expect(await getFxRateOn('2000-01-01')).toBeNull()
  })
})

describe('a failed read', () => {
  // It must reject, so that `unstable_cache` keeps nothing; an empty result would be cached and shown as data.
  it.each([
    ['a plain read', () => getBuyBands()],
    ['a paged read', () => getTransactionsBySymbol('TCS')],
    ['the plan years', () => getFiscalYears()],
  ])('%s throws rather than returning empty', async (_name, read) => {
    const failing = makeQueryMock()
    failing.then = ((resolve: (v: unknown) => void) => Promise.resolve({ data: null, error: { message: 'db down' } }).then(resolve)) as never
    failing.range = () => failing
    vi.mocked(createSupabaseServiceClient).mockReturnValue({ from: () => failing } as never)
    await expect(read()).rejects.toThrow('db down')
  })
})
