// Indian currency compact formatting: "1.32 L", "2.4 cr", "8.4 K" (thin space before unit)

import { fyEndYear, fyName } from './fy-utils'

const CR  = 1_00_00_000
const LAC = 1_00_000
const K   = 1_000

const THIN = ' '

/** Compact Indian amount with up to 2 decimal places; trailing zeros stripped.
 * 132_000 → "1.32 L", 130_000 → "1.3 L", 100_000 → "1 L", 8_400 → "8.4 K" */
export function formatINRFine(amount: number): string {
  const abs  = Math.abs(amount)
  const sign = amount < 0 ? '-' : ''
  if (abs >= CR)  return `${sign}${parseFloat((abs / CR).toFixed(2))}${THIN}cr`
  if (abs >= LAC) return `${sign}${parseFloat((abs / LAC).toFixed(2))}${THIN}L`
  if (abs >= K)   return `${sign}${parseFloat((abs / K).toFixed(2))}${THIN}K`
  return `${sign}${Math.round(abs)}`
}

/** Splits a compact INR amount into digits + unit for the Num component.
 * Always uses absolute value — sign handling is the caller's responsibility. */
export function splitINR(amount: number): { digits: string; unit: string } {
  const abs = Math.abs(amount)
  if (abs >= CR)  return { digits: String(parseFloat((abs / CR).toFixed(2))),  unit: 'cr' }
  if (abs >= LAC) return { digits: String(parseFloat((abs / LAC).toFixed(2))), unit: 'L'  }
  if (abs >= K)   return { digits: String(parseFloat((abs / K).toFixed(2))),   unit: 'K'  }
  return { digits: String(Math.round(abs)), unit: '' }
}

/** Splits a percentage into digits + "%" unit for the Num component.
 * Always uses absolute value — sign handling is the caller's responsibility. */
export function splitPct(v: number): { digits: string; unit: string } {
  return { digits: trimPct(Math.abs(v)), unit: '%' }
}

/** Price with up to 2 decimal places — for avg cost display.
 * Comma rules match formatPrice: no commas below ₹10,000. */
export function formatPriceFine(price: number): string {
  const v = parseFloat(price.toFixed(2))
  if (v < 10000) return `₹${v}`
  return `₹${v.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
}

/** Price display: no commas below ₹10,000; Indian locale (en-IN) above — e.g. ₹1284, ₹14,800, ₹1,48,000 */
export function formatPrice(price: number): string {
  const n = Math.round(price)
  return n < 10000 ? `₹${n}` : `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
}

/** Same as formatPrice but without the ₹ — for use inside range strings like ₹1100–1220 */
export function formatPriceNum(price: number): string {
  const n = Math.round(price)
  return n < 10000 ? `${n}` : `${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
}

/** Exact price without ₹: up to 2 decimals, trailing zeros stripped; no commas below 10,000 — e.g. 1250.5, 1250, 1,48,000.25 */
export function formatPriceFineNum(price: number): string {
  const v = parseFloat(price.toFixed(2))
  return v < 10000 ? `${v}` : v.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

/** USD price for secondary text: $182.40, $1,284.50 — always 2 decimals, US grouping. No ₹ anywhere (progress log #131.b). */
export function formatUsd(amount: number): string {
  const sign = amount < 0 ? '-' : ''
  return `${sign}$${Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Below ₹100 a whole rupee is too coarse (a ₹19.52 fund shows as ₹20): such prices keep their paise, up to 2 decimals, trailing zeros stripped. */
const LOW_PRICE = 100

/**
 * Price formatters for an instrument's quote currency: ₹ for INR, otherwise USD (the only foreign
 * currency in the app). `price` carries the symbol; `num` is the bare number for ranges. INR prices are whole
 * rupees (no commas below 10,000) from ₹100 up, and keep up to 2 decimals below it (₹19.52, ₹15–16).
 */
export function priceFormatter(currency = 'INR'): { price: (n: number) => string; num: (n: number) => string; symbol: string } {
  if (currency === 'INR') {
    return {
      price: n => Math.abs(n) < LOW_PRICE ? formatPriceFine(n) : formatPrice(n),
      num: n => Math.abs(n) < LOW_PRICE ? formatPriceFineNum(n) : formatPriceNum(n),
      symbol: '₹',
    }
  }
  return {
    price: formatUsd,
    num: n => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    symbol: '$',
  }
}

/** Full Indian-locale number without ₹ — e.g. 33,40,000 */
export function formatINRFull(amount: number): string {
  const abs  = Math.abs(amount)
  const sign = amount < 0 ? '-' : ''
  return `${sign}${abs.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
}

/** Same as formatINRFull but uses proper minus sign */
export function formatINRFullNum(amount: number): string {
  const abs  = Math.abs(amount)
  const sign = amount < 0 ? '−' : ''
  return `${sign}${abs.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
}

/** Parse "YYYY-MM-DD" → "12 Mar" (current year) or "12 Mar '25" (other year) */
export function formatDate(isoDate: string): string {
  const d = new Date(isoDate + 'T00:00:00')
  const base = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
  return d.getFullYear() === new Date().getFullYear()
    ? base
    : base + " '" + String(d.getFullYear()).slice(2)
}

/** The month of the day after `isoDate`, as "Apr-26": "2026-03-31" → "Apr-26". */
export function monthYYAfter(isoDate: string): string {
  const next = new Date(Date.parse(isoDate + 'T00:00:00Z') + 86_400_000).toISOString()
  return `${MONTH_ABBR[parseInt(next.slice(5, 7), 10) - 1]}-${next.slice(2, 4)}`
}

/** Strip trailing zeros after a fixed-precision format: 1.50 → "1.5", 1.00 → "1" */
export function trimZero(n: number, dp = 1): string {
  const s = n.toFixed(dp)
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s
}

/** XIRR as a compact percentage string, or "—" for null */
export function formatXirr(v: number | null): string {
  if (v === null) return '—'
  return `${trimZero(v * 100)}%`
}

/** Absolute gain as full Indian-locale amount, or "—" for null */
export function formatPnLFull(gain: number | null): string {
  if (gain === null) return '—'
  return formatINRFull(Math.abs(gain))
}

/** Percentage with trailing ".0" stripped: 12.0 → "12", 12.5 → "12.5" */
export function trimPct(v: number): string {
  const s = v.toFixed(1)
  return s.endsWith('.0') ? String(Math.round(v)) : s
}

/** A plan row's share: up to 2 decimals, so only a matched row (#215) shows more than the usual one. */
export function formatShare(v: number): string {
  return String(parseFloat(v.toFixed(2)))
}

/** Gain color token: positive → --c-positive, negative → --c-negative, null → fallback */
export function getGainColor(value: number | null, fallback = 'var(--text-primary)'): string {
  if (value === null) return fallback
  return value >= 0 ? 'var(--c-positive)' : 'var(--c-negative)'
}

/** Today as YYYY-MM-DD */
export function todayISO(): string {
  return new Date().toISOString().split('T')[0]
}

/** The month before a "YYYY-MM-DD" date, as "YYYY-MM" (Jan → previous Dec). Parsed from the string, never a Date.
 * EPF contributions are credited the month after the wage month they belong to. */
export function previousMonth(dateStr: string): string {
  const year = parseInt(dateStr.slice(0, 4), 10)
  const month = parseInt(dateStr.slice(5, 7), 10)
  return month === 1
    ? `${year - 1}-12`
    : `${year}-${String(month - 1).padStart(2, '0')}`
}

/** The short name of the FY containing `date` (see `fyName`). */
export function fyLabel(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date
  return fyName(fyEndYear(d) - 1)
}

export const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * "YYYY-MM-DD" → "Mon YYYY", parsed straight from the string — never through a
 * Date object. `new Date(dateStr).toLocaleDateString(...)` renders in the
 * runtime's local timezone, so the same date string can format to a different
 * month depending on where it runs (this bit a batch-grouping key derived the
 * same way — see lib/sgb-compute.ts). Use this wherever the label must be
 * identical regardless of server vs. browser timezone.
 */
export function monthYear(dateStr: string): string {
  const month = parseInt(dateStr.slice(5, 7), 10)
  return `${MONTH_ABBR[month - 1]} ${dateStr.slice(0, 4)}`
}

/** "30-Jan-2026" → "2026-01-30". Shared by NSE and AMFI feeds, which both use this format. */
export function parseDDMonYYYY(raw: string): string | null {
  const m = raw.match(/(\d{1,2})-([A-Za-z]{3})-(\d{4})/)
  if (!m) return null
  const month = MONTH_ABBR.indexOf(m[2])
  if (month === -1) return null
  return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`
}
