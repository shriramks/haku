import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cnbcListing, fetchHoldingCloses, parseCnbcCloses, parseNseCloseFile } from '../close-sources'

const HEAD = 'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE'
const row = (symbol: string, series: string, last: number, close: number, date = '22-Dec-2026') => `${symbol}, ${series}, ${date}, 1, 1, 1, 1, ${last}, ${close}, 1`
const file = (...rows: string[]) => [HEAD, ...rows, ''].join('\n')

const bars = (...days: [string, number][]) => ({
  barData: { priceBars: days.map(([day, close]) => ({ tradeTime: `${day.replaceAll('-', '')}000000`, close: close.toFixed(4) })) },
})

describe('parseNseCloseFile', () => {
  it('reads the official close, not the last price, and leaves debt series out', () => {
    const closes = parseNseCloseFile(file(row('AAA', 'EQ', 101.2, 101.27), row('BBB', 'SM', 5, 6), row('AAA', 'N1', 999, 999)), '2026-12-22')!
    expect([...closes]).toEqual([['AAA', 101.27], ['BBB', 6]])
  })

  it('has nothing for a day answered with an earlier session’s file', () => {
    expect(parseNseCloseFile(file(row('AAA', 'EQ', 1, 2, '18-Dec-2026')), '2026-12-20')).toBeNull()
  })

  it('throws on a reply that is not the price file', () => {
    expect(() => parseNseCloseFile('<html>Access Denied</html>', '2026-12-22')).toThrow()
  })
})

describe('cnbcListing', () => {
  it('names US and London listings, and no other exchange', () => {
    expect(cnbcListing('AAPL')?.symbol).toBe('AAPL')
    expect(cnbcListing('BRK-B')?.symbol).toBe('BRK.B')
    expect(cnbcListing('VUAA.L')?.symbol).toBe('VUAA-GB')
    expect(cnbcListing('ABC.DE')).toBeNull()
  })
})

describe('parseCnbcCloses', () => {
  const us = cnbcListing('AAPL')!
  const reply = bars(['2026-12-21', 10], ['2026-12-22', 11])

  it('keeps a day once its session has closed on the exchange', () => {
    // 22 Dec 16:30 in New York, already 23 Dec in India.
    expect(parseCnbcCloses(reply, us, new Date('2026-12-22T21:30:00Z'))!.bars).toEqual([['2026-12-21', 10], ['2026-12-22', 11]])
  })

  it('leaves out a session still trading', () => {
    // 00:30 IST on 23 Dec is 14:00 on 22 Dec in New York.
    expect(parseCnbcCloses(reply, us, new Date('2026-12-22T19:00:00Z'))!.bars).toEqual([['2026-12-21', 10]])
  })

  it('is null on a reply with no bars', () => {
    expect(parseCnbcCloses({}, us, new Date())).toBeNull()
  })
})

describe('fetchHoldingCloses', () => {
  const nse = (yahooSymbol: string) => ({ symbol: yahooSymbol.split('.')[0], yahooSymbol })
  const reply = (status: number, body: unknown = '') => ({ ok: status === 200, status, text: async () => body, json: async () => body })
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-23T08:00:00Z'))
    fetchMock = vi.fn(async (url: string) => {
      if (url.includes('cnbc')) return reply(200, bars(['2026-12-22', 20]))
      // Sunday the 20th is answered with Friday's file.
      if (url.includes('20122026')) return reply(200, file(row('AAA', 'EQ', 1, 9, '18-Dec-2026')))
      if (url.includes('21122026')) return reply(200, file(row('AAA', 'EQ', 1, 10, '21-Dec-2026'), row('BBB', 'EQ', 1, 30, '21-Dec-2026')))
      if (url.includes('22122026')) return reply(200, file(row('AAA', 'EQ', 1, 11)))
      return reply(404)
    })
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('reads each NSE file once for all NSE symbols, skipping days with none', async () => {
    const got = await fetchHoldingCloses([nse('AAA.NS'), nse('BBB.NS'), nse('CCC.NS')])
    expect(got).toEqual([
      ['AAA', { on: '2026-12-23', bars: [['2026-12-21', 10], ['2026-12-22', 11]] }],
      ['BBB', { on: '2026-12-23', bars: [['2026-12-21', 30]] }],
      ['CCC', null],
    ])
    expect(fetchMock).toHaveBeenCalledTimes(12)
  })

  it('gives no NSE closes when any file cannot be read, so the saved ones stay', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('22122026') ? reply(403) : url.includes('21122026') ? reply(200, file(row('AAA', 'EQ', 1, 10, '21-Dec-2026'))) : reply(404))
    expect(await fetchHoldingCloses([nse('AAA.NS')])).toEqual([['AAA', null]])
  })

  it('asks CNBC for an overseas listing and no NSE file', async () => {
    const got = await fetchHoldingCloses([{ symbol: 'VUAA', yahooSymbol: 'VUAA.L' }])
    expect(got).toEqual([['VUAA', { on: '2026-12-23', bars: [['2026-12-22', 20]] }]])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
