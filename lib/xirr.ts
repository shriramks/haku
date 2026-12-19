// XIRR: Extended IRR that accounts for irregular transaction timing.
// Uses Newton-Raphson iteration.

interface Cashflow {
  date: Date
  amount: number
}

const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000

export function xirr(cashflows: Cashflow[]): number | null {
  if (cashflows.length < 2) return null

  const sorted = [...cashflows].sort((a, b) => a.date.getTime() - b.date.getTime())
  const t0 = sorted[0].date.getTime()
  const times   = sorted.map(cf => (cf.date.getTime() - t0) / MS_PER_YEAR)
  const amounts = sorted.map(cf => cf.amount)

  const npv = (rate: number) => {
    let f = 0
    for (let i = 0; i < amounts.length; i++) f += amounts[i] / Math.pow(1 + rate, times[i])
    return f
  }

  // Newton-Raphson from 10%: fast, but a deep loss throws it below -100%, where the rate is undefined.
  let r = 0.1
  for (let iter = 0; iter < 200; iter++) {
    let f = 0, df = 0
    for (let i = 0; i < amounts.length; i++) {
      const t      = times[i]
      const factor = Math.pow(1 + r, t)
      f  += amounts[i] / factor
      df -= amounts[i] * t / (factor * (1 + r))
    }
    if (Math.abs(df) < 1e-12) break
    const delta = f / df
    r -= delta
    if (!Number.isFinite(r) || r <= -1) break
    if (Math.abs(delta) < 1e-7) return r
  }

  // Fallback: bisection on a bracket that changes sign. Slower but cannot leave the bracket.
  let lo = -0.999999, hi = 1000
  let fLo = npv(lo), fHi = npv(hi)
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || fLo * fHi > 0) return null
  for (let iter = 0; iter < 200; iter++) {
    const mid = (lo + hi) / 2
    const fMid = npv(mid)
    if (!Number.isFinite(fMid)) return null
    if (Math.abs(hi - lo) < 1e-9) return mid
    if (fLo * fMid <= 0) { hi = mid; fHi = fMid } else { lo = mid; fLo = fMid }
  }
  return null
}

// ── Cashflow builders ─────────────────────────────────────────────────────────
// All asset-class XIRRs reduce to the same shape: transactions become signed
// cashflows (outflow type negative), plus a notional terminal value on asOfDate.

type FlowTxn = { trade_date: string; trade_type: string; amount: number }

interface FlowRule {
  out: string        // trade_type that is a cash outflow (negative)
  skip?: string[]    // trade_types that are not cash flows at all
  onlyOut?: boolean  // keep only outflow rows (EPF: deposits only, interest is in the balance)
}

const TRADE_RULE: FlowRule = { out: 'buy' }
// Interest rows are not cash flows — they're already reflected in the balance
const PPF_RULE: FlowRule = { out: 'deposit', skip: ['interest'] }
const EPF_RULE: FlowRule = { out: 'deposit', onlyOut: true }

function buildCashflows(txns: FlowTxn[], rule: FlowRule): Cashflow[] {
  return txns
    .filter(t => rule.onlyOut ? t.trade_type === rule.out : !rule.skip?.includes(t.trade_type))
    .map(t => ({ date: new Date(t.trade_date), amount: t.trade_type === rule.out ? -t.amount : t.amount }))
}

// Append the terminal value and run XIRR; needs at least one flow of each sign.
function flowsXirr(flows: Cashflow[], terminalValue: number, asOfDate = new Date()): number | null {
  const all = [...flows, { date: asOfDate, amount: terminalValue }]
  if (!all.some(f => f.amount > 0) || !all.some(f => f.amount < 0)) return null
  return xirr(all)
}

export function mfXirr(
  transactions: Pick<import('./portfolio-types').MFTransaction, 'trade_date' | 'trade_type' | 'amount'>[],
  currentValue: number
): number | null {
  return flowsXirr(buildCashflows(transactions, TRADE_RULE), currentValue)
}

export function sgbXirr(
  transactions: Pick<import('./portfolio-types').SGBTransaction, 'trade_date' | 'trade_type' | 'amount'>[],
  currentValue: number
): number | null {
  return flowsXirr(buildCashflows(transactions, TRADE_RULE), currentValue)
}

export function ppfXirr(
  transactions: Pick<import('./portfolio-types').PPFTransaction, 'trade_date' | 'trade_type' | 'amount'>[],
  currentBalance: number
): number | null {
  return flowsXirr(buildCashflows(transactions, PPF_RULE), currentBalance)
}

export function epfXirr(
  transactions: Pick<import('./portfolio-types').EPFTransaction, 'trade_date' | 'trade_type' | 'amount'>[],
  currentBalance: number,
  asOfDate: Date = new Date()
): number | null {
  return flowsXirr(buildCashflows(transactions, EPF_RULE), currentBalance, asOfDate)
}

export function computeEPFBalance(
  transactions: Pick<import('./portfolio-types').EPFTransaction, 'trade_type' | 'amount'>[]
): number {
  return transactions.reduce((sum, t) => sum + t.amount, 0)
}

// PPF balance is the sum of stored rows: deposits and interest add, withdrawals subtract.
// The balance is the stored rows only: interest is whatever the passbook credited, entered as 'interest' rows.
// The interest earned since the latest row is estimated apart, in lib/interest-estimate.ts, and closes the XIRR only (#253).
export function computePPFBalance(
  transactions: Pick<import('./portfolio-types').PPFTransaction, 'trade_type' | 'amount'>[]
): number {
  return transactions.reduce((sum, t) => sum + (t.trade_type === 'withdrawal' ? -t.amount : t.amount), 0)
}

// Stock XIRR: buys are negative (cash out), sells positive (cash in),
// remaining position valued at currentValue on asOfDate.
export function stockXirr(
  transactions: Pick<import('./types').Transaction, 'trade_date' | 'trade_type' | 'amount'>[],
  currentValue: number,
  asOfDate: Date = new Date()
): number | null {
  return flowsXirr(buildCashflows(transactions, TRADE_RULE), currentValue, asOfDate)
}

// Portfolio-level XIRR across all asset classes.
// totalCurrentValue must equal the sum of equity + MF + gold + PPF current values
// used in the portfolio summary — consistency between cashflows and terminal value matters.
export function portfolioXirr(
  stockTxns: Pick<import('./types').Transaction, 'trade_date' | 'trade_type' | 'amount'>[],
  mfTxns:    Pick<import('./portfolio-types').MFTransaction,  'trade_date' | 'trade_type' | 'amount'>[],
  sgbTxns:   Pick<import('./portfolio-types').SGBTransaction, 'trade_date' | 'trade_type' | 'amount'>[],
  ppfTxns:   Pick<import('./portfolio-types').PPFTransaction, 'trade_date' | 'trade_type' | 'amount'>[],
  epfTxns:   Pick<import('./portfolio-types').EPFTransaction, 'trade_date' | 'trade_type' | 'amount'>[],
  totalCurrentValue: number,
  asOfDate: Date = new Date()
): number | null {
  return flowsXirr([
    ...buildCashflows(stockTxns, TRADE_RULE),
    ...buildCashflows(mfTxns,    TRADE_RULE),
    ...buildCashflows(sgbTxns,   TRADE_RULE),
    ...buildCashflows(ppfTxns,   PPF_RULE),
    ...buildCashflows(epfTxns,   EPF_RULE),
  ], totalCurrentValue, asOfDate)
}
