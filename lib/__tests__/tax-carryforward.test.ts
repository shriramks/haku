import { describe, it, expect } from 'vitest'
import { computeCarryForward } from '../tax-carryforward'
import type { CarryForwardInputs } from '../tax-carryforward'
import type { FiscalYear, Transaction } from '../types'
import type { MFund, MFTransaction } from '../portfolio-types'

function fy(label: string, start: string, end: string): FiscalYear {
  return { id: `fy-${label}`, label, start_date: start, end_date: end, total_budget_inr: 0, carryover_inr: 0, deploy_capital_inr: null, equity_pct: 100, debt_pct: 0, gold_pct: 0 }
}

function stockTxn(tradeDate: string, tradeType: 'buy' | 'sell', qty: number, price: number): Transaction {
  return { id: `${tradeDate}-${tradeType}`, symbol: 'X', exchange: 'NSE', trade_date: tradeDate, trade_type: tradeType, quantity: qty, price, fx_rate: 1, amount: qty * price, notes: '' }
}

function mfTxn(id: string, tradeDate: string, tradeType: 'buy' | 'sell', units: number, nav: number): MFTransaction {
  return { id, fund_id: 'f1', trade_date: tradeDate, trade_type: tradeType, units, nav, amount: units * nav }
}

const FUND: MFund = { id: 'f1', scheme_code: 'F1', scheme_name: 'Debt Fund', scheme_type: 'Debt' }

// FY24: 2023-04-01..2024-03-31 — stock loss year (generates 5,000 LT carryforward)
// FY25: 2024-04-01..2025-03-31 — debt MF gain year (absorbs 2,400 of that carryforward)
// FY26: 2025-04-01..2026-03-31 — left open in most tests
const FY24 = fy('24', '2023-04-01', '2024-03-31')
const FY25 = fy('25', '2024-04-01', '2025-03-31')
const FY26 = fy('26', '2025-04-01', '2026-03-31')

function baseInputs(fiscalYears: FiscalYear[], asOfToday: string): CarryForwardInputs {
  const stockMap = new Map([['X', [
    stockTxn('2020-01-01', 'buy', 100, 200),
    stockTxn('2023-06-01', 'sell', 50, 100),   // FY24: 50 * (100-200) = -5,000 LTCG
  ]]])
  const mfMap = new Map([['f1', [
    mfTxn('buy1', '2020-01-01', 'buy', 1000, 10),
    mfTxn('sell1', '2024-06-01', 'sell', 400, 16),  // FY25: 400 * (16-10) = 2,400 LTCG (debt)
  ]]])
  return {
    fiscalYears,
    stockMap, mfMap, mfFunds: [FUND], goldMap: new Map(), foreignMap: new Map(), asOfToday,
  }
}

describe('computeCarryForward', () => {
  const left = (inputs: CarryForwardInputs) => computeCarryForward(inputs).map(r => [r.fyStartDate, r.lossType, r.remaining])

  it('no closed FYs → nothing carried', () => {
    expect(computeCarryForward(baseInputs([FY26], '2025-06-01'))).toEqual([])
  })

  it('FY24 loses, FY25 uses part of it, and the open FY26 is not counted', () => {
    expect(left(baseInputs([FY26, FY25, FY24], '2025-06-01'))).toEqual([
      ['2023-04-01', 'short', 0],
      ['2023-04-01', 'long', 2600],
      ['2024-04-01', 'short', 0],
      ['2024-04-01', 'long', 0],
    ])
  })

  it('follows a corrected trade', () => {
    const inputs = baseInputs([FY24, FY25], '2025-06-01')
    inputs.stockMap.set('X', [stockTxn('2020-01-01', 'buy', 100, 200), stockTxn('2023-06-01', 'sell', 50, 140)])   // FY24: -3,000
    expect(left(inputs)).toContainEqual(['2023-04-01', 'long', 600])
  })
})
