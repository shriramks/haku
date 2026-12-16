import { beforeEach, describe, expect, it, vi } from 'vitest'

const { revalidateTag, createSupabaseServiceClient, getUserId, ensureStocks, getStocks, fetchUsdInrOn } = vi.hoisted(() => ({
  fetchUsdInrOn: vi.fn(),
  revalidateTag: vi.fn(),
  createSupabaseServiceClient: vi.fn(),
  getUserId: vi.fn(),
  ensureStocks: vi.fn(),
  getStocks: vi.fn(),
}))

vi.mock('@/lib/market-data', () => ({ fetchUsdInrOn }))
vi.mock('next/cache', () => ({ revalidateTag, revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase-service', () => ({ createSupabaseServiceClient }))
vi.mock('@/lib/data', () => ({ getUserId, getPlanAllocations: vi.fn(), getTransactions: vi.fn(), getLatestSnapshot: vi.fn() }))
vi.mock('@/lib/stock-master', () => ({ ensureStocks, getStocks, isValidStockSymbol: (s: string) => /^[A-Za-z0-9][A-Za-z0-9.\-&_]{0,19}$/.test(s) }))
vi.mock('@/lib/stock-price-refresh', () => ({ refreshStockPrices: vi.fn() }))

import { addStockTransaction, updateStockTransaction, importStockTransactions } from '@/app/actions'

const NSE = { symbol: 'TCS', exchange: 'NSE', currency: 'INR', yahooSymbol: 'TCS.NS', region: 'india', name: '' }
const LSE = { symbol: 'VUAA', exchange: 'LSE', currency: 'USD', yahooSymbol: 'VUAA.L', region: 'us', name: 'Vanguard S&P 500 UCITS ETF' }

function setup(rowSymbol = 'VUAA', stored: object[] = [], readError: { message: string } | null = null) {
  const insert = vi.fn().mockResolvedValue({ error: null })
  const updateEq2 = vi.fn().mockResolvedValue({ error: null })
  const update = vi.fn((_patch: Record<string, unknown>) => ({ eq: () => ({ eq: updateEq2 }) }))
  const single = vi.fn().mockResolvedValue({ data: { symbol: rowSymbol, trade_date: '2026-10-09', fx_rate: '104.4700' } })
  // The import's read of stored trades: one page of `stored`, then an empty one.
  const range = vi.fn(async (from: number) => ({ data: stored.slice(from), error: readError }))
  const dated: Record<string, unknown> = {}
  for (const m of ['eq', 'in', 'gte', 'lte', 'order']) dated[m] = () => dated
  dated.range = range
  const select = vi.fn((columns: string) => columns === 'symbol, trade_date, fx_rate'
    ? { eq: () => ({ eq: () => ({ single }) }) }
    : dated)
  createSupabaseServiceClient.mockReturnValue({ from: vi.fn(() => ({ insert, update, select })) })
  return { insert, update }
}

const trade = { exchange: 'NSE', trade_date: '2026-10-09', trade_type: 'buy' as const, quantity: 12, price: 110.42 }

describe('stock transaction writes carry the trade-date rate (#153)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getUserId.mockResolvedValue('user-1')
    ensureStocks.mockImplementation(async (symbols: string[]) =>
      Object.fromEntries(symbols.map(s => [s, s === 'VUAA' ? LSE : { ...NSE, symbol: s }])))
    getStocks.mockImplementation(async (symbols: string[]) =>
      Object.fromEntries(symbols.map(s => [s, s === 'VUAA' ? LSE : { ...NSE, symbol: s }])))
  })

  it('add: a USD trade stores its rate and the master venue, and revalidates transactions', async () => {
    const { insert } = setup()
    const res = await addStockTransaction({ ...trade, symbol: 'VUAA', fx_rate: 104.47 })
    expect(res.error).toBeNull()
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      symbol: 'VUAA', exchange: 'LSE', fx_rate: 104.47, user_id: 'user-1',
    }))
    expect(revalidateTag).toHaveBeenCalledWith('transactions', { expire: 0 })
  })

  it('add: a USD trade without a typed rate takes the trade date rate', async () => {
    const { insert } = setup()
    fetchUsdInrOn.mockResolvedValue(95.5)
    expect((await addStockTransaction({ ...trade, symbol: 'VUAA' })).error).toBeNull()
    expect(fetchUsdInrOn).toHaveBeenCalledWith('2026-10-09')
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ fx_rate: 95.5 }))
  })

  it('add: with no rate to be had, asks for one and writes nothing', async () => {
    const { insert } = setup()
    fetchUsdInrOn.mockResolvedValue(null)
    expect(await addStockTransaction({ ...trade, symbol: 'VUAA' })).toMatchObject({ needsRate: true })
    expect(insert).not.toHaveBeenCalled()
  })

  it('add: an INR trade is stored at rate 1 even if the caller sent one', async () => {
    const { insert } = setup()
    await addStockTransaction({ ...trade, symbol: 'TCS', price: 4000, fx_rate: 83 })
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'TCS', exchange: 'NSE', fx_rate: 1 }))
  })

  it('add: resolves the instrument through the master only, with no built-in instrument list', async () => {
    setup()
    await addStockTransaction({ ...trade, symbol: 'VUAA', fx_rate: 104.47 })
    expect(ensureStocks).toHaveBeenCalledWith(['VUAA'], {}, 'user-1')
  })

  it('update: the row own instrument decides the rate; USD keeps the edit, tag revalidated', async () => {
    const { update } = setup('VUAA')
    const res = await updateStockTransaction('t1', { quantity: 10, price: 100, trade_date: '2026-10-09', fx_rate: 105 })
    expect(res.error).toBeNull()
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ quantity: 10, price: 100, fx_rate: 105 }))
    expect(revalidateTag).toHaveBeenCalledWith('transactions', { expire: 0 })
  })

  it('update: an INR row stays at rate 1', async () => {
    const { update } = setup('TCS')
    await updateStockTransaction('t1', { quantity: 10, price: 100, trade_date: '2026-10-09', fx_rate: 5 })
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ fx_rate: 1 }))
  })

  const edit = { quantity: 10, price: 100 }

  it('update: the same date keeps the saved rate without fetching', async () => {
    const { update } = setup()
    await updateStockTransaction('t1', { ...edit, trade_date: '2026-10-09' })
    expect(fetchUsdInrOn).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ fx_rate: 104.47 }))
  })

  it('update: a new date takes that date rate and returns it', async () => {
    const { update } = setup()
    fetchUsdInrOn.mockResolvedValue(95.5)
    expect(await updateStockTransaction('t1', { ...edit, trade_date: '2026-10-01' })).toEqual({ error: null, fxRate: 95.5 })
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ fx_rate: 95.5 }))
  })

  it('update: a new date with no rate to be had writes nothing', async () => {
    const { update } = setup()
    fetchUsdInrOn.mockResolvedValue(null)
    expect((await updateStockTransaction('t1', { ...edit, trade_date: '2026-10-01' })).error).toMatch('Type the rate')
    expect(update).not.toHaveBeenCalled()
  })

  it('add: writes only whitelisted fields; extra client-supplied columns are dropped', async () => {
    const { insert } = setup()
    await addStockTransaction({
      ...trade, symbol: 'TCS', price: 4000,
      ...({ user_id: 'someone-else', id: 'forced', advance_fy_id: 'x', notes: 'n', fy_id: 'evil' } as object),
    })
    const row = insert.mock.calls[0][0]
    expect(Object.keys(row).sort()).toEqual(
      ['exchange', 'fx_rate', 'price', 'quantity', 'symbol', 'trade_date', 'trade_type', 'user_id'])
    expect(row.user_id).toBe('user-1')
  })

  it('add: rejects a bad symbol, trade type, date, quantity or price before any write', async () => {
    const { insert } = setup()
    const bad = [
      { symbol: '../x' }, { symbol: 'TCS', trade_type: 'hold' }, { symbol: 'TCS', trade_date: '10/09/2026' },
      { symbol: 'TCS', quantity: -1 }, { symbol: 'TCS', price: 0 }, { symbol: 'TCS', quantity: NaN },
    ]
    for (const b of bad) {
      const res = await addStockTransaction({ ...trade, ...b } as never)
      expect(res.error).not.toBeNull()
    }
    expect(insert).not.toHaveBeenCalled()
    expect(ensureStocks).not.toHaveBeenCalled()
  })

  it('update: only quantity, price, date and rate are written; symbol / user_id in the patch are ignored', async () => {
    const { update } = setup('VUAA')
    await updateStockTransaction('t1', {
      quantity: 10, price: 100, trade_date: '2026-10-09', fx_rate: 105,
      ...({ symbol: 'HACK', user_id: 'someone-else' } as object),
    } as never)
    expect(Object.keys(update.mock.calls[0][0]).sort()).toEqual(['fx_rate', 'price', 'quantity', 'trade_date'])
  })

  it('import: rows are whitelisted and an invalid row fails the batch before the master is touched', async () => {
    const { insert } = setup()
    await importStockTransactions([{ ...trade, symbol: 'TCS', price: 4000, ...({ user_id: 'x', id: 'y' } as object) }])
    expect(Object.keys(insert.mock.calls[0][0][0]).sort())
      .toEqual(['exchange', 'fx_rate', 'price', 'quantity', 'symbol', 'trade_date', 'trade_type', 'user_id'])

    ensureStocks.mockClear(); insert.mockClear()
    const res = await importStockTransactions([{ ...trade, symbol: 'TCS', price: 4000 }, { ...trade, symbol: 'TCS', quantity: 0 }])
    expect(res.error).not.toBeNull()
    expect(ensureStocks).not.toHaveBeenCalled()
    expect(insert).not.toHaveBeenCalled()
  })

  it('import: rows get their instrument rate, one revalidation, and a USD row without a rate fails the batch', async () => {
    const { insert } = setup()
    const ok = await importStockTransactions([
      { ...trade, symbol: 'TCS', price: 4000 },
      { ...trade, symbol: 'VUAA', fx_rate: 104.47 },
    ])
    expect(ok.error).toBeNull()
    expect(insert.mock.calls[0][0].map((r: { symbol: string; fx_rate: number }) => [r.symbol, r.fx_rate])).toEqual([['TCS', 1], ['VUAA', 104.47]])
    expect(revalidateTag).toHaveBeenCalledTimes(1)

    insert.mockClear()
    const bad = await importStockTransactions([{ ...trade, symbol: 'VUAA' }])
    expect(bad.error).toBe('Enter the rate for VUAA')
    expect(insert).not.toHaveBeenCalled()
  })

  it('import: trades already stored are skipped; only the rest are inserted, in one statement', async () => {
    const fill = { ...trade, symbol: 'TCS', price: 4000 }
    const { insert } = setup('TCS', [{ symbol: 'TCS', trade_date: fill.trade_date, trade_type: 'buy', quantity: '12.000000', price: '4000.0000' }])
    const res = await importStockTransactions([fill, fill, { ...fill, trade_type: 'sell' }])
    expect(res).toEqual({ error: null, imported: 2, skipped: 1 })
    expect(insert).toHaveBeenCalledTimes(1)
    expect(insert.mock.calls[0][0].map((r: { trade_type: string }) => r.trade_type)).toEqual(['buy', 'sell'])
  })

  it('import: a file that is all stored writes and revalidates nothing', async () => {
    const fill = { ...trade, symbol: 'TCS', price: 4000 }
    const { insert } = setup('TCS', [fill])
    expect(await importStockTransactions([fill])).toEqual({ error: null, imported: 0, skipped: 1 })
    expect(insert).not.toHaveBeenCalled()
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('import: nothing is written when the stored trades cannot be read', async () => {
    const { insert } = setup('TCS', [], { message: 'boom' })
    const res = await importStockTransactions([{ ...trade, symbol: 'TCS', price: 4000 }])
    expect(res.error).toBe('Could not check for trades already saved')
    expect(insert).not.toHaveBeenCalled()
  })
})
