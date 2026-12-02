import { beforeEach, describe, expect, it, vi } from 'vitest'

const { revalidateTag, revalidatePath, createSupabaseServiceClient, getUserId, ensureStocks } = vi.hoisted(() => ({
  revalidateTag: vi.fn(), revalidatePath: vi.fn(), createSupabaseServiceClient: vi.fn(), getUserId: vi.fn(), ensureStocks: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidateTag, revalidatePath }))
vi.mock('@/lib/supabase-service', () => ({ createSupabaseServiceClient }))
vi.mock('@/lib/data', () => ({ getUserId }))
vi.mock('@/lib/stock-master', async orig => ({ ...(await orig<typeof import('@/lib/stock-master')>()), ensureStocks }))

import { createPlan, renameSymbol } from '@/app/actions'

type Result = { data?: unknown; error?: unknown }

/** Every awaited chain takes the next queued result; rpc calls and deletes are recorded. */
function setup(results: Result[], rpcResult: Result = {}) {
  const rpc = vi.fn(async () => ({ error: null, ...rpcResult }))
  const remove = vi.fn()
  const b: Record<string, unknown> = {}
  const next = () => Promise.resolve({ data: null, error: null, ...results.shift() })
  for (const m of ['select', 'eq', 'insert']) b[m] = () => b
  b.delete = () => { remove(); return b }
  b.single = b.maybeSingle = next
  b.then = (resolve: (v: unknown) => void) => next().then(resolve)
  createSupabaseServiceClient.mockReturnValue({ from: () => b, rpc })
  return { rpc, remove }
}

beforeEach(() => {
  vi.clearAllMocks()
  getUserId.mockResolvedValue('u1')
  ensureStocks.mockResolvedValue({ NEWCO: { symbol: 'NEWCO', exchange: 'NSE' } })
})

describe('renameSymbol', () => {
  it('renames through one database call', async () => {
    const { rpc } = setup([])
    expect(await renameSymbol('OLDCO', 'newco')).toEqual({ error: null })
    expect(rpc).toHaveBeenCalledWith('rename_symbol', { p_user_id: 'u1', p_from: 'OLDCO', p_to: 'NEWCO' })
    expect(revalidateTag).toHaveBeenCalledWith('transactions', { expire: 0 })
  })

  it('says when the new symbol is taken, and expires nothing', async () => {
    setup([], { error: { message: 'SYMBOL_IN_USE' } })
    expect(await renameSymbol('OLDCO', 'NEWCO')).toEqual({ error: 'NEWCO is already in use' })
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('refuses a symbol with no NSE quote before writing', async () => {
    ensureStocks.mockResolvedValue({})
    const { rpc } = setup([])
    expect((await renameSymbol('OLDCO', 'NOSUCH')).error).toBe('No NSE quote for NOSUCH')
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('createPlan', () => {
  const input = { year: 2027, budget: 100_000, copyFromId: 'from' }
  const fy = { id: 'new', label: 'FY27', total_budget_inr: 100_000 }
  const rows = [{ symbol: 'INFY', exchange: 'NSE', kind: 'stock', allocation_pct: 40, category: 'Core' }]
  const split = { equity_pct: 70, debt_pct: 30, gold_pct: 0 }

  it('creates the year and copies its rows through save_plan', async () => {
    const { rpc, remove } = setup([{ data: null }, { data: fy }, { data: split }, { data: rows }])
    expect(await createPlan(input)).toMatchObject({ error: null, fy: { id: 'new' } })
    expect(rpc).toHaveBeenCalledWith('save_plan', expect.objectContaining({ p_fy_id: 'new', p_equity: 70, p_adds: [expect.objectContaining({ symbol: 'INFY', pct: 40 })] }))
    expect(remove).not.toHaveBeenCalled()
  })

  it('removes the new year when the copy fails', async () => {
    const { remove } = setup([{ data: null }, { data: fy }, { data: split }, { data: rows }, {}], { error: { message: 'boom' } })
    expect(await createPlan(input)).toEqual({ fy: null, error: 'Failed to create plan' })
    expect(remove).toHaveBeenCalled()
  })
})
