import type { FiscalYear } from './types'

/** Selects the active FY from a list. If fyParam is given, finds by label; otherwise picks the FY whose date range contains today, falling back to the most recent. */
export function getCurrentFY(fiscalYears: FiscalYear[], fyParam?: string): FiscalYear | null {
  if (!fiscalYears.length) return null
  if (fyParam) return fiscalYears.find(f => f.label === fyParam) ?? fiscalYears[fiscalYears.length - 1]
  const today = new Date()
  return fiscalYears.find(fy =>
    new Date(fy.start_date) <= today && today <= new Date(fy.end_date)
  ) ?? fiscalYears[fiscalYears.length - 1]
}

/** Indian FY runs Apr–Mar. Returns the calendar year the FY containing `d` ends in (e.g. 2026 for Apr 2025 – Mar 2026). */
export function fyEndYear(d: Date): number {
  return (d.getMonth() + 1) >= 4 ? d.getFullYear() + 1 : d.getFullYear()
}

/** A FY's short name, from the calendar year it starts in: Apr 2026 – Mar 2027 is "FY26". */
export function fyName(startYear: number): string {
  return `FY${String(startYear % 100).padStart(2, '0')}`
}

/** Start/end ISO dates of the FY containing the given date. */
export function fyDateRange(date: Date | string): { start: string; end: string } {
  const d = typeof date === 'string' ? new Date(date) : date
  const end = fyEndYear(d)
  return { start: `${end - 1}-04-01`, end: `${end}-03-31` }
}

/** Most recent Mar 31 on or before `asOf` (ISO date). Yearly PPF/EPF interest is booked against this date so the row lands in the FY it belongs to. */
export function lastFYEnd(asOf: string): string {
  const year = parseInt(asOf.slice(0, 4), 10)
  const thisMarch = `${year}-03-31`
  return asOf >= thisMarch ? thisMarch : `${year - 1}-03-31`
}

/** A FY's carryforward/closing figures are only final once it has ended —
 * writing them mid-year would lock in numbers before the year's gains are
 * complete, so the carryforward ledger only gets written for closed FYs. */
export function isFYClosed(fy: FiscalYear, asOfDate: string): boolean {
  return fy.end_date < asOfDate
}

/** Fiscal quarter label, e.g. "FY26 Q1" for a date in Apr–Jun 2025. */
export function fiscalQuarterLabel(d: Date): string {
  const month = d.getMonth() + 1 // 1-based
  const quarter = month >= 4 && month <= 6 ? 'Q1'
    : month >= 7 && month <= 9 ? 'Q2'
    : month >= 10 && month <= 12 ? 'Q3'
    : 'Q4'
  return `FY${String(fyEndYear(d)).slice(-2)} ${quarter}`
}
