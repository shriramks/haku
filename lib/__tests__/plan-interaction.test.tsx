// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { render, screen, within, cleanup, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FiscalYear, StockAllocation } from '../types'

// The Plan screen, tapped for real (jsdom): the tests above this one only render strings, so none of them could tap
// a row. The server actions and the browser Supabase client are replaced; everything the user touches is real.
const actions = vi.hoisted(() => ({
  savePlan: vi.fn(),
  deletePlan: vi.fn(async () => ({ error: null as string | null })),
  copyAllocations: vi.fn(async () => ({ error: null })),
  updatePlanRowCategory: vi.fn(async () => ({ error: null as string | null })),
  removePlanRow: vi.fn(async () => ({ error: null as string | null })),
  clearPlanRows: vi.fn(async () => ({ error: null as string | null })),
  createPlan: vi.fn(),
  renameSymbol: vi.fn(async () => ({ error: null as string | null })),
  lookupInstrument: vi.fn(),
  registerInstrument: vi.fn(),
}))
vi.mock('@/app/actions', () => actions)
vi.mock('@/app/portfolio/actions', () => ({ searchAmfiSchemes: vi.fn(async () => []) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }) }))
vi.mock('@/components/UserMenu', () => ({ default: () => <span /> }))
vi.mock('@/lib/supabase-browser', () => ({ getSupabaseBrowser: () => ({}) }))

import PlanClient from '../../app/plan/PlanClient'
import { dismissAlert, getAlert } from '../error-alert'

const FY: FiscalYear = {
  id: '11111111-1111-4111-8111-111111111111', label: 'FY27', start_date: '2026-04-01', end_date: '2027-03-31',
  total_budget_inr: 1_000_000, carryover_inr: 0, 
  equity_pct: 70, debt_pct: 30, gold_pct: 0,
}
const row = (id: string, symbol: string, pct: number, kind: StockAllocation['kind'] = 'stock', exchange = 'NSE'): StockAllocation =>
  ({ id, fy_id: FY.id, symbol, exchange, kind, allocation_pct: pct, category: 'Core' })
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ROWS = [row(A, 'INFY', 40), row('b', 'NIFTYBEES', 30), row('c', 'PPF', 100, 'ppf', 'PPF'), row('d', 'GOLDCASE', 100, 'gold')]
const bought = (amount: number) => ({ bought: amount, sold: 0, held: amount })
const ACTIVITY = { INFY: bought(225_000), NIFTYBEES: bought(215_000), PPF: bought(50_000) }

const user = userEvent.setup()
const renderPlan = (fy: FiscalYear = FY, rows: StockAllocation[] = ROWS) =>
  render(<PlanClient fiscalYears={[fy]} fy={fy} allocations={rows} activity={ACTIVITY} fyHasTrades={false} />)
const rowButton = (symbol: string) => screen.getByText(symbol).closest('button') as HTMLButtonElement

beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup(); dismissAlert(); vi.clearAllMocks() })

describe('Plan screen', () => {
  it('shows invested and left on every row and sleeve', () => {
    renderPlan()
    expect(within(rowButton('INFY')).getByText('2.25')).toBeTruthy()   // invested
    expect(within(rowButton('INFY')).getByText('55')).toBeTruthy()     // left: 40% of 7 L = 2.8 L, less 2.25 L
    expect(within(rowButton('NIFTYBEES')).getByText('5')).toBeTruthy() // left: negative (over-invested)
  })

  it('a sale shows on the row sheet and adds to Left', async () => {
    render(<PlanClient fiscalYears={[FY]} fy={FY} allocations={ROWS} activity={{ INFY: { bought: 0, sold: 70_000, held: 0 } }} fyHasTrades={false} />)
    expect(within(rowButton('INFY')).getByText('3.5')).toBeTruthy()   // left: 2.8 L plan + 70 K sold
    await user.click(rowButton('INFY'))
    expect(screen.getByText('Sold')).toBeTruthy()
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
    expect(screen.getByText('Bought')).toBeTruthy()
    expect(screen.queryByText('Sold')).toBeNull()   // nothing sold this FY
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

  it('Remove from a row sheet deletes the row after a confirm, and the next server render drops it', async () => {
    const { rerender } = renderPlan()
    await user.click(rowButton('GOLDCASE'))
    await user.click(screen.getByText('Remove from Plan'))
    await user.click(screen.getByText('Remove', { selector: 'button' }))
    expect(actions.removePlanRow).toHaveBeenCalledWith('d')
    await waitFor(() => expect(screen.queryByText('Remove from Plan')).toBeNull())
    // What the revalidation sends back: the screen holds no copy of the rows.
    rerender(<PlanClient fiscalYears={[FY]} fy={FY} allocations={ROWS.filter(r => r.id !== 'd')} activity={ACTIVITY} fyHasTrades={false} />)
    expect(screen.queryByText('GOLDCASE')).toBeNull()
  })

  it('a failed Remove keeps the sheet open and says why', async () => {
    actions.removePlanRow.mockResolvedValueOnce({ error: 'Could not remove' })
    renderPlan()
    await user.click(rowButton('GOLDCASE'))
    await user.click(screen.getByText('Remove from Plan'))
    await user.click(screen.getByText('Remove', { selector: 'button' }))
    await waitFor(() => expect(getAlert()?.message).toBe('Could not remove. The plan is unchanged.'))
  })

  it('Rename Ticker asks first, renames only on confirm, and shows a refusal', async () => {
    actions.renameSymbol.mockResolvedValueOnce({ error: 'NEWCO is already in use' })
    renderPlan()
    await user.click(rowButton('INFY'))
    await user.click(screen.getByText('Rename Ticker'))
    const input = screen.getByDisplayValue('INFY')
    await user.clear(input)
    await user.type(input, 'newco{Enter}')
    expect(screen.getByText('Rename INFY to NEWCO?')).toBeTruthy()
    expect(actions.renameSymbol).not.toHaveBeenCalled()
    await user.click(screen.getByText('Rename', { selector: 'button' }))
    expect(actions.renameSymbol).toHaveBeenCalledWith('INFY', 'NEWCO')
    await waitFor(() => expect(getAlert()?.message).toBe('NEWCO is already in use. The plan is unchanged.'))
  })

  it('Save on a row sheet saves the share through savePlan, the pool unchanged', async () => {
    actions.savePlan.mockResolvedValue({ error: null })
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
    await waitFor(() => expect(getAlert()?.message).toBe('A row share must be above 0%. The plan is unchanged.'))
    expect(screen.getByText('Remove from Plan')).toBeTruthy()
  })

  it('Edit on the Plan line opens the Plan sheet, and Save writes the pool through savePlan', async () => {
    actions.savePlan.mockResolvedValue({ error: null })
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

  it('switching Market leaves the Symbol field before removing it, so iOS closes the keyboard properly', async () => {
    renderPlan()
    await user.click(screen.getByText('Add to Plan'))
    const field = screen.getByPlaceholderText('INFY')
    field.focus()
    let leftWhileOnScreen = false
    field.addEventListener('blur', () => { leftWhileOnScreen = field.isConnected })
    fireEvent.click(screen.getByRole('button', { name: 'Other' }))   // like iOS, a tap that does not move focus
    expect(leftWhileOnScreen).toBe(true)
    expect(screen.queryByPlaceholderText('INFY')).toBeNull()
  })

  it('deletes a year with no trades after a confirm, and forgets it as the remembered year', async () => {
    localStorage.setItem('haku_fy', FY.label)
    renderPlan()
    await user.click(screen.getByText('Edit'))
    await user.click(screen.getByText('Delete Plan'))
    expect(actions.deletePlan).not.toHaveBeenCalled()
    await user.click(screen.getByText('Delete', { selector: 'button' }))
    expect(actions.deletePlan).toHaveBeenCalledWith(FY.id)
    await waitFor(() => expect(screen.queryByText('FY27 Plan')).toBeNull())
    expect(localStorage.getItem('haku_fy')).toBeNull()
  })

  it('a refused delete keeps the Plan sheet open with the reason', async () => {
    actions.deletePlan.mockResolvedValueOnce({ error: 'Could not delete' })
    renderPlan()
    await user.click(screen.getByText('Edit'))
    await user.click(screen.getByText('Delete Plan'))
    await user.click(screen.getByText('Delete', { selector: 'button' }))
    await waitFor(() => expect(getAlert()?.message).toBe('Could not delete. The plan is unchanged.'))
    expect(screen.getByText('FY27 Plan')).toBeTruthy()
  })

  it('a year with trades offers neither Delete Plan nor Clear All', async () => {
    render(<PlanClient fiscalYears={[FY]} fy={FY} allocations={ROWS} activity={ACTIVITY} fyHasTrades />)
    expect(screen.queryByText('Clear All')).toBeNull()
    await user.click(screen.getByText('Edit'))
    expect(screen.queryByText('Delete Plan')).toBeNull()
    expect(screen.queryByText('Clear Plan')).toBeNull()
  })

  it('offers the next year from the picker when there is only one', async () => {
    renderPlan()
    await user.click(screen.getByText('FY27', { selector: 'button' }))
    expect(screen.getByText('New fiscal year')).toBeTruthy()
  })

  describe('Unassigned line', () => {
    const unassigned = () => screen.getByText('Unassigned').closest('button') as HTMLButtonElement

    it('under Equity shows rows as they are, previews the one picked, and saves it', async () => {
      actions.savePlan.mockResolvedValue({ error: null })
      renderPlan()  // Equity rows add to 70: 30 is free
      await user.click(unassigned())
      const choice = (symbol: string) => screen.getAllByText(symbol)[1].closest('button') as HTMLButtonElement
      expect(choice('INFY').textContent).toBe('INFY40%55K')            // as it is now: 2.8 L plan less 2.25 L
      await user.click(screen.getByText('Save'))
      expect(actions.savePlan).not.toHaveBeenCalled()                  // nothing picked yet
      await user.click(choice('INFY'))
      expect(choice('INFY').textContent).toBe('INFY40% → 70%2.65L')    // 4.9 L plan less 2.25 L
      expect(choice('NIFTYBEES').textContent).not.toContain('→')
      await user.click(choice('NIFTYBEES'))
      await user.click(screen.getByText('Save'))
      expect(actions.savePlan.mock.calls[0][0].updates).toEqual([{ id: 'b', pct: 60 }])
    })

    it('under Equity can add a row instead, starting at the free share', async () => {
      renderPlan()
      await user.click(unassigned())
      await user.click(screen.getAllByText('Add to Plan')[1])
      expect(screen.getByPlaceholderText('INFY')).toBeTruthy()  // the stock's symbol field: the Equity body
      expect(screen.getAllByDisplayValue('30').length).toBeGreaterThan(0)  // the stepper and the slider
    })

    it('under Debt opens Add to Plan on Debt, starting at the free share', async () => {
      // Equity keeps its rows (30 free); Debt has no rows at all, so all 100 of it is free
      renderPlan(FY, ROWS.filter(r => r.kind === 'stock'))
      await user.click(screen.getAllByText('Unassigned')[1].closest('button') as HTMLButtonElement)
      expect(screen.getByText('Instrument')).toBeTruthy()            // PPF | Fund: the Debt body
      expect(screen.queryByPlaceholderText('INFY')).toBeNull()
      expect(screen.getAllByDisplayValue('100').length).toBeGreaterThan(0)
    })

    it('under Debt with a PPF row already in the plan opens on the fund search', async () => {
      renderPlan(FY, ROWS.map(r => r.symbol === 'PPF' ? { ...r, allocation_pct: 60 } : r))
      await user.click(screen.getAllByText('Unassigned')[1].closest('button') as HTMLButtonElement)
      await user.click(screen.getAllByText('Add to Plan')[1])
      expect(screen.getByPlaceholderText('Search debt and arbitrage funds…')).toBeTruthy()
      expect(screen.queryByPlaceholderText('INFY')).toBeNull()
    })

    it('under Gold opens Add to Plan on Gold while an instrument is still missing', async () => {
      const fy = { ...FY, equity_pct: 60, debt_pct: 30, gold_pct: 10 }
      renderPlan(fy, [ROWS[0], ROWS[1], ROWS[2], { ...ROWS[3], allocation_pct: 50 }])
      const lines = screen.getAllByText('Unassigned')
      await user.click(lines[lines.length - 1].closest('button') as HTMLButtonElement)
      await user.click(screen.getAllByText('Add to Plan')[1])
      expect(screen.getByText('Type')).toBeTruthy()
      expect(screen.queryByPlaceholderText('INFY')).toBeNull()                                   // not Equity
      expect(screen.queryByPlaceholderText('Search debt and arbitrage funds…')).toBeNull()       // not Debt
      expect(screen.getAllByDisplayValue('50').length).toBeGreaterThan(0)
    })

    it('under Gold offers only the rows once SGB and GOLDCASE are both in the plan', async () => {
      const fy = { ...FY, equity_pct: 60, debt_pct: 30, gold_pct: 10 }
      const gold = [{ ...ROWS[3], allocation_pct: 40 }, row('e', 'SGB', 40, 'gold', 'GOLD')]
      renderPlan(fy, [ROWS[0], ROWS[1], ROWS[2], ...gold])
      const lines = screen.getAllByText('Unassigned')
      await user.click(lines[lines.length - 1].closest('button') as HTMLButtonElement)
      expect(screen.getAllByText('SGB')).toHaveLength(2)
      expect(screen.getAllByText('Add to Plan')).toHaveLength(1)   // the screen's own, none in the sheet
    })

    it('Over opens the rows with no Add to Plan; the pool line is not tappable', async () => {
      renderPlan({ ...FY, equity_pct: 80, debt_pct: 30, gold_pct: 0 }, [row('a', 'INFY', 60), row('b', 'NIFTYBEES', 60), ROWS[2], ROWS[3]])
      // Equity is over (120%); so is the pool (110%): two Over lines, neither a button
      const overs = screen.getAllByText('Over')
      expect(overs).toHaveLength(2)
      expect(overs[1].closest('button')).toBeNull()
      await user.click(overs[0].closest('button') as HTMLButtonElement)
      expect(screen.getAllByText('INFY')).toHaveLength(2)
      expect(screen.getAllByText('Add to Plan')).toHaveLength(1)
    })

    it('the pool line is plain text when the sleeves leave part of the pool free', () => {
      renderPlan({ ...FY, equity_pct: 60, debt_pct: 30, gold_pct: 0 })
      const lines = screen.getAllByText('Unassigned')
      expect(lines[lines.length - 1].closest('button')).toBeNull()
    })
  })
})
