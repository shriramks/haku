import { beforeEach, describe, expect, it, vi } from 'vitest'

const { ensureStocks, fetchYearChart, getInrPerUnit } = vi.hoisted(() => ({
  ensureStocks: vi.fn(), fetchYearChart: vi.fn(), getInrPerUnit: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }))
vi.mock('../stock-master', () => ({ ensureStocks }))
vi.mock('../market-data', () => ({ fetchYearChart }))
vi.mock('../data', () => ({ getInrPerUnit }))

import { generateTranchesForSymbol } from '../tranche-pipeline'

const BAND = {
  buy_low: 19.2, buy_high: 21, mid_low: 21, mid_high: 30, trim_price: 30, cmp: 20, risk_multiplier: null,
  index_level: 26_100, gold_per_gram: 9_000, trend_cmp: 100, trend_ma200w: 100, trend_high_52w: 100,
}

/** A chainable fake keyed by table: every filter returns the builder; single-row reads and awaits resolve to the table's data. */
function fakeSupabase(over: { band?: Record<string, unknown> | null } = {}) {
  const inserted: Record<string, unknown>[] = []
  const rows: Record<string, unknown> = {
    stock_allocations: { category: null, allocation_pct: 50 },
    buy_bands: over.band === undefined ? BAND : over.band,
  }
  const arrays: Record<string, unknown[]> = { buy_band_snapshots: [], transactions: [] }
  const builder = (table: string) => {
    const b: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'not', 'order', 'limit', 'delete']) b[m] = () => b
    b.maybeSingle = async () => ({ data: rows[table] ?? null, error: null })
    b.single = async () => ({ data: rows[table] ?? null, error: null })
    b.range = async (from: number) => ({ data: (arrays[table] ?? []).slice(from), error: null })
    b.insert = (r: Record<string, unknown>[]) => { inserted.push(...r); return { select: async () => ({ data: r.map((x, i) => ({ id: `t${i}`, ...x })), error: null }) } }
    b.then = (resolve: (v: unknown) => void) => Promise.resolve({ data: arrays[table] ?? [], error: null }).then(resolve)
    return b
  }
  return { client: { from: builder } as never, inserted }
}

describe('generateTranchesForSymbol — gold ETF (playbook Part E)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ensureStocks.mockResolvedValue({ GOLDCASE: { symbol: 'GOLDCASE', yahooSymbol: 'GOLDCASE.NS', currency: 'INR' } })
    getInrPerUnit.mockResolvedValue({})
    fetchYearChart.mockResolvedValue({ price: 20, week52Low: 18.95 })
  })

  const run = (over?: Parameters<typeof fakeSupabase>[0]) => {
    const f = fakeSupabase(over)
    return generateTranchesForSymbol(f.client, 'u1', 'GOLDCASE', 'fy1', 50_000).then(result => ({ result, inserted: f.inserted }))
  }

  it('BUY zone, ratio 2.9 (add slowly): 3-level plan on the 0.01 tick, sized from Left', async () => {
    const { result, inserted } = await run()
    if (!result.ok || result.blocked) throw new Error(JSON.stringify(result))
    // CMP 20 inside 19.2..21; the 3% minimum gap fits two levels in that range
    expect(result.tranches.map(t => t.price)).toEqual([20, 19.2])
    // 50,000 left, equal weights: 25,000 each, qty at the level price
    expect(inserted.map(t => t.qty)).toEqual([Math.round(25_000 / 20), Math.round(25_000 / 19.2)])
    expect(result.debug).toMatchObject({ zone: 'BUY', signal: 'ADD_SLOWLY' })
  })

  it('MID without the pullback or ratio exception is blocked, and says why', async () => {
    fetchYearChart.mockResolvedValue({ price: 25, week52Low: 18.95 })
    const { result, inserted } = await run()
    expect(result).toEqual({ ok: true, blocked: true, reason: 'No tranches generated — GOLDCASE is in MID zone with no pullback or ratio exception' })
    expect(inserted).toEqual([])
  })

  it('MID with a ratio of 3.9 or more buys two levels at CMP and 5% under it', async () => {
    fetchYearChart.mockResolvedValue({ price: 25, week52Low: 18.95 })
    const { result } = await run({ band: { ...BAND, index_level: 9_000 * 4 } })
    if (!result.ok || result.blocked) throw new Error(JSON.stringify(result))
    expect(result.tranches.map(t => t.price)).toEqual([25, 23.75])
  })

  it('MID with the trend fund 8% under its 52-week high also opens the buy path', async () => {
    fetchYearChart.mockResolvedValue({ price: 25, week52Low: 18.95 })
    const { result } = await run({ band: { ...BAND, trend_cmp: 92, trend_high_52w: 100 } })
    expect(result.ok && !result.blocked).toBe(true)
  })

  it('TRIM is blocked even with a pullback', async () => {
    fetchYearChart.mockResolvedValue({ price: 31, week52Low: 18.95 })
    const { result } = await run({ band: { ...BAND, trend_cmp: 80, trend_high_52w: 100 } })
    expect(result).toMatchObject({ ok: true, blocked: true })
  })

  it('DEEP_VALUE with the aggressive signal (ratio 3.8): five levels from CMP down 10%', async () => {
    fetchYearChart.mockResolvedValue({ price: 18, week52Low: 17 })
    const { result } = await run({ band: { ...BAND, index_level: 9_000 * 3.8 } })
    if (!result.ok || result.blocked) throw new Error(JSON.stringify(result))
    expect(result.tranches.map(t => t.price)).toEqual([18, 17.55, 17.1, 16.65, 16.2])
  })

  it('refuses to guess when the gold inputs were never saved', async () => {
    const { result } = await run({ band: { ...BAND, trend_ma200w: null } })
    expect(result).toMatchObject({ ok: false, status: 422 })
  })
})

describe('generateTranchesForSymbol — index funds', () => {
  it('builds no buy levels and writes nothing, even in the buy zone', async () => {
    const f = fakeSupabase()
    const from = (f.client as unknown as { from: (t: string) => { maybeSingle: () => Promise<unknown> } }).from
    const client = { from: (table: string) => {
      const b = from(table)
      if (table === 'stock_allocations') b.maybeSingle = async () => ({ data: { category: 'Nifty 50 Index' }, error: null })
      return b
    } } as never
    const result = await generateTranchesForSymbol(client, 'u1', 'NIFTYBEES', 'fy1', 50_000)
    expect(result).toEqual({ ok: true, blocked: true, reason: 'Index funds have no buy levels' })
    expect(f.inserted).toEqual([])
  })
})
