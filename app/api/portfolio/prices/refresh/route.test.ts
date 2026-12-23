import { beforeEach, describe, expect, it, vi } from 'vitest'

const createSupabaseServerClient = vi.fn()
const createSupabaseServiceClient = vi.fn()
const getStockPrices = vi.fn()
const fetchCmpBatch = vi.fn()
const fetchGoldPrice = vi.fn()
const ensureStocks = vi.fn()
const fetchUsdInrRecent = vi.fn()
const syncMfNav = vi.fn()
const fetchDailyCloses = vi.fn()
const goldCloses = vi.fn()
const fetchHoldingCloses = vi.fn()

vi.mock('@/lib/supabase-server', () => ({ createSupabaseServerClient }))
vi.mock('@/lib/supabase-service', () => ({ createSupabaseServiceClient }))
vi.mock('@/lib/data', () => ({ getStockPrices }))
vi.mock('@/lib/stock-master', () => ({ ensureStocks }))
vi.mock('@/lib/market-data', () => ({ fetchCmpBatch, fetchGoldPrice, fetchUsdInrRecent, fetchDailyCloses, goldCloses }))
vi.mock('@/lib/close-sources', () => ({ fetchHoldingCloses }))
vi.mock('@/lib/mf-nav-sync', () => ({ syncMfNav }))

import { GOLD_PRICE_KEY } from '@/lib/stock-prices'
import { USDINR_PRICE_KEY } from '@/lib/fx'

const CLOSES = { on: '2026-10-09', bars: [['2026-10-07', 1], ['2026-10-08', 2]] }

type Txn = { symbol: string; trade_date: string; trade_type: 'buy' | 'sell'; quantity: number; amount: number }

function setup({
  user = { id: 'user-1' } as { id: string } | null,
  txns = [] as Txn[],
  txnError = null as { message: string } | null,
  upsertError = null as { message: string } | null,
  goldRows = [] as { id: string }[],
  goldError = null as { message: string } | null,
  mfFundRows = [] as { id: string }[],
  mfFundError = null as { message: string } | null,
} = {}) {
  createSupabaseServerClient.mockResolvedValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) },
  })
  const upsert = vi.fn().mockResolvedValue({ error: upsertError })
  // One page of `txns`, then an empty one.
  const range = vi.fn(async (from: number) => ({ data: txnError ? null : txns.slice(from), error: txnError }))
  const eq = vi.fn(() => ({ order: () => ({ range }) }))
  const select = vi.fn(() => ({ eq }))
  const goldLimit = vi.fn().mockResolvedValue({ data: goldError ? null : goldRows, error: goldError })
  const goldEq = vi.fn(() => ({ limit: goldLimit }))
  const goldSelect = vi.fn(() => ({ eq: goldEq }))
  const mfLimit = vi.fn().mockResolvedValue({ data: mfFundError ? null : mfFundRows, error: mfFundError })
  const mfEq = vi.fn(() => ({ limit: mfLimit }))
  const mfSelect = vi.fn(() => ({ eq: mfEq }))
  const service = {
    from: vi.fn((table: string) => {
      if (table === 'transactions') return { select }
      if (table === 'sgb_transactions') return { select: goldSelect }
      if (table === 'mf_funds') return { select: mfSelect }
      return { upsert }
    }),
  }
  createSupabaseServiceClient.mockReturnValue(service)
  return { upsert, select, eq, goldSelect, goldEq, mfSelect, mfEq, service }
}

async function post() {
  const { POST } = await import('./route')
  return POST()
}

const buy = (symbol: string, quantity = 10): Txn => ({ symbol, trade_date: '2026-01-01', trade_type: 'buy', quantity, amount: quantity * 100 })

describe('POST /api/portfolio/prices/refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getStockPrices.mockResolvedValue({})
    fetchGoldPrice.mockResolvedValue(null)
    syncMfNav.mockResolvedValue(undefined)
    // The master resolves every symbol to NSE unless a test says otherwise (VUAA is the USD LSE line).
    ensureStocks.mockImplementation(async (symbols: string[]) => Object.fromEntries(symbols.map(s => [s, {
      symbol: s, yahooSymbol: s === 'VUAA' ? 'VUAA.L' : `${s}.NS`, currency: s === 'VUAA' ? 'USD' : 'INR',
    }])))
    fetchUsdInrRecent.mockResolvedValue([])
    // Every series is there except the Nifty's, so a test sees only the rows it is about.
    fetchDailyCloses.mockImplementation(async (symbol: string) => symbol === '^NSEI' ? null : CLOSES)
    goldCloses.mockReturnValue(CLOSES)
    fetchHoldingCloses.mockImplementation(async (targets: { symbol: string }[]) => targets.map(t => [t.symbol, CLOSES]))
  })

  it('returns 401 and touches nothing when signed out', async () => {
    const { upsert } = setup({ user: null })
    const res = await post()
    expect(res.status).toBe(401)
    expect(fetchCmpBatch).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
  })

  it("reads only the caller's own transactions, with specific columns", async () => {
    const { select, eq } = setup({ txns: [buy('TCS')] })
    fetchCmpBatch.mockResolvedValue({ prices: { TCS: 4000 }, prevClose: { TCS: 3950 } })
    await post()
    expect(select).toHaveBeenCalledWith('symbol, trade_date, trade_type, quantity, amount')
    expect(eq).toHaveBeenCalledWith('user_id', 'user-1')
  })

  it('fetches held symbols only and upserts a row per symbol that returned a price', async () => {
    const { upsert } = setup({
      txns: [
        buy('TCS'),
        buy('CAMS'),
        buy('SOLD'),
        { symbol: 'SOLD', trade_date: '2026-02-01', trade_type: 'sell', quantity: 10, amount: 1000 },
      ],
    })
    fetchCmpBatch.mockResolvedValue({ prices: { TCS: 4000, CAMS: 800 }, prevClose: { TCS: 3950, CAMS: null } })

    const res = await post()
    const body = await res.json()

    expect(fetchCmpBatch).toHaveBeenCalledWith([
      { symbol: 'CAMS', yahooSymbol: 'CAMS.NS' },
      { symbol: 'TCS', yahooSymbol: 'TCS.NS' },
    ])
    const [rows, opts] = upsert.mock.calls[0]
    expect(opts).toEqual({ onConflict: 'symbol' })
    expect(rows).toEqual([
      expect.objectContaining({ symbol: 'CAMS', cmp: 800,  prev_close: null }),
      expect.objectContaining({ symbol: 'TCS',  cmp: 4000, prev_close: 3950 }),
    ])
    expect(body.stocks).toEqual({ requested: 2, updated: 2, moved: 2, failed: [] })
    expect(body.gold).toBe('skipped')
    expect(typeof body.fetchedAt).toBe('string')
  })

  it('never writes a row for a symbol Yahoo returned nothing for, and reports it failed', async () => {
    const { upsert } = setup({ txns: [buy('TCS'), buy('CAMS')] })
    fetchCmpBatch.mockResolvedValue({ prices: { TCS: 4000 }, prevClose: { TCS: 3950 } })

    const body = await (await post()).json()

    const [rows] = upsert.mock.calls[0]
    expect(rows.map((r: { symbol: string }) => r.symbol)).toEqual(['TCS'])
    expect(body.stocks.failed).toEqual(['CAMS'])
    expect(body.stocks.updated).toBe(1)
  })

  it('does not upsert at all when every fetch failed, and still answers 200', async () => {
    const { upsert } = setup({ txns: [buy('TCS')] })
    fetchCmpBatch.mockResolvedValue({ prices: {}, prevClose: {} })
    const res = await post()
    expect(res.status).toBe(200)
    expect(upsert).not.toHaveBeenCalled()
    expect((await res.json()).stocks).toEqual({ requested: 1, updated: 0, moved: 0, failed: ['TCS'] })
  })

  it('makes no market-data call and no write when there are no holdings', async () => {
    const { upsert } = setup({ txns: [] })
    const res = await post()
    expect(fetchCmpBatch).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
    expect((await res.json()).stocks).toEqual({ requested: 0, updated: 0, moved: 0, failed: [] })
  })

  it('returns 500 when the upsert fails', async () => {
    setup({ txns: [buy('TCS')], upsertError: { message: 'boom' } })
    fetchCmpBatch.mockResolvedValue({ prices: { TCS: 4000 }, prevClose: {} })
    const res = await post()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'boom' })
  })

  it('returns 500 when the transactions read fails', async () => {
    setup({ txnError: { message: 'db down' } })
    const res = await post()
    expect(res.status).toBe(500)
    expect(fetchCmpBatch).not.toHaveBeenCalled()
  })

  describe('gold', () => {
    const goldHolder = { goldRows: [{ id: 'g1' }] }

    it("checks only the caller's own gold transactions, one row is enough", async () => {
      const { goldSelect, goldEq } = setup(goldHolder)
      fetchGoldPrice.mockResolvedValue({ pricePerGram: 9000, prevPricePerGram: 8900 })
      await post()
      expect(goldSelect).toHaveBeenCalledWith('id')
      expect(goldEq).toHaveBeenCalledWith('user_id', 'user-1')
    })

    it('fetches gold and saves it under the reserved key in the same upsert as the stocks', async () => {
      const { upsert } = setup({ ...goldHolder, txns: [buy('TCS')] })
      fetchCmpBatch.mockResolvedValue({ prices: { TCS: 4000 }, prevClose: { TCS: 3950 } })
      fetchGoldPrice.mockResolvedValue({ pricePerGram: 9000, prevPricePerGram: 8900 })

      const body = await (await post()).json()

      expect(upsert).toHaveBeenCalledTimes(1)
      const [rows] = upsert.mock.calls[0]
      expect(rows).toEqual([
        expect.objectContaining({ symbol: 'TCS', cmp: 4000 }),
        expect.objectContaining({ symbol: GOLD_PRICE_KEY, cmp: 9000, prev_close: 8900 }),
      ])
      expect(body.gold).toBe('updated')
      // gold is not counted among the stock figures
      expect(body.stocks).toEqual({ requested: 1, updated: 1, moved: 1, failed: [] })
    })

    it('saves gold with no prior price when Yahoo gave none', async () => {
      const { upsert } = setup(goldHolder)
      fetchGoldPrice.mockResolvedValue({ pricePerGram: 9000, prevPricePerGram: null })
      await post()
      expect(upsert.mock.calls[0][0]).toEqual([
        expect.objectContaining({ symbol: GOLD_PRICE_KEY, cmp: 9000, prev_close: null }),
      ])
    })

    it('saves gold even when the caller holds no stocks', async () => {
      const { upsert } = setup({ ...goldHolder, txns: [] })
      fetchGoldPrice.mockResolvedValue({ pricePerGram: 9000, prevPricePerGram: 8900 })
      const body = await (await post()).json()
      expect(fetchCmpBatch).not.toHaveBeenCalled()
      expect(upsert).toHaveBeenCalledTimes(1)
      expect(body.gold).toBe('updated')
    })

    it('never writes a gold row when the gold fetch fails, and stocks still save', async () => {
      const { upsert } = setup({ ...goldHolder, txns: [buy('TCS')] })
      fetchCmpBatch.mockResolvedValue({ prices: { TCS: 4000 }, prevClose: {} })
      fetchGoldPrice.mockResolvedValue(null)

      const res = await post()
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(upsert.mock.calls[0][0].map((r: { symbol: string }) => r.symbol)).toEqual(['TCS'])
      expect(body.gold).toBe('failed')
    })

    it('does not upsert at all when gold failed and there is nothing else to save', async () => {
      const { upsert } = setup(goldHolder)
      fetchGoldPrice.mockResolvedValue(null)
      const res = await post()
      expect(upsert).not.toHaveBeenCalled()
      expect((await res.json()).gold).toBe('failed')
    })

    it('makes no gold call when the caller has no gold transactions', async () => {
      setup({ goldRows: [] })
      const body = await (await post()).json()
      expect(fetchGoldPrice).not.toHaveBeenCalled()
      expect(body.gold).toBe('skipped')
    })

    it('returns 500 when the gold transactions read fails', async () => {
      setup({ goldError: { message: 'db down' } })
      const res = await post()
      expect(res.status).toBe(500)
      expect(fetchGoldPrice).not.toHaveBeenCalled()
    })
  })
  describe('MF NAV sync', () => {
    const mfHolder = { mfFundRows: [{ id: 'f1' }] }

    it("checks only the caller's own funds, one row is enough", async () => {
      const { mfSelect, mfEq } = setup(mfHolder)
      await post()
      expect(mfSelect).toHaveBeenCalledWith('id')
      expect(mfEq).toHaveBeenCalledWith('user_id', 'user-1')
    })

    it('syncs NAVs with the service client when the caller has funds', async () => {
      const { service } = setup(mfHolder)
      await post()
      expect(syncMfNav).toHaveBeenCalledTimes(1)
      expect(syncMfNav).toHaveBeenCalledWith(service)
    })

    it('syncs even when the caller holds no stocks or gold', async () => {
      const { upsert } = setup({ ...mfHolder, txns: [] })
      const res = await post()
      expect(res.status).toBe(200)
      expect(syncMfNav).toHaveBeenCalledTimes(1)
      expect(upsert).not.toHaveBeenCalled()
    })

    it('makes no AMFI call when the caller has no funds', async () => {
      setup({ mfFundRows: [] })
      await post()
      expect(syncMfNav).not.toHaveBeenCalled()
    })

    it('still saves stock prices and answers 200 when the sync fails', async () => {
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      const { upsert } = setup({ ...mfHolder, txns: [buy('TCS')] })
      fetchCmpBatch.mockResolvedValue({ prices: { TCS: 4000 }, prevClose: { TCS: 3950 } })
      syncMfNav.mockRejectedValue(new Error('AMFI down'))

      const res = await post()

      expect(res.status).toBe(200)
      expect(upsert.mock.calls[0][0].map((r: { symbol: string }) => r.symbol)).toEqual(['TCS'])
      expect(errorLog).toHaveBeenCalled()
      errorLog.mockRestore()
    })

    it('adds no NAV figures to the response', async () => {
      setup({ ...mfHolder, txns: [buy('TCS')] })
      fetchCmpBatch.mockResolvedValue({ prices: { TCS: 4000 }, prevClose: {} })
      expect(Object.keys(await (await post()).json()).sort()).toEqual(['fetchedAt', 'gold', 'market', 'stocks', 'us'])
    })

    it('returns 500 when the funds read fails, before fetching anything', async () => {
      setup({ mfFundError: { message: 'db down' } })
      const res = await post()
      expect(res.status).toBe(500)
      expect(syncMfNav).not.toHaveBeenCalled()
      expect(fetchCmpBatch).not.toHaveBeenCalled()
    })
  })

  it('USD holdings: priced through the same batch under the plain symbol, USD->INR to stock_prices, with the prior close', async () => {
    const { upsert } = setup({ txns: [buy('VUAA')] })
    fetchCmpBatch.mockResolvedValue({ prices: { VUAA: 110 }, prevClose: { VUAA: 109 } })
    fetchUsdInrRecent.mockResolvedValue([
      { rate_date: '2026-10-07', rate: 83.0 },
      { rate_date: '2026-10-08', rate: 83.5 },
    ])

    const body = await (await post()).json()

    expect(fetchCmpBatch).toHaveBeenCalledWith([{ symbol: 'VUAA', yahooSymbol: 'VUAA.L' }])
    const priceCall = upsert.mock.calls.find(([, o]) => o.onConflict === 'symbol')!
    expect(priceCall[0]).toEqual([
      expect.objectContaining({ symbol: 'VUAA', cmp: 110, prev_close: 109 }),
      expect.objectContaining({ symbol: USDINR_PRICE_KEY, cmp: 83.5, prev_close: 83.0 }),
    ])
    expect(body.us).toEqual({ requested: 1, updated: 1, fx: 'updated' })
    expect(body.stocks).toEqual({ requested: 0, updated: 0, moved: 0, failed: [] })
  })

  it('an INR-only portfolio never fetches FX', async () => {
    setup({ txns: [buy('TCS')] })
    fetchCmpBatch.mockResolvedValue({ prices: { TCS: 4000 }, prevClose: {} })
    const body = await (await post()).json()
    expect(fetchUsdInrRecent).not.toHaveBeenCalled()
    expect(body.us).toEqual({ requested: 0, updated: 0, fx: 'skipped' })
  })

  it('a symbol with no master row is never fetched or guessed, and is reported failed', async () => {
    const { upsert } = setup({ txns: [buy('TCS'), buy('NEWCO')] })
    ensureStocks.mockResolvedValue({ TCS: { symbol: 'TCS', yahooSymbol: 'TCS.NS' } })
    fetchCmpBatch.mockResolvedValue({ prices: { TCS: 4000 }, prevClose: {} })

    const body = await (await post()).json()

    expect(fetchCmpBatch).toHaveBeenCalledWith([{ symbol: 'TCS', yahooSymbol: 'TCS.NS' }])
    expect(upsert.mock.calls[0][0].map((r: { symbol: string }) => r.symbol)).toEqual(['TCS'])
    expect(body.stocks.failed).toEqual(['NEWCO'])
  })

  it('USD holdings: reports a failed quote and a failed FX fetch so the client can show Retry', async () => {
    setup({ txns: [buy('VUAA')] })
    fetchCmpBatch.mockResolvedValue({ prices: {}, prevClose: {} })
    fetchUsdInrRecent.mockResolvedValue([])
    const body = await (await post()).json()
    expect(body.us).toEqual({ requested: 1, updated: 0, fx: 'failed' })
  })
  describe('daily closes', () => {
    it('saves each row with its closes, and the Nifty\'s as the trading days', async () => {
      fetchDailyCloses.mockResolvedValue(CLOSES)
      const { upsert } = setup({ txns: [buy('TCS')] })
      fetchCmpBatch.mockResolvedValue({ prices: { TCS: 4000 }, prevClose: {} })
      const body = await (await post()).json()
      expect(fetchHoldingCloses).toHaveBeenCalledWith([{ symbol: 'TCS', yahooSymbol: 'TCS.NS' }])
      expect(upsert.mock.calls[0][0]).toEqual([
        expect.objectContaining({ symbol: 'TCS', closes: CLOSES }),
        expect.objectContaining({ symbol: '_NIFTY', cmp: 2, prev_close: 1, closes: CLOSES }),
      ])
      expect(body.market).toBe('updated')
    })

    it('a symbol whose closes failed is written apart, keeping its saved closes, and reported failed', async () => {
      fetchHoldingCloses.mockResolvedValue([['CAMS', null], ['TCS', CLOSES]])
      const { upsert } = setup({ txns: [buy('TCS'), buy('CAMS')] })
      fetchCmpBatch.mockResolvedValue({ prices: { TCS: 4000, CAMS: 800 }, prevClose: {} })
      const body = await (await post()).json()
      expect(upsert).toHaveBeenCalledTimes(2)
      const without = upsert.mock.calls[1][0]
      expect(without.map((r: { symbol: string }) => r.symbol)).toEqual(['CAMS'])
      expect(without[0]).not.toHaveProperty('closes')
      expect(body.stocks).toMatchObject({ requested: 2, updated: 1, failed: ['CAMS'] })
    })

    it('fetches the closes of a position sold lately, and does not report it', async () => {
      const today = new Date().toISOString().slice(0, 10)
      setup({ txns: [buy('TCS'), { symbol: 'TCS', trade_date: today, trade_type: 'sell', quantity: 10, amount: 1000 }] })
      fetchCmpBatch.mockResolvedValue({ prices: {}, prevClose: {} })
      const body = await (await post()).json()
      expect(fetchCmpBatch).toHaveBeenCalledWith([{ symbol: 'TCS', yahooSymbol: 'TCS.NS' }])
      expect(body.stocks.failed).toEqual([])
    })
  })

})
