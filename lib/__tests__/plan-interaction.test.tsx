// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { render, screen, within, cleanup, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FiscalYear, StockAllocation } from '../types'

// The Plan screen, tapped for real (jsdom): the tests above this one only render strings, so none of them could tap
// a row. The server actions and the browser Supabase client are replaced; everything the user touches is real.
const deletes: { table: string; id: string }[] = []
const actions = vi.hoisted(() => ({
  savePlan: vi.fn(),
  revalidateAllocations: vi.fn(async () => {}),
  revalidateFiscalYears: vi.fn(async () => {}),
  getAllocationsForFY: vi.fn(async () => []),
  getSpentForFY: vi.fn(async () => ({})),
  checkFYHasTxns: vi.fn(async () => false),
  getPrevFYCarryover: vi.fn(async () => 0),
  copyAllocations: vi.fn(),
  lookupInstrument: vi.fn(),
  registerInstrument: vi.fn(),
}))
vi.mock('@/app/actions', () => actions)
vi.mock('@/app/portfolio/actions', () => ({ searchAmfiSchemes: vi.fn(async () => []) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }) }))
vi.mock('@/components/UserMenu', () => ({ default: () => <span /> }))
vi.mock('@/lib/supabase-browser', () => ({
  getSupabaseBrowser: () => ({
    from: (table: string) => ({
      update: () => ({ eq: async () => ({ error: null }) }),
      delete: () => ({ eq: async (_c: string, id: string) => { deletes.push({ table, id }); return { error: null } } }),
    }),
  }),
}))

import PlanClient from '../../app/plan/PlanClient'

const FY: FiscalYear = {
  id: '11111111-1111-4111-8111-111111111111', label: 'FY27', start_date: '2026-04-01', end_date: '2027-03-31',
  total_budget_inr: 1_000_000, unallocated_carryover_inr: 0, deploy_capital_inr: null,
  equity_pct: 70, debt_pct: 30, gold_pct: 0,
}
const row = (id: string, symbol: string, pct: number, kind: StockAllocation['kind'] = 'stock', exchange = 'NSE'): StockAllocation =>
  ({ id, fy_id: FY.id, symbol, exchange, kind, allocation_pct: pct, category: 'Core' })
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ROWS = [row(A, 'INFY', 40), row('b', 'NIFTYBEES', 30), row('c', 'PPF', 100, 'ppf', 'PPF'), row('d', 'GOLDCASE', 100, 'gold')]
const SPENT = { INFY: 225_000, NIFTYBEES: 215_000, PPF: 50_000 }

const user = userEvent.setup()
const renderPlan = () => render(<PlanClient fiscalYears={[FY]} initialFY={FY} initialAllocations={ROWS} initialSpent={SPENT} />)
const rowButton = (symbol: string) => screen.getByText(symbol).closest('button') as HTMLButtonElement

beforeEach(() => { deletes.length = 0; localStorage.clear() })
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('Plan screen', () => {
  it('shows invested and left on every row and sleeve', () => {
    renderPlan()
    expect(within(rowButton('INFY')).getByText('2.25')).toBeTruthy()   // invested
    expect(within(rowButton('INFY')).getByText('55')).toBeTruthy()     // left: 40% of 7 L = 2.8 L, less 2.25 L
    expect(within(rowButton('NIFTYBEES')).getByText('5')).toBeTruthy() // left: negative (over-invested)
  })

  it('a row on a sleeve with no money says so', () => {
    renderPlan()
    expect(within(rowButton('GOLDCASE')).getByText('No funds')).toBeTruthy()
  })

  it('tapping a row opens its sheet with the share control, the figures and Remove', async () => {
    renderPlan()
    await user.click(rowButton('INFY'))
    const dialogTitle = screen.getAllByText('INFY').length
    expect(dialogTitle).toBeGreaterThan(1)  // the row, and the sheet's title
    expect(screen.getByLabelText('Share')).toBeTruthy()
    expect(screen.getByText('Planned')).toBeTruthy()
    expect(screen.getAllByText('Invested').length).toBe(2)  // the column head, and the sheet's figure
    expect(screen.getByText('Remove from Plan')).toBeTruthy()
  })

  it('tapping any row opens a sheet, whatever its kind', async () => {
    renderPlan()
    for (const symbol of ['INFY', 'NIFTYBEES', 'PPF', 'GOLDCASE']) {
      await user.click(rowButton(symbol))
      expect(screen.getByText('Remove from Plan'), symbol).toBeTruthy()
      await user.click(screen.getByText('Cancel'))
      expect(screen.queryByText('Remove from Plan')).toBeNull()
    }
  })

  it('Remove from a row sheet removes the row, after a confirm', async () => {
    renderPlan()
    await user.click(rowButton('GOLDCASE'))
    await user.click(screen.getByText('Remove from Plan'))
    await user.click(screen.getByText('Remove', { selector: 'button' }))
    await waitFor(() => expect(screen.queryByText('GOLDCASE')).toBeNull())
    expect(deletes).toEqual([{ table: 'stock_allocations', id: 'd' }])
    expect(actions.revalidateAllocations).toHaveBeenCalled()
  })

  it('Save on a row sheet saves the share through savePlan, the pool unchanged', async () => {
    actions.savePlan.mockResolvedValue({ rows: ROWS.map(r => r.id === A ? { ...r, allocation_pct: 41 } : r) })
    renderPlan()
    await user.click(rowButton('INFY'))
    await user.click(screen.getByText('+'))
    await user.click(screen.getByText('Save'))
    expect(actions.savePlan).toHaveBeenCalledTimes(1)
    const sent = actions.savePlan.mock.calls[0][0]
    expect(sent.updates).toEqual([{ id: A, pct: 40.1 }])
    expect([sent.total_budget_inr, sent.equity_pct, sent.debt_pct, sent.gold_pct]).toEqual([1_000_000, 70, 30, 0])
    await waitFor(() => expect(screen.queryByText('Remove from Plan')).toBeNull())
  })

  it('a refused save keeps the row sheet open with the reason', async () => {
    actions.savePlan.mockResolvedValue({ error: 'A row share must be above 0%' })
    renderPlan()
    await user.click(rowButton('INFY'))
    await user.click(screen.getByText('+'))
    await user.click(screen.getByText('Save'))
    expect(await screen.findByText('A row share must be above 0%')).toBeTruthy()
    expect(screen.getByText('Remove from Plan')).toBeTruthy()
  })

  it('Edit on the Plan line opens the Plan sheet, and Save writes the pool through savePlan', async () => {
    actions.savePlan.mockResolvedValue({ rows: ROWS })
    renderPlan()
    await user.click(screen.getByText('Edit'))
    expect(screen.getByText('FY27 Plan')).toBeTruthy()
    await user.click(screen.getByLabelText('More Gold'))
    await user.click(screen.getByText('Save'))
    expect(actions.savePlan).toHaveBeenCalledTimes(1)
    const sent = actions.savePlan.mock.calls[0][0]
    expect([sent.total_budget_inr, sent.equity_pct, sent.debt_pct, sent.gold_pct]).toEqual([1_000_000, 70, 30, 1])
    expect(sent.updates).toEqual([])
    await waitFor(() => expect(screen.queryByText('FY27 Plan')).toBeNull())
  })

  it('has no Edit-mode header: the FY picker stays and there is no Cancel / Done', () => {
    renderPlan()
    expect(screen.queryByText('Done')).toBeNull()
    expect(screen.queryByText('Cancel')).toBeNull()
  })

  it('Add to Plan is on the screen and opens the Add sheet', async () => {
    renderPlan()
    await user.click(screen.getByText('Add to Plan'))
    expect(screen.getByText('Type')).toBeTruthy()
  })
})
