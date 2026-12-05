import { beforeEach, describe, expect, it, vi } from 'vitest'

const { revalidateTag, revalidatePath, createSupabaseServiceClient, getUserId, refresh } = vi.hoisted(() => ({
  revalidateTag: vi.fn(), revalidatePath: vi.fn(), createSupabaseServiceClient: vi.fn(), getUserId: vi.fn(), refresh: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidateTag, revalidatePath }))
vi.mock('@/lib/supabase-service', () => ({ createSupabaseServiceClient }))
vi.mock('@/lib/data', () => ({ getUserId }))
vi.mock('@/lib/stock-price-refresh', () => ({ refreshStockPrices: refresh }))

import { refreshBandPrices, saveAdvanceTaxPaid, saveDividends, setRiskMultiplier } from '@/app/actions'

type Result = { data?: unknown; error?: unknown }

/** Every awaited chain takes the next queued result; writes are recorded. */
function setup(results: Result[]) {
  const writes: unknown[] = []
  const b: Record<string, unknown> = {}
  const next = () => Promise.resolve({ data: null, error: null, ...results.shift() })
  for (const m of ['select', 'eq']) b[m] = () => b
  b.update = b.upsert = (payload: unknown) => { writes.push(payload); return b }
  b.single = next
  b.then = (resolve: (v: unknown) => void) => next().then(resolve)
  createSupabaseServiceClient.mockReturnValue({ from: () => b })
  return writes
}

const failed = { error: { message: 'boom' } }

beforeEach(() => {
  vi.clearAllMocks()
  getUserId.mockResolvedValue('u1')
})

describe('a write that fails says so', () => {
  it('advance tax: sends only the edited instalment, and reports a failure', async () => {
    const writes = setup([{ data: { id: 'fy' } }, failed])
    expect(await saveAdvanceTaxPaid('fy', 'sep', 500)).toEqual({ error: 'Could not save' })
    expect(writes).toEqual([{ user_id: 'u1', fy_id: 'fy', sep: 500 }])
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('risk overlay: refuses a value outside 0–1 and reports a missing band', async () => {
    const writes = setup([{ data: null }])
    expect((await setRiskMultiplier('b1', 1.5)).error).toBe('Enter a value between 0 and 1')
    expect(writes).toEqual([])
    expect((await setRiskMultiplier('b1', 0.8)).error).toBe('Could not save')
  })

  it('dividends: a failed upsert is returned and expires nothing', async () => {
    setup([failed])
    const row = { symbol: 'INFY', exchange: 'NSE', ex_date: '2026-06-01', per_share: 5, shares: 10 }
    expect(await saveDividends([row])).toEqual({ error: 'Could not save dividends' })
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('Refresh CMP: names the symbols with no price or no save', async () => {
    const year = { low: 90, high: 250 }
    refresh.mockResolvedValue({ prices: { INFY: 100, TCS: 200 }, week52: { INFY: year, TCS: year } })
    setup([{ data: [{ id: 'b1' }] }, failed])
    expect(await refreshBandPrices(['INFY', 'TCS', 'ITC'])).toEqual({ failed: ['TCS', 'ITC'] })
  })

  it('Refresh CMP: writes only the 52W range to the band, never its price', async () => {
    refresh.mockResolvedValue({ prices: { INFY: 100, TCS: 200 }, week52: { INFY: { low: 90, high: 250 } } })
    const writes = setup([{ data: [{ id: 'b1' }] }])
    expect(await refreshBandPrices(['INFY', 'TCS'])).toEqual({ failed: [] })
    expect(writes).toEqual([{ week_52_low: 90, week_52_high: 250 }])
  })
})
