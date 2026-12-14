import { beforeEach, describe, expect, it, vi } from 'vitest'

const { ensureStocks, fetchWeeklyChart, fetchNiftyLevel, fetchGoldPrice } = vi.hoisted(() => ({
  ensureStocks: vi.fn(), fetchWeeklyChart: vi.fn(), fetchNiftyLevel: vi.fn(), fetchGoldPrice: vi.fn(),
}))
vi.mock('../stock-master', () => ({ ensureStocks }))
vi.mock('../market-data', () => ({ fetchWeeklyChart, fetchNiftyLevel, fetchGoldPrice, fetchCmp: vi.fn() }))
vi.mock('../nse', () => ({ fetchNseIndex: vi.fn() }))
vi.mock('../dqydj', () => ({ fetchSp500Eps: vi.fn(), sp500Pe: vi.fn() }))

import { buildGoldBandsPayload, fetchGoldInputs } from '../band-generate'

const chart = (price: number) => ({ closes: [{ weekStart: '2026-11-23', close: price }], price, asOf: '2026-11-30T10:00:00.000Z' })

describe('fetchGoldInputs', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ensureStocks.mockResolvedValue({ GOLDCASE: { symbol: 'GOLDCASE', yahooSymbol: 'GOLDCASE.NS' } })
    fetchWeeklyChart.mockImplementation(async (sym: string) => (sym === 'GOLDBEES.NS' ? chart(100) : chart(20)))
    fetchNiftyLevel.mockResolvedValue(26_100)
    fetchGoldPrice.mockResolvedValue({ pricePerGram: 9_000, prevPricePerGram: null })
  })

  it('reads GOLDBEES by its fixed Yahoo symbol (no master row) and GOLDCASE through the master, all in one go', async () => {
    const inputs = await fetchGoldInputs('GOLDCASE', 'u1')
    expect(ensureStocks).toHaveBeenCalledWith(['GOLDCASE'], {}, 'u1')
    expect(fetchWeeklyChart).toHaveBeenCalledWith('GOLDBEES.NS', '5y')
    expect(fetchWeeklyChart).toHaveBeenCalledWith('GOLDCASE.NS', '1y')
    expect(inputs).toMatchObject({ nifty: 26_100, goldPerGram: 9_000 })
    expect(inputs.trend.price).toBe(100)
    expect(inputs.fund.price).toBe(20)
  })

  it.each([
    ['GOLDBEES history', () => fetchWeeklyChart.mockImplementation(async (s: string) => (s === 'GOLDBEES.NS' ? null : chart(20)))],
    ['GOLDCASE history', () => fetchWeeklyChart.mockImplementation(async (s: string) => (s === 'GOLDBEES.NS' ? chart(100) : null))],
    ['Nifty', () => fetchNiftyLevel.mockResolvedValue(null)],
    ['gold price', () => fetchGoldPrice.mockResolvedValue(null)],
  ])('names the feed that failed: %s', async (name, breakIt) => {
    breakIt()
    await expect(fetchGoldInputs('GOLDCASE', 'u1')).rejects.toThrow(new RegExp(name.split(' ')[0], 'i'))
  })

  it('throws when the fund has no instrument master row', async () => {
    ensureStocks.mockResolvedValue({})
    await expect(fetchGoldInputs('GOLDCASE', 'u1')).rejects.toThrow(/master/)
  })
})

describe('buildGoldBandsPayload', () => {
  it('stores the bands in the stock columns, MID running from buyHigh to the trim price, with the trend inputs beside them', () => {
    const payload = buildGoldBandsPayload({
      userId: 'u1', symbol: 'GOLDCASE', cmp: 19.51, nifty: 26_150.55, goldPerGram: 9_000.4, now: '2026-12-01T05:00:00.000Z',
      bands: { trendCmp: 96.76, ma200w: 82.07, high52w: 101.8, d: 0.179, ratio: 2.9, signal: 'ADD_SLOWLY', buyLow: 15.87, buyHigh: 17.36, trim: 24.8 },
    })
    expect(payload).toEqual({
      user_id: 'u1', symbol: 'GOLDCASE', anchor_type: 'PE', index_level: 26_150.55,
      buy_low: 15.87, buy_high: 17.36, mid_low: 17.36, mid_high: 24.8, trim_price: 24.8,
      cmp: 19.51, trend_cmp: 96.76, trend_ma200w: 82.07, trend_high_52w: 101.8, gold_per_gram: 9_000.4,
      notes: '', last_updated_at: '2026-12-01T05:00:00.000Z', generated_at: '2026-12-01T05:00:00.000Z',
    })
  })

  it('leaves stock-only columns (eps, pat, mcap, risk_multiplier, 52-week range) out so an upsert keeps them untouched', () => {
    const payload = buildGoldBandsPayload({
      userId: 'u1', symbol: 'GOLDCASE', cmp: 20, nifty: 26_000, goldPerGram: 9_000, now: 'n',
      bands: { trendCmp: 100, ma200w: 100, high52w: 100, d: 0, ratio: 2.9, signal: 'ADD_SLOWLY', buyLow: 19.2, buyHigh: 21, trim: 30 },
    })
    for (const col of ['eps', 'pat_now', 'mcap', 'risk_multiplier', 'week_52_low', 'week_52_high', 'index_pe']) expect(payload).not.toHaveProperty(col)
  })
})
