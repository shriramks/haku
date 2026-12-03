import { beforeEach, describe, expect, it, vi } from 'vitest'

const { revalidateTag, createSupabaseServiceClient, getUserId, ensureStocks, fetchYearChart } = vi.hoisted(() => ({
  revalidateTag: vi.fn(), createSupabaseServiceClient: vi.fn(), getUserId: vi.fn(), ensureStocks: vi.fn(), fetchYearChart: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidateTag, revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase-service', () => ({ createSupabaseServiceClient }))
vi.mock('@/lib/data', () => ({ getUserId, getInrPerUnit: vi.fn() }))
vi.mock('../stock-master', async orig => ({ ...(await orig<typeof import('../stock-master')>()), ensureStocks }))
vi.mock('../market-data', async orig => ({ ...(await orig<typeof import('../market-data')>()), fetchYearChart }))

import { addBuyTranche, updateBuyTranche, clearBuyTranches } from '@/app/actions'
import { generateTranchesForSymbol } from '../tranche-pipeline'

const BAND = { buy_low: 900, buy_high: 1000, mid_low: 1100, mid_high: 1300, trim_price: 1500, cmp: 950, risk_multiplier: null }

/** A chainable fake: `fail` names the buy_tranches operation that errors; `writes` records the order of writes. */
function fake(fail?: 'insert' | 'delete' | 'update') {
  const writes: unknown[][] = []
  const from = (table: string) => {
    let op = 'select'
    const result = () => {
      if (table === 'buy_tranches' && op === fail) return { data: null, error: { message: 'boom' } }
      if (table === 'buy_bands') return { data: BAND, error: null }
      if (table === 'stock_allocations') return { data: { category: 'Cap-Light Infra' }, error: null }
      if (table === 'buy_tranches') return { data: op === 'select' ? [{ id: 'old1' }, { id: 'old2' }] : [{ id: 'new' }], error: null }
      return { data: [], error: null }
    }
    const b: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'not', 'order', 'limit']) b[m] = () => b
    b.insert = () => { op = 'insert'; writes.push(['insert']); return b }
    b.update = () => { op = 'update'; return b }
    b.delete = () => { op = 'delete'; writes.push(['delete']); return b }
    b.in = (_: string, ids: string[]) => { writes[writes.length - 1].push(ids); return b }
    b.maybeSingle = b.single = async () => result()
    b.range = async () => ({ data: [], error: null })
    b.then = (resolve: (v: unknown) => void) => Promise.resolve(result()).then(resolve)
    return b
  }
  return { client: { from } as never, writes }
}

beforeEach(() => {
  vi.clearAllMocks()
  getUserId.mockResolvedValue('u1')
  ensureStocks.mockResolvedValue({ INFY: { symbol: 'INFY', yahooSymbol: 'INFY.NS', currency: 'INR' } })
  fetchYearChart.mockResolvedValue({ price: 950, week52Low: 850 })
})

describe('Generate replaces buy levels', () => {
  const run = (f: ReturnType<typeof fake>) => generateTranchesForSymbol(f.client, 'u1', 'INFY', 'fy1', 50_000)

  it('saves the new levels, then removes only the old ones', async () => {
    const f = fake()
    expect(await run(f)).toMatchObject({ ok: true, blocked: false })
    expect(f.writes).toEqual([['insert'], ['delete', ['old1', 'old2']]])
  })

  it('a failed save removes nothing', async () => {
    const f = fake('insert')
    expect(await run(f)).toMatchObject({ ok: false })
    expect(f.writes).toEqual([['insert']])
  })

  it('a failed removal is reported', async () => {
    expect(await run(fake('delete'))).toMatchObject({ ok: false, status: 500 })
  })
})

describe('hand edits to buy levels report failures', () => {
  it.each([
    ['insert', () => addBuyTranche({ symbol: 'INFY', fy_id: 'fy1', qty: 1, price: 900, sort_order: 1 })],
    ['update', () => updateBuyTranche('t1', 1, 900)],
    ['delete', () => clearBuyTranches('INFY', 'fy1')],
  ] as const)('a failed %s returns an error and leaves the cache', async (op, write) => {
    createSupabaseServiceClient.mockReturnValue(fake(op).client)
    expect((await write()).error).toBeTruthy()
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('a saved edit expires the cache', async () => {
    createSupabaseServiceClient.mockReturnValue(fake().client)
    expect(await updateBuyTranche('t1', 1, 900)).toEqual({ error: null })
    expect(revalidateTag).toHaveBeenCalledWith('buy_tranches', { expire: 0 })
  })
})
