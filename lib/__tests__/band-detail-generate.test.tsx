// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import React from 'react'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// Three taps on the band screen ask the server to do something and then re-render the page to show it: Regen Bands,
// Regen Financials (in the Financials sheet) and Generate in the Buy Levels sheet. A refusal or a dead connection
// must say so in the alert and not pretend; a success must re-render. The screen is real; the requests, the router
// and the browser data client are replaced.
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('@/app/actions', () => ({
  refreshBandPrices: vi.fn(async () => ({ failed: [] })),
  addBuyTranche: vi.fn(), updateBuyTranche: vi.fn(), deleteBuyTranche: vi.fn(), clearBuyTranches: vi.fn(),
  saveInvestability: vi.fn(), saveBandFinancials: vi.fn(), saveBandInputs: vi.fn(),
}))
vi.mock('@/components/UserMenu', () => ({ default: () => <span /> }))
vi.mock('@/lib/supabase-browser', () => ({
  getSupabaseBrowser: () => ({ from: () => ({ select: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
}))

import BandDetailClient from '../../app/bands/[symbol]/BandDetailClient'
import { dismissAlert, getAlert, OFFLINE } from '../error-alert'
import type { BuyBand, StockAllocation } from '../types'

const FY_ID = '11111111-1111-4111-8111-111111111111'
const band = {
  id: 'b', symbol: 'INFY', anchor_type: 'PE', eps: 60, pat_now: 300, pat_3yr_ago: 200, roce_3yr_avg: 25, mcap: 600_000,
  buy_low: 900, buy_high: 1000, mid_low: 1100, mid_high: 1300, trim_price: 1500, cmp: 1000, risk_multiplier: 1,
  generated_at: '2026-06-01T00:00:00Z', last_updated_at: '2026-06-01T00:00:00Z',
} as unknown as BuyBand
const allocation = { id: 'a', symbol: 'INFY', category: 'Cap-Light Infra' } as unknown as StockAllocation

const user = userEvent.setup()
const open = () => render(
  <BandDetailClient symbol="INFY" band={band} allocation={allocation} fyRow={null} allTimeQty={0} allTimeCost={0}
    tranches={[]} fyId={FY_ID} fyLabel="FY27" backHref="/bands" backLabel="Bands" investability={null}
    inrRate={1} prices={{}} initialSnapshot={null} initialPriorSnapshot={null} />)
const reply = (body: unknown, ok = true, status = 200) => vi.fn(async () => ({ ok, status, json: async () => body }))
const tap = (name: RegExp | string) => user.click(screen.getByRole('button', { name }))
const sent = (fetch: ReturnType<typeof vi.fn>) => {
  const [url, init] = fetch.mock.calls[0] as unknown as [string, { method: string; body: string }]
  return { url, method: init.method, body: JSON.parse(init.body) }
}

afterEach(() => { cleanup(); document.body.innerHTML = ''; dismissAlert(); vi.clearAllMocks(); vi.unstubAllGlobals() })

describe('Band screen — Regen Bands', () => {
  it('posts the regen for the symbol and re-renders on success', async () => {
    const fetch = reply({})
    vi.stubGlobal('fetch', fetch)
    open()
    await tap('Regen Bands')
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1))
    expect(sent(fetch)).toEqual({ url: '/api/bands/generate/INFY', method: 'POST', body: { action: 'bands', refetch: true } })
    expect(getAlert()).toBeNull()
  })

  it('shows the server\'s reason and does not re-render when refused', async () => {
    vi.stubGlobal('fetch', reply({ error: 'Screener has no data for INFY.' }, false, 422))
    open()
    await tap('Regen Bands')
    await waitFor(() => expect(getAlert()?.message).toBe('Screener has no data for INFY.'))
    expect(getAlert()).toMatchObject({ title: "Couldn't Regen Bands", symbol: 'INFY' })
    expect(router.refresh).not.toHaveBeenCalled()
  })

  it('names the status when a refusal carries no reason', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => { throw new Error('not json') } })))
    open()
    await tap('Regen Bands')
    await waitFor(() => expect(getAlert()?.message).toBe('The server returned 500.'))
  })

  it('alerts when the request cannot be sent, and the button works again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    open()
    await tap('Regen Bands')
    await waitFor(() => expect(getAlert()?.message).toBe(OFFLINE))
    expect((screen.getByRole('button', { name: 'Regen Bands' }) as HTMLButtonElement).disabled).toBe(false)
    expect(router.refresh).not.toHaveBeenCalled()
  })
})

describe('Band screen — Regen Financials', () => {
  it('posts the financials action from the Financials sheet and re-renders', async () => {
    const fetch = reply({})
    vi.stubGlobal('fetch', fetch)
    open()
    await tap(/Financials/)
    await tap('Regen Financials')
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1))
    expect(sent(fetch)).toEqual({ url: '/api/bands/generate/INFY', method: 'POST', body: { action: 'financials', refetch: true } })
  })

  it('alerts under its own title when refused', async () => {
    vi.stubGlobal('fetch', reply({ error: 'Screener is down.' }, false, 503))
    open()
    await tap(/Financials/)
    await tap('Regen Financials')
    await waitFor(() => expect(getAlert()).toMatchObject({ title: "Couldn't Regen Financials", message: 'Screener is down.' }))
    expect(router.refresh).not.toHaveBeenCalled()
  })
})

describe('Band screen — Generate buy levels', () => {
  const generate = async () => { await tap(/Buy Levels/); await tap('Generate') }

  it('posts the FY and re-renders when levels came back', async () => {
    const fetch = reply({ tranches: [{ id: 't' }] })
    vi.stubGlobal('fetch', fetch)
    open()
    await generate()
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1))
    expect(sent(fetch)).toEqual({ url: '/api/tranches/generate/INFY', method: 'POST', body: { fyId: FY_ID } })
    expect(getAlert()).toBeNull()
  })

  it('says why when the price is outside the buy zone, as information, without re-rendering', async () => {
    vi.stubGlobal('fetch', reply({ blocked: true, reason: 'CMP is above the buy band.' }))
    open()
    await generate()
    await waitFor(() => expect(getAlert()).toMatchObject({ title: 'No Buy Levels', message: 'CMP is above the buy band.', informational: true }))
    expect(router.refresh).not.toHaveBeenCalled()
  })

  it('points at the budget when no levels fit', async () => {
    vi.stubGlobal('fetch', reply({ tranches: [] }))
    open()
    await generate()
    await waitFor(() => expect(getAlert()).toMatchObject({ title: 'No Buy Levels', message: 'Check the remaining budget.' }))
    expect(router.refresh).not.toHaveBeenCalled()
  })

  it('alerts on a refusal and still re-renders, since a failed removal leaves new and old levels', async () => {
    vi.stubGlobal('fetch', reply({ error: 'Could not clear the old levels.' }, false, 500))
    open()
    await generate()
    await waitFor(() => expect(getAlert()).toMatchObject({ title: "Couldn't Generate Buy Levels", message: 'Could not clear the old levels.' }))
    expect(router.refresh).toHaveBeenCalledTimes(1)
  })

  it('alerts when the request cannot be sent', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    open()
    await generate()
    await waitFor(() => expect(getAlert()).toMatchObject({ title: "Couldn't Generate Buy Levels", message: OFFLINE }))
    expect(router.refresh).not.toHaveBeenCalled()
  })
})
