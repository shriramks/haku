import { describe, it, expect } from 'vitest'
import { computeCarryForward } from '../tax-carryforward'
import type { CarryForwardInputs } from '../tax-carryforward'
import type { Transaction } from '../types'
import type { MFund, MFTransaction } from '../portfolio-types'

function stockTxn(tradeDate: string, tradeType: 'buy' | 'sell', qty: number, price: number): Transaction {
  return { id: `${tradeDate}-${tradeType}`, symbol: 'X', exchange: 'NSE', trade_date: tradeDate, trade_type: tradeType, quantity: qty, price, fx_rate: 1, amount: qty * price, notes: '' }
}

function mfTxn(id: string, tradeDate: string, tradeType: 'buy' | 'sell', units: number, nav: number): MFTransaction {
  return { id, fund_id: 'f1', trade_date: tradeDate, trade_type: tradeType, units, nav, amount: units * nav }
}

const FUND: MFund = { id: 'f1', scheme_code: 'F1', scheme_name: 'Debt Fund', scheme_type: 'Debt' }

// FY24: 2023-04-01..2024-03-31 — stock loss year (generates 5,000 LT carryforward)
// FY25: 2024-04-01..2025-03-31 — debt MF gain year (absorbs 2,400 of that carryforward)
// FY26: 2025-04-01..2026-03-31

function baseInputs(intoFYStart: string, asOfToday = '2025-06-01'): CarryForwardInputs {
  const stockMap = new Map([['X', [
    stockTxn('2020-01-01', 'buy', 100, 200),
    stockTxn('2023-06-01', 'sell', 50, 100),   // FY24: 50 * (100-200) = -5,000 LTCG
  ]]])
  const mfMap = new Map([['f1', [
    mfTxn('buy1', '2020-01-01', 'buy', 1000, 10),
    mfTxn('sell1', '2024-06-01', 'sell', 400, 16),  // FY25: 400 * (16-10) = 2,400 LTCG (debt)
  ]]])
  return { stockMap, mfMap, mfFunds: [FUND], goldMap: new Map(), foreignMap: new Map(), intoFYStart, asOfToday }
}

describe('computeCarryForward', () => {
  const left = (inputs: CarryForwardInputs) => computeCarryForward(inputs)
    .filter(r => r.remaining > 0)
    .map(r => [r.fyStartDate, r.lossType, r.remaining])

  it('no trades → nothing carried', () => {
    expect(computeCarryForward({ ...baseInputs('2025-04-01'), stockMap: new Map(), mfMap: new Map() })).toEqual([])
  })

  it('what comes into a year is not reduced by what that year uses', () => {
    expect(left(baseInputs('2024-04-01'))).toEqual([['2023-04-01', 'long', 5000]])
    expect(left(baseInputs('2025-04-01'))).toEqual([['2023-04-01', 'long', 2600]])
  })

  it('does not count a year that has not ended', () => {
    expect(left(baseInputs('2025-04-01', '2024-12-01'))).toEqual([['2023-04-01', 'long', 5000]])
  })

  it('follows a corrected trade', () => {
    const inputs = baseInputs('2025-04-01')
    inputs.stockMap.set('X', [stockTxn('2020-01-01', 'buy', 100, 200), stockTxn('2023-06-01', 'sell', 50, 140)])   // FY24: -3,000
    expect(left(inputs)).toEqual([['2023-04-01', 'long', 600]])
  })

  it('a loss is usable in the 8th year after its own and gone in the 9th', () => {
    expect(left(baseInputs('2031-04-01', '2040-01-01'))).toEqual([['2023-04-01', 'long', 2600]])
    expect(left(baseInputs('2032-04-01', '2040-01-01'))).toEqual([])
  })

  it('a lapsed loss does not absorb a later gain', () => {
    const inputs = baseInputs('2033-04-01', '2040-01-01')
    inputs.stockMap.get('X')!.push(stockTxn('2031-06-01', 'sell', 10, 100))          // FY32: -1,000
    inputs.mfMap.set('f1', [
      mfTxn('buy1', '2020-01-01', 'buy', 1000, 10),
      mfTxn('sell1', '2032-06-01', 'sell', 100, 16),                                 // FY33: +600, 9th year after FY24
    ])
    expect(left(inputs)).toEqual([['2031-04-01', 'long', 400]])
  })
})
