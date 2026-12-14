import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseDqydjLatest, checkDqydjRow, sp500Pe, fetchSp500Eps } from '../dqydj'

// Illustrative figures in the page's markup.
const row = (month: string, average: string, eps: string, pe: string) =>
  `<tr><td>${month}</td><td>${average}</td><td>${eps}</td><td>${pe}</td></tr>`
const page = (...rows: string[]) =>
  `<table class="other"><tr><td>99-9999</td></tr></table>
   <table class="has-fixed-layout sp500-pe-enhanced"><thead><tr class="table-toolbar"><th colspan="4">Data</th></tr>
   <tr><th>Month</th><th>Index Average</th><th>Earnings/Sh</th><th>Price/Earnings</th></tr></thead>
   <tbody>${rows.join('')}</tbody></table>`
const good = page(row('12-2025', '5000.00', '$200.00', '25'), row('01-2026', '5,200.00', '$208.00', '25'))
const now = new Date('2026-02-10T00:00:00Z')

describe('parseDqydjLatest', () => {
  it('reads the newest month, not the last row, with commas and currency signs stripped', () => {
    expect(parseDqydjLatest(good)).toEqual({ month: '2026-01', indexAverage: 5200, eps: 208, pe: 25 })
    const reversed = page(row('01-2026', '5200', '$208', '25'), row('12-2025', '5000', '$200', '25'))
    expect(parseDqydjLatest(reversed).month).toBe('2026-01')
  })

  it('fails on a missing table, no rows, or an unreadable newest row instead of using an older one', () => {
    expect(() => parseDqydjLatest('<html></html>')).toThrow(/table not found/)
    expect(() => parseDqydjLatest(page())).toThrow(/no monthly rows/)
    expect(() => parseDqydjLatest(page(row('12-2025', '5000', '$200', '25'), row('01-2026', '5200', '', '')))).toThrow(/unreadable/)
  })
})

describe('checkDqydjRow', () => {
  const latest = parseDqydjLatest(good)

  it('passes a consistent, recent row', () => {
    expect(() => checkDqydjRow(latest, now)).not.toThrow()
  })

  it('rejects a row whose average / earnings misses its own PE by more than 1%', () => {
    expect(() => checkDqydjRow({ ...latest, pe: 25.2 }, now)).not.toThrow()
    expect(() => checkDqydjRow({ ...latest, pe: 25.5 }, now)).toThrow(/does not add up/)
  })

  it('rejects a month that started more than 75 days ago', () => {
    expect(() => checkDqydjRow(latest, new Date('2026-03-17T00:00:00Z'))).not.toThrow()
    expect(() => checkDqydjRow(latest, new Date('2026-03-18T00:00:00Z'))).toThrow(/stale/)
  })
})

describe('sp500Pe', () => {
  it('is the level over the earnings', () => {
    expect(sp500Pe(5000, 200)).toBe(25)
  })

  it('rejects a PE outside 14–35 or a level that is not a number', () => {
    for (const level of [2000, 8000, 0, -1, NaN, Infinity]) expect(() => sp500Pe(level, 200)).toThrow(/outside sane range/)
  })
})

describe('fetchSp500Eps', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  const respond = (body: string, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })))

  it('returns the latest earnings per share', async () => {
    respond(good)
    expect(await fetchSp500Eps(now)).toBe(208)
  })

  it('fails on an HTTP error, a stale table or no answer', async () => {
    respond('', 503)
    await expect(fetchSp500Eps(now)).rejects.toThrow(/503/)
    respond(good)
    await expect(fetchSp500Eps(new Date('2026-06-01T00:00:00Z'))).rejects.toThrow(/stale/)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
    await expect(fetchSp500Eps(now)).rejects.toThrow(/dqydj\.com couldn't be reached/)
  })
})
