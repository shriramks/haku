// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import React from 'react'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// The Prices button on Portfolio saves fresh prices server-side, re-renders the page so it reads them back, and says
// how it went: Updated, or Retry when anything failed. The screen is real; the request and the router are replaced.
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('@/app/actions', () => ({ updateStockTransaction: vi.fn(), deleteStockTransaction: vi.fn() }))
vi.mock('@/app/portfolio/actions', () => ({
  updateMFTransaction: vi.fn(), updateGoldTransaction: vi.fn(), updatePPFTransaction: vi.fn(),
  updateEPFTransaction: vi.fn(), deletePortfolioTransaction: vi.fn(),
}))
vi.mock('@/components/UserMenu', () => ({ default: () => <span /> }))

import PortfolioClient from '../../app/portfolio/PortfolioClient'
import type { PortfolioData } from '../portfolio-compute'

const data = {
  scopes: {
    all: {
      key: 'all', label: 'All', bar: [], barHighlight: null, sections: {},
      summary: { totalCurrent: 0, totalGain: 0, totalInvested: 0, xirr: null, totalGain1d: 0, dayPct: null },
    },
  },
  rows: { stocks: [], mf: [], sgb: [], physical: [] },
  estimates: { ppf: null, epf: null },
} as unknown as PortfolioData

const user = userEvent.setup()
const open = (pricesStale = false) =>
  render(<PortfolioClient data={data} pricesStale={pricesStale} ppfTransactions={[]} epfTransactions={[]} />)
const reply = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }))
const button = () => screen.getByRole('button', { name: /Prices|Retry|Updat/ })

afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.clearAllMocks(); vi.unstubAllGlobals() })

describe('Portfolio — Prices button', () => {
  it('posts the refresh, then re-renders the page so it reads the saved prices', async () => {
    const fetch = reply({ stocks: { failed: [] } })
    vi.stubGlobal('fetch', fetch)
    open()
    await user.click(button())
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1))
    expect(fetch).toHaveBeenCalledWith('/api/portfolio/prices/refresh', { method: 'POST' })
    await waitFor(() => expect(screen.getByText('Updated')).toBeTruthy())
  })

  it('stays on Retry when some stock prices failed', async () => {
    vi.stubGlobal('fetch', reply({ stocks: { failed: ['INFY'] } }))
    open()
    await user.click(button())
    await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy())
  })

  it('stays on Retry when the gold price failed', async () => {
    vi.stubGlobal('fetch', reply({ stocks: { failed: [] }, gold: 'failed' }))
    open()
    await user.click(button())
    await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy())
  })

  it('stays on Retry when a US price or the rate failed', async () => {
    vi.stubGlobal('fetch', reply({ us: { requested: 2, updated: 1, fx: 'ok' } }))
    open()
    await user.click(button())
    await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy())
  })

  it('stays on Retry when the request is refused, and still re-renders', async () => {
    vi.stubGlobal('fetch', reply({}, false))
    open()
    await user.click(button())
    await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy())
    expect(router.refresh).toHaveBeenCalledTimes(1)
  })

  it('stays on Retry when the request cannot be sent, and still re-renders', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    open()
    await user.click(button())
    await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy())
    expect(router.refresh).toHaveBeenCalledTimes(1)
  })
})
