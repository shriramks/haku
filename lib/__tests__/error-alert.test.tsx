// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react'

const { saveBandFinancials } = vi.hoisted(() => ({ saveBandFinancials: vi.fn() }))
vi.mock('next/navigation', () => ({ usePathname: () => '/bands/VUAA' }))
vi.mock('@/app/actions', () => ({ saveBandFinancials }))

import ErrorAlert from '../../components/ErrorAlert'
import FinancialsSheet from '../../app/bands/[symbol]/FinancialsSheet'
import { dismissAlert, getAlert, showAlert } from '../error-alert'
import { fetchSource } from '../fetch-source'

afterEach(() => { cleanup(); act(() => dismissAlert()); vi.unstubAllGlobals() })

describe('ErrorAlert', () => {
  it('shows the whole message and closes only on OK', () => {
    render(<ErrorAlert />)
    act(() => showAlert({ title: "Couldn't Save", message: 'duplicate key value.' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog.textContent).toContain("Couldn't Save")
    expect(dialog.textContent).toContain('duplicate key value.')
    fireEvent.click(dialog.parentElement!.previousElementSibling!)   // the backdrop
    expect(screen.queryByRole('alertdialog')).not.toBeNull()
    fireEvent.click(screen.getByText('OK'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('shares the message with the screen and symbol', async () => {
    const share = vi.fn(async (_: { text: string }) => {})
    vi.stubGlobal('navigator', { share })
    render(<ErrorAlert />)
    act(() => showAlert({ title: "Couldn't Regen Bands", message: 'multpl.com timed out.', symbol: 'VUAA' }, new Date('2026-12-14T09:00:00Z')))
    fireEvent.click(screen.getByText('Share'))
    await waitFor(() => expect(share).toHaveBeenCalled())
    expect(share.mock.calls[0][0].text).toBe(
      "Couldn't Regen Bands\nmultpl.com timed out.\n\nTime: 2026-12-14T09:00:00.000Z\nScreen: /bands/VUAA\nSymbol: VUAA")
  })

  it('copies where there is no share sheet', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    render(<ErrorAlert />)
    act(() => showAlert({ title: "Couldn't Save", message: 'Not signed in' }))
    fireEvent.click(screen.getByText('Share'))
    await waitFor(() => screen.getByText('Copied'))
  })

  it('a refusal that only informs has no Share', () => {
    render(<ErrorAlert />)
    act(() => showAlert({ title: 'No Buy Levels', message: 'Outside the buy zone.', informational: true }))
    expect(screen.queryByText('Share')).toBeNull()
  })
})

describe('Financials Save on an index row', () => {
  beforeEach(() => { saveBandFinancials.mockReset() })

  function open(onRecomputeBands: () => Promise<boolean>) {
    render(
      <FinancialsSheet symbol="VUAA" band={{ index_pe: 23.9, cmp: 138 } as never} allocation={{ category: 'S&P 500 Index' } as never}
        generating={false} refreshingFinancials={false} onGenerateBands={() => {}} onRecomputeBands={onRecomputeBands}
        onRefreshFinancials={() => {}} onClose={() => {}} />)
    fireEvent.click(screen.getByText('Save'))
  }

  it('says Bands updated only once the recompute has finished', async () => {
    saveBandFinancials.mockResolvedValue({ band: {}, error: null })
    let finish!: (ok: boolean) => void
    const recompute = vi.fn(() => new Promise<boolean>(r => { finish = r }))
    open(recompute)
    await waitFor(() => expect(recompute).toHaveBeenCalled())
    expect(screen.queryByText('Bands updated')).toBeNull()
    await act(async () => finish(true))
    screen.getByText('Bands updated')
  })

  it('a failed recompute claims nothing', async () => {
    saveBandFinancials.mockResolvedValue({ band: {}, error: null })
    const recompute = vi.fn(async () => false)
    open(recompute)
    await waitFor(() => expect(recompute).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.queryByText('Bands updated')).toBeNull()
  })

  it("a refused save alerts with the server's reason and recomputes nothing", async () => {
    saveBandFinancials.mockResolvedValue({ band: null, error: 'VUAA is not in your allocations' })
    const recompute = vi.fn(async () => true)
    open(recompute)
    await waitFor(() => expect(getAlert()?.message).toBe('VUAA is not in your allocations'))
    expect(getAlert()?.title).toBe("Couldn't Save")
    expect(recompute).not.toHaveBeenCalled()
  })
})

describe('fetchSource', () => {
  it('names the feed and the cause when there is no answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }) }))
    await expect(fetchSource('multpl.com', 'https://example.test')).rejects.toThrow("multpl.com couldn't be reached (ECONNREFUSED).")
  })
})
