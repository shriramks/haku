// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import React from 'react'
import { render, screen, cleanup, waitFor } from '@testing-library/react'

// Band Computation shows the cost of equity the bands were built on. The risk-free rate is the user's own setting,
// read when the sheet opens; without that read the sheet would quietly show the 7% default for everyone.
const settings = vi.hoisted(() => ({ maybeSingle: vi.fn(), from: vi.fn(), select: vi.fn() }))
vi.mock('@/lib/supabase-browser', () => ({
  getSupabaseBrowser: () => ({
    from: (t: string) => { settings.from(t); return { select: (c: string) => { settings.select(c); return { maybeSingle: settings.maybeSingle } } } },
  }),
}))

import BandComputationSheet from '../../app/bands/[symbol]/BandComputationSheet'
import { DEFAULT_ERP } from '../band-calculator'
import type { BuyBand, StockAllocation } from '../types'

const band = {
  id: 'b', symbol: 'INFY', anchor_type: 'PE', eps: 60, pat_now: 300, pat_3yr_ago: 200, roce_3yr_avg: 25, mcap: 600_000,
  generated_at: '2026-06-01T00:00:00Z', last_updated_at: '2026-06-01T00:00:00Z',
} as unknown as BuyBand
const allocation = { id: 'a', symbol: 'INFY', category: 'Cap-Light Infra' } as unknown as StockAllocation
const open = () => render(<BandComputationSheet band={band} allocation={allocation} onClose={() => {}} />)
const pct = (n: number) => `${(n * 100).toFixed(1)}%`

afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.clearAllMocks() })

describe('Band Computation — risk-free rate', () => {
  it('reads the saved rate when it opens and works the cost of equity from it', async () => {
    settings.maybeSingle.mockResolvedValue({ data: { risk_free: 0.09 } })
    open()
    await waitFor(() => expect(screen.getByText(pct(0.09))).toBeTruthy())
    expect(screen.getByText(pct(0.09 + DEFAULT_ERP))).toBeTruthy()
    expect(settings.from).toHaveBeenCalledWith('user_settings')
    expect(settings.select).toHaveBeenCalledWith('risk_free')
  })

  it('shows the 7% default while the read is on its way, and when none is saved', async () => {
    settings.maybeSingle.mockResolvedValue({ data: null })
    open()
    expect(screen.getByText(pct(0.07))).toBeTruthy()
    await waitFor(() => expect(settings.maybeSingle).toHaveBeenCalledTimes(1))
    expect(screen.getByText(pct(0.07))).toBeTruthy()
  })
})
