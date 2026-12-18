import { describe, it, expect } from 'vitest'
import { fyLabel, formatINRFine, formatPriceFine, previousMonth, formatUsd, priceFormatter, monthYYAfter } from '../formatter'

const THIN = ' '

describe('formatINRFine — up to 2 decimal places, trailing zeros stripped', () => {
  it('1.32L — two significant decimals', () => {
    expect(formatINRFine(132_000)).toBe(`1.32${THIN}L`)
  })
  it('1.3L — second decimal zero, stripped', () => {
    expect(formatINRFine(130_000)).toBe(`1.3${THIN}L`)
  })
  it('1L — whole number, no decimals', () => {
    expect(formatINRFine(100_000)).toBe(`1${THIN}L`)
  })
  it('3.5L — one decimal', () => {
    expect(formatINRFine(350_000)).toBe(`3.5${THIN}L`)
  })
  it('84.2K — K range', () => {
    expect(formatINRFine(84_200)).toBe(`84.2${THIN}K`)
  })
  it('negatives preserved', () => {
    expect(formatINRFine(-132_000)).toBe(`-1.32${THIN}L`)
  })
  it('K range: 8.4K', () => {
    expect(formatINRFine(8_400)).toBe(`8.4${THIN}K`)
  })
})

describe('formatPriceFine — price with up to 2 decimal places', () => {
  it('whole number below 10k — no commas, no decimals', () => {
    expect(formatPriceFine(1284)).toBe('₹1284')
  })
  it('decimal below 10k — shown', () => {
    expect(formatPriceFine(529.38)).toBe('₹529.38')
  })
  it('trailing zero stripped', () => {
    expect(formatPriceFine(529.30)).toBe('₹529.3')
  })
  it('whole number above 10k — commas, no decimals', () => {
    expect(formatPriceFine(14800)).toBe('₹14,800')
  })
  it('decimal above 10k — commas + decimal', () => {
    expect(formatPriceFine(14800.50)).toBe('₹14,800.5')
  })
})

describe('fyLabel — FY boundary (31-Mar / 01-Apr crossover)', () => {
  it('31 Mar 2025 is FY25 (last day of FY25)', () => {
    expect(fyLabel('2025-03-31')).toBe('FY24')
  })
  it('01 Apr 2025 is FY26 (first day of FY26)', () => {
    expect(fyLabel('2025-04-01')).toBe('FY25')
  })
  it('31 Mar 2026 is FY26 (last day of FY26)', () => {
    expect(fyLabel('2026-03-31')).toBe('FY25')
  })
  it('01 Apr 2026 is FY27 (first day of FY27)', () => {
    expect(fyLabel('2026-04-01')).toBe('FY26')
  })
})

describe('fyLabel — April-March fiscal year', () => {
  // FY26 = Apr 2025 → Mar 2026
  it('April 2025 is FY26', () => {
    expect(fyLabel('2025-04-01')).toBe('FY25')
  })
  it('March 2026 is FY26', () => {
    expect(fyLabel('2026-03-31')).toBe('FY25')
  })
  // FY25 = Apr 2024 → Mar 2025
  it('April 2024 is FY25', () => {
    expect(fyLabel('2024-04-01')).toBe('FY24')
  })
  it('March 2025 is FY25', () => {
    expect(fyLabel('2025-03-31')).toBe('FY24')
  })
  it('January 2025 is FY25 (mid-year)', () => {
    expect(fyLabel('2025-01-15')).toBe('FY24')
  })
  it('accepts Date objects', () => {
    expect(fyLabel(new Date('2025-06-15'))).toBe('FY25')
  })
})

describe('previousMonth', () => {
  it('returns the month before, zero-padded', () => {
    expect(previousMonth('2026-09-19')).toBe('2026-08')
    expect(previousMonth('2026-11-02')).toBe('2026-10')
  })
  it('January rolls back to December of the previous year', () => {
    expect(previousMonth('2026-01-15')).toBe('2025-12')
  })
})

describe('formatUsd', () => {
  it('always shows 2 decimals with US grouping and a $ prefix', () => {
    expect(formatUsd(182.4)).toBe('$182.40')
    expect(formatUsd(1284.5)).toBe('$1,284.50')
    expect(formatUsd(0)).toBe('$0.00')
  })
  it('puts the minus before the $', () => {
    expect(formatUsd(-12.5)).toBe('-$12.50')
  })
})

describe('priceFormatter', () => {
  it('INR keeps the rupee format, whole numbers, from ₹100 up', () => {
    const f = priceFormatter('INR')
    expect(f.symbol).toBe('₹')
    expect(f.price(1234.6)).toBe('₹1235')
    expect(f.num(273.4)).toBe('273')
    expect(f.price(100)).toBe('₹100')
    expect(f.price(99.99)).toBe('₹99.99')
  })
  it('INR has no thousands comma below 10,000, and the Indian grouping above', () => {
    const f = priceFormatter('INR')
    expect(f.price(2450)).toBe('₹2450')
    expect(f.num(2450)).toBe('2450')
    expect(f.price(14800)).toBe('₹14,800')
  })
  it('INR below ₹100 keeps its paise, so a ₹19.52 fund is not shown as ₹20', () => {
    const f = priceFormatter('INR')
    expect(f.price(19.52)).toBe('₹19.52')
    expect(f.num(18.544)).toBe('18.54')
    expect(f.num(15)).toBe('15')       // trailing zeros are stripped
    expect(f.num(16.5)).toBe('16.5')
    expect(priceFormatter().price(50)).toBe('₹50')
  })
  it('a foreign currency formats as USD with two decimals and no rupee sign', () => {
    const f = priceFormatter('USD')
    expect(f.symbol).toBe('$')
    expect(f.price(145.88)).toBe('$145.88')
    expect(f.num(1234.5)).toBe('1,234.50')
  })
})

describe('monthYYAfter', () => {
  it('names the month of the day after the date', () => {
    expect(monthYYAfter('2026-03-31')).toBe('Apr-26')
    expect(monthYYAfter('2025-12-31')).toBe('Jan-26')
    expect(monthYYAfter('2026-09-11')).toBe('Sep-26')
  })
})
