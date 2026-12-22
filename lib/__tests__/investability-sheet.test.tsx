// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import React from 'react'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// "Generate with AI" asks the server to score the ten gates. The scores must land on the sheet and be reported saved;
// a refusal or a dead connection must leave the scores as they were and say why in the alert. The sheet is real; the
// request and the save are replaced.
const actions = vi.hoisted(() => ({ saveInvestability: vi.fn(async () => ({ error: null as string | null })) }))
vi.mock('@/app/actions', () => actions)

import InvestabilitySheet from '../../app/bands/[symbol]/InvestabilitySheet'
import { dismissAlert, getAlert, OFFLINE } from '../error-alert'
import type { Investability } from '../types'

const gate = (n: number) => ({
  g1_moat: n, g2_owner_earnings: n, g3_capital_efficiency: n, g4_innovation: n, g5_execution_track: n,
  g6_sector_winds: n, g7_governance: n, g8_supply_regulatory: n, g9_market_cap: n, g10_capital_discipline: n,
})
const scored = (n: number) => ({ ...gate(n), rationale: { g1_moat: 'Wide moat' } })

const user = userEvent.setup()
const onSaved = vi.fn()
const open = (initial: Investability | null = null) =>
  render(<InvestabilitySheet symbol="INFY" initialInvestability={initial} onClose={() => {}} onSaved={onSaved} />)
const reply = (body: unknown, ok = true, status = 200) => vi.fn(async () => ({ ok, status, json: async () => body }))
const generate = () => screen.getByRole('button', { name: /Generate with AI|Regenerate/ })

afterEach(() => { cleanup(); document.body.innerHTML = ''; dismissAlert(); vi.clearAllMocks(); vi.unstubAllGlobals() })

describe('Investability — Generate with AI', () => {
  it('posts for the symbol, shows the scores it returns, and reports saved', async () => {
    const fetch = reply({ investability: scored(3) })
    vi.stubGlobal('fetch', fetch)
    open()
    expect(screen.getByText('Not Investable')).toBeTruthy()
    await user.click(generate())
    await waitFor(() => expect(screen.getByText('Investable')).toBeTruthy())
    expect(fetch).toHaveBeenCalledWith('/api/investability/generate/INFY', { method: 'POST' })
    expect(screen.getByRole('button', { name: /Regenerate/ })).toBeTruthy()
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(getAlert()).toBeNull()
  })

  it('keeps the scores and says why when the server refuses', async () => {
    vi.stubGlobal('fetch', reply({ error: 'Add a Gemini key in Settings.' }, false, 400))
    open({ id: 'i', symbol: 'INFY', assessed_at: '', total_score: 30, investable: true, notes: '', ...scored(3) } as Investability)
    await user.click(generate())
    await waitFor(() => expect(getAlert()?.message).toBe('Add a Gemini key in Settings.'))
    expect(getAlert()?.title).toBe("Couldn't Generate Scores")
    expect(getAlert()?.symbol).toBe('INFY')
    expect(screen.getByText('Investable')).toBeTruthy()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('names the status when a refusal carries no reason', async () => {
    vi.stubGlobal('fetch', reply({}, false, 502))
    open()
    await user.click(generate())
    await waitFor(() => expect(getAlert()?.message).toBe('The server returned 502.'))
  })

  it('says the server could not be reached for a real network failure, not the browser\'s own wording', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    open()
    await user.click(generate())
    await waitFor(() => expect(getAlert()?.message).toBe(OFFLINE))
  })

  it('says so when a successful reply carries no scores, and the button is usable again', async () => {
    vi.stubGlobal('fetch', reply({}))
    open()
    await user.click(generate())
    await waitFor(() => expect(getAlert()?.message).toBe('The server sent no scores.'))
    expect((generate() as HTMLButtonElement).disabled).toBe(false)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('alerts when the request cannot be sent, and the button is usable again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw 'offline' }))
    open()
    await user.click(generate())
    await waitFor(() => expect(getAlert()?.title).toBe("Couldn't Generate Scores"))
    expect(getAlert()?.message).toBe(OFFLINE)
    expect((generate() as HTMLButtonElement).disabled).toBe(false)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('is disabled while the request is on its way', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    open()
    await user.click(generate())
    const busy = await screen.findByRole('button', { name: /Analysing with Gemini/ })
    expect((busy as HTMLButtonElement).disabled).toBe(true)
  })
})
