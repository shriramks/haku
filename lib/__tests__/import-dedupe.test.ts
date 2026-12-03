import { describe, expect, it } from 'vitest'
import { newTrades } from '../import-dedupe'
import { selectAll } from '../select-all'

const fill = { symbol: 'TCS', trade_date: '2026-10-09', trade_type: 'buy', quantity: 10, price: 100 }

describe('newTrades', () => {
  it('counts identical fills: only those beyond the stored number are new', () => {
    expect(newTrades([fill, fill, fill], [fill])).toHaveLength(2)
    expect(newTrades([fill], [fill, fill])).toHaveLength(0)
  })

  it('a difference in any of symbol, date, side, quantity or price makes a trade new', () => {
    const others = [{ symbol: 'ITC' }, { trade_date: '2026-10-10' }, { trade_type: 'sell' }, { quantity: 11 }, { price: 100.05 }]
    for (const other of others) expect(newTrades([{ ...fill, ...other }], [fill])).toHaveLength(1)
  })

  it('compares at the stored precision, whatever the type', () => {
    expect(newTrades([{ ...fill, price: 100.00001 }], [{ ...fill, quantity: '10.000000', price: '100.0000' }])).toHaveLength(0)
  })
})

describe('selectAll', () => {
  it('reads past the row limit, even one below the page size', async () => {
    const all = Array.from({ length: 25 }, (_, i) => i)
    const res = await selectAll(async from => ({ data: all.slice(from, from + 10), error: null }))
    expect(res).toEqual({ data: all, error: null })
  })

  it('returns the error and no partial rows', async () => {
    const res = await selectAll(async from => from === 0 ? { data: [1], error: null } : { data: null, error: { message: 'boom' } })
    expect(res).toEqual({ data: [], error: { message: 'boom' } })
  })
})
