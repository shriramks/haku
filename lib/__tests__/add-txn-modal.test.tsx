// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import React from 'react'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// Add transaction reads what it can pick from (`loadAddOptions`) when it opens. Once that read was deleted along with
// a neighbouring effect and the Stock picker said "Loading…" forever; nothing failed. These tests open the real sheet
// with the server actions replaced.
const portfolio = vi.hoisted(() => ({
  loadAddOptions: vi.fn(),
  upsertMFund: vi.fn(),
  addMFTransaction: vi.fn(),
  addGoldTransaction: vi.fn(),
  addPPFTransaction: vi.fn(),
  addEPFTransaction: vi.fn(),
  searchAmfiSchemes: vi.fn(async () => ({ schemes: [] })),
}))
vi.mock('@/app/portfolio/actions', () => portfolio)
vi.mock('@/app/actions', () => ({ addStockTransaction: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }) }))

import AddTxnModal from '../../components/AddTxnModal'
import { todayISO } from '../formatter'

const user = userEvent.setup()
const options = (symbols: string[], extra: Record<string, unknown> = {}) => ({
  symbols, held: symbols, plans: [], currencies: {}, heldFunds: [], ...extra,
})
const open = (initialSymbol?: string) => render(<AddTxnModal onClose={() => {}} initialSymbol={initialSymbol} />)
const chip = (symbol: string) => screen.queryByRole('button', { name: symbol })

afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.clearAllMocks() })

describe('Add transaction — stock picker', () => {
  it('reads its options when it opens and shows each stock as a chip', async () => {
    portfolio.loadAddOptions.mockResolvedValue(options(['INFY', 'TCS']))
    open()
    expect(screen.getByText('Loading…')).toBeTruthy()
    await waitFor(() => expect(chip('INFY')).toBeTruthy())
    expect(chip('TCS')).toBeTruthy()
    expect(portfolio.loadAddOptions).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Loading…')).toBeNull()
  })

  it('says so when there are no stocks', async () => {
    portfolio.loadAddOptions.mockResolvedValue(options([]))
    open()
    await waitFor(() => expect(screen.getByText('No stocks yet')).toBeTruthy())
  })

  it('offers a retry when the read fails, and the retry reads again', async () => {
    portfolio.loadAddOptions.mockRejectedValueOnce(new Error('offline'))
    open()
    await waitFor(() => expect(screen.getByText('Could not load')).toBeTruthy())

    portfolio.loadAddOptions.mockResolvedValue(options(['INFY']))
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(chip('INFY')).toBeTruthy())
    expect(portfolio.loadAddOptions).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Could not load')).toBeNull()
  })

  it('narrows a buy to the plan of the year the trade is dated in', async () => {
    const year = Number(todayISO().slice(0, 4))
    portfolio.loadAddOptions.mockResolvedValue(options(['INFY', 'TCS'], {
      held: [], plans: [{ start: `${year}-01-01`, end: `${year}-12-31`, symbols: ['INFY'] }],
    }))
    open()
    await waitFor(() => expect(chip('INFY')).toBeTruthy())
    expect(chip('TCS')).toBeNull()
  })

  it('keeps a preselected stock that has a chip', async () => {
    portfolio.loadAddOptions.mockResolvedValue(options(['INFY', 'TCS']))
    open('TCS')
    await waitFor(() => expect(chip('TCS')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'clear' })).toBeTruthy()
  })

  it('drops a preselected stock that has no chip rather than leave it picked unseen', async () => {
    portfolio.loadAddOptions.mockResolvedValue(options(['INFY']))
    open('WIPRO')
    await waitFor(() => expect(chip('INFY')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'clear' })).toBeNull()
  })
})
