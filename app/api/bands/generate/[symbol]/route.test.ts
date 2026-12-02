import { beforeEach, describe, expect, it, vi } from 'vitest'

const { createSupabaseServerClient, fetchGoldInputs, generateTranchesForSymbol, revalidateTag } = vi.hoisted(() => ({
  createSupabaseServerClient: vi.fn(), fetchGoldInputs: vi.fn(), generateTranchesForSymbol: vi.fn(), revalidateTag: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidateTag }))
vi.mock('@/lib/supabase-server', () => ({ createSupabaseServerClient }))
vi.mock('@/lib/screener', () => ({ fetchScreenerData: vi.fn() }))
vi.mock('@/lib/tranche-pipeline', () => ({ generateTranchesForSymbol }))
vi.mock('@/app/actions', () => ({ saveSnapshotIfChanged: vi.fn() }))
vi.mock('@/lib/band-generate', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/band-generate')>()), fetchGoldInputs }))

import { POST } from './route'

const weeks = (n: number) => Array.from({ length: n }, (_, i) =>
  new Date(Date.UTC(2026, 10, 30) - (n - i) * 7 * 86_400_000).toISOString().slice(0, 10))
const series = (n: number, close: number, price: number) => ({ closes: weeks(n).map(weekStart => ({ weekStart, close })), price, asOf: new Date().toISOString() })
const goodInputs = () => ({ trend: series(260, 100, 100), fund: series(30, 20, 20), nifty: 26_100, goldPerGram: 9_000, now: new Date() })

function setup(alloc: { category: string | null; kind: string } | null) {
  const upsert = vi.fn((payload: Record<string, unknown>) => ({ select: () => ({ single: async () => ({ data: { id: 'b1', ...payload }, error: null }) }) }))
  const builder = (table: string) => {
    const b: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'limit']) b[m] = () => b
    b.single = async () => ({ data: table === 'stock_allocations' ? alloc : null, error: null })
    b.maybeSingle = async () => ({ data: null, error: null })
    b.upsert = upsert
    return b
  }
  createSupabaseServerClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    from: builder,
  })
  return { upsert }
}

const post = (symbol: string, body: object = { fyId: 'fy1', action: 'bands' }) =>
  POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ symbol }) })

describe('POST /api/bands/generate/[symbol] — gold ETF', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchGoldInputs.mockResolvedValue(goodInputs())
    generateTranchesForSymbol.mockResolvedValue({ ok: true, blocked: false, tranches: [{ price: 20 }], warning: null, debug: {} })
  })

  it('banding GOLDCASE needs no stock category: it stores one buy_bands snapshot and regenerates the buy levels', async () => {
    const { upsert } = setup({ category: null, kind: 'gold' })
    const res = await post('goldcase')
    expect(res.status).toBe(200)
    expect(upsert).toHaveBeenCalledTimes(1)
    expect(upsert.mock.calls[0][0]).toMatchObject({
      user_id: 'u1', symbol: 'GOLDCASE', buy_low: 19.2, buy_high: 21, mid_low: 21, mid_high: 30, trim_price: 30, cmp: 20,
      index_level: 26_100, gold_per_gram: 9_000, trend_ma200w: 100,
    })
    expect(generateTranchesForSymbol).toHaveBeenCalledWith(expect.anything(), 'u1', 'GOLDCASE', 'fy1')
    expect(revalidateTag).toHaveBeenCalledWith('buy_bands', { expire: 0 })
    const json = await res.json()
    expect(json.band.symbol).toBe('GOLDCASE')
    expect(json.tranches).toEqual([{ price: 20 }])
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
