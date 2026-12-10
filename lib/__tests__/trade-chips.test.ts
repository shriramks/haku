import { describe, it, expect } from 'vitest'
import { tradeChips, type TradeSymbols } from '../trade-chips'

const ALL: TradeSymbols = {
  symbols: ['INFY', 'ITC', 'TCS', 'WIPRO'],
  held: ['ITC', 'TCS'],
  plans: [
    { start: '2025-04-01', end: '2026-03-31', symbols: ['WIPRO'] },
    { start: '2026-04-01', end: '2027-03-31', symbols: ['TCS', 'INFY'] },
  ],
}

describe('tradeChips', () => {
  it('a buy shows the plan of the year the trade is dated in', () => {
    expect(tradeChips(ALL, 'buy', '2026-12-10', '')).toEqual(['INFY', 'TCS'])
    expect(tradeChips(ALL, 'buy', '2026-03-31', '')).toEqual(['WIPRO'])
  })

  it('a sell shows what is held', () => {
    expect(tradeChips(ALL, 'sell', '2026-12-10', '')).toEqual(['ITC', 'TCS'])
  })

  it('keeps the picked stock in view', () => {
    expect(tradeChips(ALL, 'buy', '2026-12-10', 'ITC')).toEqual(['INFY', 'ITC', 'TCS'])
  })

  it('shows everything when the year has no plan', () => {
    expect(tradeChips(ALL, 'buy', '2020-01-01', '')).toEqual(ALL.symbols)
  })
})
