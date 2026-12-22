// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import React from 'react'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// The Transactions screen is rendered on the server with this FY's stocks only; the MF / Gold / PPF / EPF tables and
// older stock history are read by the client afterwards. If those reads stop happening the screen shows a part of the
// list as if it were all of it, and nothing fails. These tests open the real screen with the two reads replaced.
const portfolio = vi.hoisted(() => ({ loadPortfolioTables: vi.fn() }))
const actions = vi.hoisted(() => ({
  loadAllStockTransactions: vi.fn(),
  updateStockTransaction: vi.fn(),
  deleteStockTransaction: vi.fn(),
}))
vi.mock('@/app/portfolio/actions', () => ({
  ...portfolio,
  updateMFTransaction: vi.fn(), updateGoldTransaction: vi.fn(), updatePPFTransaction: vi.fn(),
  updateEPFTransaction: vi.fn(), deletePortfolioTransaction: vi.fn(),
}))
vi.mock('@/app/actions', () => actions)
vi.mock('@/components/UserMenu', () => ({ default: () => <span /> }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }) }))

import TransactionsClient from '../../app/transactions/TransactionsClient'
import type { FiscalYear, Transaction } from '../types'

const FY: FiscalYear = {
  id: '11111111-1111-4111-8111-111111111111', label: 'FY27', start_date: '2026-04-01', end_date: '2027-03-31',
  total_budget_inr: 1_000_000, carryover_inr: 0, equity_pct: 70, debt_pct: 30, gold_pct: 0,
}
const stock = (id: string, symbol: string, trade_date: string): Transaction => ({
  id, symbol, exchange: 'NSE', trade_date, trade_type: 'buy', quantity: 10, price: 100, fx_rate: 1, amount: 1000, notes: '',
})
const tables = (over: Record<string, unknown> = {}) => ({
  mfFunds: [], mfTransactions: [], sgbTransactions: [], epfTransactions: [],
  ppfTransactions: [{ id: 'p1', trade_date: '2026-06-10', trade_type: 'deposit', amount: 50_000, notes: '' }],
  ...over,
})

const user = userEvent.setup()
const open = (props: Partial<React.ComponentProps<typeof TransactionsClient>> = {}) =>
  render(<TransactionsClient
    transactions={[stock('s1', 'INFY', '2026-06-01')]} fiscalYears={[FY]} currentFY={FY} initialFyId={FY.id} {...props} />)

afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.clearAllMocks() })

describe('Transactions screen — lazy reads', () => {
  it('reads the portfolio tables and lists their rows beside the stocks', async () => {
    portfolio.loadPortfolioTables.mockResolvedValue(tables())
    open()
    expect(screen.getByText('INFY')).toBeTruthy()
    await waitFor(() => expect(screen.getAllByText('PPF')).toBeTruthy())
    expect(portfolio.loadPortfolioTables).toHaveBeenCalledTimes(1)
  })

  it('shows Loading, not an empty list, while the tables are on their way', async () => {
    portfolio.loadPortfolioTables.mockReturnValue(new Promise(() => {}))
    open({ transactions: [] })
    expect(screen.getByText('Loading transactions…')).toBeTruthy()
  })

  it('says Could not load when the read fails, and Retry reads again', async () => {
    portfolio.loadPortfolioTables.mockRejectedValueOnce(new Error('offline'))
    open()
    await waitFor(() => expect(screen.getByText('Could not load')).toBeTruthy())

    portfolio.loadPortfolioTables.mockResolvedValue(tables())
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getAllByText('PPF')).toBeTruthy())
    expect(portfolio.loadPortfolioTables).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Could not load')).toBeNull()
  })

  it('does not read the portfolio tables for one stock\'s own history', async () => {
    open({ filterSymbol: 'INFY', initialFyId: undefined })
    await screen.findAllByText('INFY')
    expect(portfolio.loadPortfolioTables).not.toHaveBeenCalled()
  })

  it('reads all-time stock history when Yearly is picked, and not before', async () => {
    portfolio.loadPortfolioTables.mockResolvedValue(tables())
    actions.loadAllStockTransactions.mockResolvedValue([stock('s1', 'INFY', '2026-06-01'), stock('s0', 'TCS', '2024-05-01')])
    open()
    await waitFor(() => expect(screen.getAllByText('PPF')).toBeTruthy())
    expect(actions.loadAllStockTransactions).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: /Log/ }))
    await user.click(screen.getByRole('menuitem', { name: /Yearly/ }))
    await waitFor(() => expect(actions.loadAllStockTransactions).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByText('Loading transactions…')).toBeNull())
  })

  it('says Could not load when the all-time read fails', async () => {
    portfolio.loadPortfolioTables.mockResolvedValue(tables())
    actions.loadAllStockTransactions.mockRejectedValue(new Error('offline'))
    open()
    await waitFor(() => expect(screen.getAllByText('PPF')).toBeTruthy())
    await user.click(screen.getByRole('button', { name: /Log/ }))
    await user.click(screen.getByRole('menuitem', { name: /Yearly/ }))
    await waitFor(() => expect(screen.getByText('Could not load')).toBeTruthy())
  })
})
