import { beforeEach, describe, expect, it, vi } from 'vitest'

const { revalidateTag, revalidatePath, createSupabaseServiceClient, getUserId, ensureStocks } = vi.hoisted(() => ({
  revalidateTag: vi.fn(), revalidatePath: vi.fn(), createSupabaseServiceClient: vi.fn(), getUserId: vi.fn(), ensureStocks: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidateTag, revalidatePath }))
vi.mock('@/lib/supabase-service', () => ({ createSupabaseServiceClient }))
vi.mock('@/lib/data', () => ({ getUserId }))
vi.mock('@/lib/stock-master', async orig => ({ ...(await orig<typeof import('@/lib/stock-master')>()), ensureStocks }))

import { createPlan, deletePlan, renameSymbol } from '@/app/actions'

type Result = { data?: unknown; error?: unknown }

/** Every awaited chain takes the next queued result; rpc calls and deletes are recorded. */
function setup(results: Result[], rpcResult: Result = {}) {
  const rpc = vi.fn(async () => ({ error: null, ...rpcResult }))
  const remove = vi.fn()
  const b: Record<string, unknown> = {}
  const next = () => Promise.resolve({ data: null, error: null, ...results.shift() })
  for (const m of ['select', 'eq', 'gte', 'lte', 'limit', 'insert']) b[m] = () => b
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

describe('deletePlan', () => {
  const dates = { data: { start_date: '2026-04-01', end_date: '2027-03-31' } }
  const none = { data: [] }

  it('deletes a year with nothing dated in it', async () => {
    const { remove } = setup([dates, none, none, none, none, {}])
    expect(await deletePlan('fy')).toEqual({ error: null })
    expect(remove).toHaveBeenCalledTimes(1)
    expect(revalidateTag).toHaveBeenCalledWith('fiscal_years', { expire: 0 })
  })

  it.each(['stock', 'mutual fund', 'SGB', 'PPF'])('refuses a year with a %s entry', async kind => {
    const checks: Result[] = [none, none, none, none]
    checks[['stock', 'mutual fund', 'SGB', 'PPF'].indexOf(kind)] = { data: [{ id: 't' }] }
    const { remove } = setup([dates, ...checks])
    expect(await deletePlan('fy')).toEqual({ error: 'This year has trades' })
    expect(remove).not.toHaveBeenCalled()
  })

  it('deletes nothing when the trades cannot be checked', async () => {
    const { remove } = setup([dates, none, { data: null, error: { message: 'boom' } }, none, none])
    expect(await deletePlan('fy')).toEqual({ error: 'Could not delete' })
    expect(remove).not.toHaveBeenCalled()
  })

  it('says so when the delete itself fails, and expires nothing', async () => {
    setup([dates, none, none, none, none, { error: { message: 'boom' } }])
    expect(await deletePlan('fy')).toEqual({ error: 'Could not delete' })
    expect(revalidateTag).not.toHaveBeenCalled()
  })
})
