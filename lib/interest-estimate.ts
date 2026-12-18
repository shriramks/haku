// Interest a PPF or EPF ledger has earned since its latest `interest` row, which the passbook has not credited
// yet (#253). The ledger is never written: the estimate is a figure added to the balance, and the next real
// interest row replaces it (the estimate restarts from that row's date).
//
// Invariant: estimate = (balance if every FY's interest were credited at the declared rate) - (ledger balance).
// Interest accrues daily at the rate in force that day on the running balance, a deposit earning from its own
// date, and compounds on 31 March. The estimate starts from the latest year-end credit: an `interest` row dated
// 31 March (the app's convention for the annual credit) on or before today. Any other interest row (a transfer
// claim's interest, say) is a mid-year addition: it joins the balance from its own date and does not restart
// anything. A ledger with no year-end credit has nothing to anchor on, so it has no estimate.

/** An interest rate (% p.a.) in force from `from` (YYYY-MM-DD) until the next step. */
export interface RateStep { from: string; rate: number }

// Rates are declared by the government (PPF, reviewed quarterly) and EPFO (EPF, once a year, ratified after the
// year ends). Add a dated step when one changes; a date before the first step uses the first step's rate.
// PPF: 7.1% since Q1 FY21, unchanged through FY27 Q3. EPF: 8.25% for 2023-24, 2024-25 and 2025-26 (PIB, Mar 2026),
// carried forward until a new rate is declared.
export const PPF_RATES: RateStep[] = [{ from: '2020-04-01', rate: 7.1 }]
export const EPF_RATES: RateStep[] = [{ from: '2023-04-01', rate: 8.25 }]

/** One ledger row as the estimate reads it: `delta` is its effect on the balance. */
export interface InterestFlow { trade_date: string; delta: number; interest: boolean }

export interface InterestEstimate {
  /** Interest earned since `since` and not yet in the ledger; always above 0. */
  amount: number
  /** Date of the latest year-end interest row the estimate starts from (YYYY-MM-DD). */
  since: string
}

function rateOn(steps: RateStep[], day: string): number {
  let rate = steps[0].rate
  for (const s of steps) if (s.from <= day) rate = s.rate
  return rate
}

const dayMs = (iso: string) => Date.parse(iso + 'T00:00:00Z')
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** `asOf` is today as YYYY-MM-DD. */
export function estimateInterest(flows: InterestFlow[], steps: RateStep[], asOf: string): InterestEstimate | null {
  const since = flows
    .filter(f => f.interest && f.trade_date <= asOf && f.trade_date.slice(5) === '03-31')
    .reduce<string | null>((a, f) => (a === null || f.trade_date > a ? f.trade_date : a), null)
  if (since === null || since >= asOf) return null

  let balance = flows.filter(f => f.trade_date <= since).reduce((s, f) => s + f.delta, 0)
  const after = flows.filter(f => f.trade_date > since && f.trade_date <= asOf)
  let pending = 0
  let credited = 0
  for (let ms = dayMs(since) + 86_400_000, end = dayMs(asOf); ms <= end; ms += 86_400_000) {
    const day = isoOf(ms)
    for (const f of after) if (f.trade_date === day) balance += f.delta
    pending += balance * rateOn(steps, day) / 36_500
    if (day.slice(5) === '03-31') { balance += pending; credited += pending; pending = 0 }
  }
  const amount = credited + pending
  return amount > 0 ? { amount, since } : null
}
