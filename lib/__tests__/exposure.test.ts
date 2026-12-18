import { describe, it, expect } from 'vitest'
import { mfRegion } from '../exposure'

const named = (scheme_name: string, scheme_type = 'Equity Scheme') => ({ id: scheme_name, scheme_name, scheme_type })

describe('mfRegion', () => {
  it.each([
    'Motilal Oswal Nasdaq 100 FoF - Direct Plan',
    'Motilal Oswal Nasdaq-100 FoF',
    'Mirae Asset S&P 500 Top 50 ETF Fund of Fund',
    'Mirae Asset S & P 500 Top 50 FoF',
    'Some Fund S&amp;P 500 Index',
    'Some Fund S and P 500 Index',
    'Some Fund SnP 500 Index',
    'Some Fund S&P500 Index',
    'Edelweiss US Technology Equity FoF',
    'ICICI Prudential US Bluechip Equity Fund',
    'Franklin U.S. Opportunities Fund of Fund',
    'PGIM India Global us equity',
  ])('%s is US', name => {
    expect(mfRegion(named(name))).toBe('us')
  })

  it.each([
    'Parag Parikh Flexi Cap Fund',
    'HDFC Focus 30 Fund',
    'Axis Bluechip Fund',
    'Nippon India Nifty 50 Index Fund',
    'Quant Business Cycles Fund',
    'ICICI Prudential Equity & Debt Fund',
    'SBI Magnum Midcap Fund',
    'Kotak Funds and Plus Fund',
    'Bandhan Business Fund',
    'HDFC Liquid Fund',
  ])('%s is India', name => {
    expect(mfRegion(named(name))).toBe('india')
  })
})
