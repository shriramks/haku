import { beforeEach, describe, expect, it, vi } from 'vitest'

const { createSupabaseServerClient, fetchGoldInputs, generateTranchesForSymbol, revalidateTag } = vi.hoisted(() => ({
  createSupabaseServerClient: vi.fn(), fetchGoldInputs: vi.fn(), generateTranchesForSymbol: vi.fn(), revalidateTag: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidateTag }))
vi.mock('@/lib/supabase-server', () => ({ createSupabaseServerClient }))
vi.mock('@/lib/data', () => ({ getStockPrices: vi.fn(async () => ({})) }))
vi.mock('@/lib/screener', () => ({ fetchScreenerData: vi.fn() }))
vi.mock('@/lib/tranche-pipeline', () => ({ generateTranchesForSymbol }))
vi.mock('@/app/actions', () => ({ saveSnapshotIfChanged: vi.fn() }))
vi.mock('@/lib/band-generate', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/band-generate')>()), fetchGoldInputs }))
const { fetchSp500Eps, fetchSp500Level, fetchCmp } = vi.hoisted(() => ({ fetchSp500Eps: vi.fn(), fetchSp500Level: vi.fn(), fetchCmp: vi.fn() }))
vi.mock('@/lib/dqydj', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/dqydj')>()), fetchSp500Eps }))
vi.mock('@/lib/market-data', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/market-data')>()), fetchSp500Level, fetchCmp }))
vi.mock('@/lib/stock-master', () => ({ ensureStocks: vi.fn(async () => ({ VUAA: { yahooSymbol: 'VUAA.L' } })) }))

import { POST } from './route'

const weeks = (n: number) => Array.from({ length: n }, (_, i) =>
  new Date(Date.UTC(2026, 10, 30) - (n - i) * 7 * 86_400_000).toISOString().slice(0, 10))
const series = (n: number, close: number, price: number) => ({ closes: weeks(n).map(weekStart => ({ weekStart, close })), price, asOf: new Date().toISOString() })
const goodInputs = () => ({ trend: series(260, 100, 100), fund: series(30, 20, 20), nifty: 26_100, goldPerGram: 9_000, now: new Date() })

function setup(alloc: { category: string | null; kind: string } | null, existing: Record<string, unknown> | null = null) {
  const upsert = vi.fn((payload: Record<string, unknown>) => ({ select: () => ({ single: async () => ({ data: { id: 'b1', ...payload }, error: null }) }) }))
  const builder = (table: string) => {
    const b: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'limit']) b[m] = () => b
    b.single = async () => ({ data: table === 'stock_allocations' ? alloc : null, error: null })
    b.maybeSingle = async () => ({ data: table === 'buy_bands' ? existing : null, error: null })
    b.upsert = upsert
    return b
  }
  createSupabaseServerClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    from: builder,
  })
  return { upsert }
}

const post = (symbol: string, body: object = { action: 'bands' }) =>
  POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ symbol }) })

describe('POST /api/bands/generate/[symbol] — gold ETF', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchGoldInputs.mockResolvedValue(goodInputs())
  })

  it('banding GOLDCASE needs no stock category: it stores one buy_bands snapshot and leaves the buy levels alone', async () => {
    const { upsert } = setup({ category: null, kind: 'gold' })
    const res = await post('goldcase')
    expect(res.status).toBe(200)
    expect(upsert).toHaveBeenCalledTimes(1)
    expect(upsert.mock.calls[0][0]).toMatchObject({
      user_id: 'u1', symbol: 'GOLDCASE', buy_low: 19.2, buy_high: 21, mid_low: 21, mid_high: 30, trim_price: 30, cmp: 20,
      index_level: 26_100, gold_per_gram: 9_000, trend_ma200w: 100,
    })
    expect(generateTranchesForSymbol).not.toHaveBeenCalled()
    expect(revalidateTag).toHaveBeenCalledWith('buy_bands', { expire: 0 })
    const json = await res.json()
    expect(json.band.symbol).toBe('GOLDCASE')
    expect(json.tranches).toBeUndefined()
  })

  it('a failed Part E guard writes nothing and keeps the last bands', async () => {
    const { upsert } = setup({ category: null, kind: 'gold' })
    fetchGoldInputs.mockResolvedValue({ ...goodInputs(), nifty: 9_000 * 6 })   // ratio 6, outside 1.23 .. 5.22
    const res = await post('GOLDCASE')
    expect(res.status).toBe(422)
    expect((await res.json()).error).toMatch(/ratio/)
    expect(upsert).not.toHaveBeenCalled()
    expect(generateTranchesForSymbol).not.toHaveBeenCalled()
  })

  it('a failed feed is a 502 naming it, with nothing written', async () => {
    const { upsert } = setup({ category: null, kind: 'gold' })
    fetchGoldInputs.mockRejectedValue(new Error('No Nifty 50 level'))
    const res = await post('GOLDCASE')
    expect(res.status).toBe(502)
    expect((await res.json()).error).toMatch(/Nifty/)
    expect(upsert).not.toHaveBeenCalled()
  })

  it('has no financials step', async () => {
    setup({ category: null, kind: 'gold' })
    expect((await post('GOLDCASE', { action: 'financials' })).status).toBe(400)
  })

  it('a gold plan row that is not GOLDCASE (an SGB row) is not bandable', async () => {
    setup({ category: null, kind: 'gold' })
    const res = await post('SGB')
    expect(res.status).toBe(422)
    expect(fetchGoldInputs).not.toHaveBeenCalled()
  })
})

describe('POST /api/bands/generate/[symbol] — index recompute from a manual PE (refetch:false)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchSp500Eps.mockRejectedValue(new Error('fetch failed'))
    fetchCmp.mockRejectedValue(new Error('fetch failed'))
  })

  it('recomputes bands from the saved PE and CMP without calling any feed', async () => {
    // What Save writes for an index row: index_pe, cmp and eps = cmp / pe (illustrative values).
    const { upsert } = setup({ category: 'S&P 500 Index', kind: 'stock' }, { id: 'b1', eps: 5.775, index_pe: 23.9, cmp: 138, index_level: null, notes: '', pat_now: null, pat_3yr_ago: null, roce_3yr_avg: null, mcap: null })
    const res = await post('VUAA', { action: 'bands', refetch: false })
    expect(res.status).toBe(200)
    expect(fetchSp500Eps).not.toHaveBeenCalled()
    expect(fetchSp500Level).not.toHaveBeenCalled()
    expect(fetchCmp).not.toHaveBeenCalled()
    expect(upsert).toHaveBeenCalledTimes(1)
    const saved = upsert.mock.calls[0][0] as Record<string, number>
    expect(saved.index_pe).toBe(23.9)
    expect(saved.cmp).toBe(138)
    expect(saved.buy_low).toBeCloseTo(19 * (138 / 23.9), 6)
    expect(saved.trim_price).toBeCloseTo(30 * (138 / 23.9), 6)
  })
})

describe('POST /api/bands/generate/[symbol] — S&P 500 fetch', () => {
  const alloc = { category: 'S&P 500 Index', kind: 'stock' }
  beforeEach(() => {
    vi.clearAllMocks()
    fetchSp500Eps.mockResolvedValue(200)
    fetchSp500Level.mockResolvedValue(5000)
    fetchCmp.mockResolvedValue(100)
  })

  it('stores the level, the PE (level / earnings) and the CMP together', async () => {
    const { upsert } = setup(alloc)
    const res = await post('VUAA', { action: 'bands' })
    expect(res.status).toBe(200)
    expect(upsert.mock.calls[0][0]).toMatchObject({ index_level: 5000, index_pe: 25, cmp: 100, eps: 4 })
  })

  it.each([
    ['no earnings', () => fetchSp500Eps.mockRejectedValue(new Error('DQYDJ earnings are stale'))],
    ['no index level', () => fetchSp500Level.mockResolvedValue(null)],
    ['a PE out of range', () => fetchSp500Level.mockResolvedValue(50_000)],
  ])('%s writes nothing', async (_, breakFeed) => {
    const { upsert } = setup(alloc)
    breakFeed()
    const res = await post('VUAA', { action: 'bands' })
    expect(res.ok).toBe(false)
    expect(upsert).not.toHaveBeenCalled()
  })
})
