import { beforeEach, describe, expect, it, vi } from 'vitest'

const { revalidateTag, createSupabaseServerClient, getUserId } = vi.hoisted(() => ({
  revalidateTag: vi.fn(),
  createSupabaseServerClient: vi.fn(),
  getUserId: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidateTag, revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase-server', () => ({ createSupabaseServerClient }))
vi.mock('@/lib/supabase-service', () => ({ createSupabaseServiceClient: vi.fn() }))
vi.mock('@/lib/data', () => ({ getUserId }))

import { updateMFTransaction, updateGoldTransaction, updatePPFTransaction, deletePortfolioTransaction } from '@/app/portfolio/actions'

type Result = { data?: unknown; error?: unknown }

/** Every `single()` / awaited chain takes the next queued result; `update` patches are recorded. */
function setup(...results: Result[]) {
  const update = vi.fn()
  const remove = vi.fn()
  const b: Record<string, unknown> = {}
  const next = () => Promise.resolve({ data: null, error: null, ...results.shift() })
  b.select = () => b
  b.eq = () => b
  b.update = (patch: unknown) => { update(patch); return b }
  b.delete = () => { remove(); return b }
  b.single = next
  b.then = (resolve: (v: unknown) => void) => next().then(resolve)
  createSupabaseServerClient.mockResolvedValue({ from: () => b })
  return { update, remove }
}

const gold = { grams: 2, price_per_gram: 7000, trade_date: '2025-06-10', name: null }

describe('portfolio transaction edits and deletes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getUserId.mockResolvedValue('user-1')
  })

  it('an MF edit never writes the generated amount, and returns the stored row', async () => {
    const row = { id: 'm1', units: 10, nav: 50, amount: 500 }
    const { update } = setup({ data: row })
    const res = await updateMFTransaction('m1', { units: 10, nav: 50, trade_date: '2025-06-10', ...({ amount: 1 } as object) })
    expect(Object.keys(update.mock.calls[0][0]).sort()).toEqual(['nav', 'trade_date', 'units'])
    expect(res).toEqual({ row, error: null })
    expect(revalidateTag).toHaveBeenCalledWith('mf_transactions', { expire: 0 })
  })

  it('a rejected update is reported and revalidates nothing', async () => {
    setup({ error: { message: 'boom' } })
    expect(await updateMFTransaction('m1', { units: 10, nav: 50, trade_date: '2025-06-10' })).toEqual({ row: null, error: 'Could not save' })
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('a moved SGB purchase moves its maturity', async () => {
    const { update } = setup({ data: { trade_date: '2025-05-01', trade_type: 'buy', gold_type: 'sgb' } }, { data: { id: 'g1' } })
    await updateGoldTransaction('g1', gold)
    expect(update.mock.calls[0][0]).toEqual({ ...gold, maturity_date: '2033-06-10' })
  })

  it('an SGB edit that keeps the date leaves maturity alone', async () => {
    const { update } = setup({ data: { trade_date: gold.trade_date, trade_type: 'buy', gold_type: 'sgb' } }, { data: { id: 'g1' } })
    await updateGoldTransaction('g1', gold)
    expect(update.mock.calls[0][0]).toEqual(gold)
  })

  it('bad input and a signed-out caller write nothing', async () => {
    const { update, remove } = setup()
    expect((await updatePPFTransaction('p1', { amount: NaN, trade_date: '2025-06-10', trade_type: 'deposit', notes: '' })).error).toBe('Could not save')
    getUserId.mockResolvedValue(null)
    expect((await updateMFTransaction('m1', { units: 1, nav: 1, trade_date: '2025-06-10' })).error).toBe('Not signed in')
    expect((await deletePortfolioTransaction('ppf', 'p1')).error).toBe('Not signed in')
    expect(update).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })

  it('a delete revalidates its table, and a failed one is reported', async () => {
    setup({}, { error: { message: 'boom' } })
    expect(await deletePortfolioTransaction('epf', 'e1')).toEqual({ error: null })
    expect(revalidateTag).toHaveBeenCalledWith('epf_transactions', { expire: 0 })
    revalidateTag.mockClear()
    expect(await deletePortfolioTransaction('gold', 'g1')).toEqual({ error: 'Could not delete' })
    expect(revalidateTag).not.toHaveBeenCalled()
  })
})
