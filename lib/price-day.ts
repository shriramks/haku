// Which trading day the Portfolio shows (progress log #260). Pure: no React, no server imports.
// One rule: the latest session before today that every holding has a price for. Figures for that day
// read "1D" when it is the previous session, else they carry its date. See docs/app-spec.md.

/** One daily close or NAV: [YYYY-MM-DD, price]. Series are ascending by date. */
export type Bar = [date: string, price: number]

/** What `stock_prices.closes` holds: the recent completed closes, and the IST day they were fetched. */
export interface DayCloses {
  on: string
  bars: Bar[]
}

/** Trading days a holding may trail the market before it stops holding the screen back. */
export const STUCK_AFTER_SESSIONS = 3

const DAY_MS = 86_400_000

export function dayBefore(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10)
}

function lastWeekdayBefore(date: string): string {
  let d = dayBefore(date)
  while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = dayBefore(d)
  return d
}

/** The latest price dated on or before `date`, or null. */
export function priceOn(bars: Bar[] | null | undefined, date: string): number | null {
  if (!bars) return null
  for (let i = bars.length - 1; i >= 0; i--) if (bars[i][0] <= date) return bars[i][1]
  return null
}

/**
 * The last day an exchange-traded series is known up to. An NSE holding is known up to its last bar.
 * An overseas market (US stocks, COMEX gold) can be shut while India trades, so a fetch covers
 * everything before the day it was made.
 */
export function closesThrough(closes: DayCloses, overseas: boolean): string | null {
  const last = closes.bars.at(-1)?.[0] ?? null
  if (!overseas) return last
  const before = dayBefore(closes.on)
  return last !== null && last > before ? last : before
}

export interface PriceDay {
  /** The day every figure is as of. */
  date: string
  /** The session before it, what 1D is measured from. */
  prev: string
  /** The date to print instead of "1D"; null when `date` is the previous session. */
  behind: string | null
  /** Holdings too far behind to wait for: their key → the last day they have. They add no 1D. */
  stuck: Record<string, string>
}

/**
 * `market` is the Nifty's closes (the list of trading days); `through` is each priced holding's last known
 * day. A holding with no price at all is left out by the caller. Null until the market closes are saved.
 */
export function resolvePriceDay(
  today: string,
  market: DayCloses | null | undefined,
  through: Record<string, string>,
): PriceDay | null {
  const sessions = (market?.bars ?? []).map(b => b[0]).filter(d => d < today)
  if (!market || sessions.length < 2) return null

  const stuck: Record<string, string> = {}
  let limit = sessions.at(-1)!
  for (const [key, day] of Object.entries(through)) {
    if (sessions.filter(s => s > day).length > STUCK_AFTER_SESSIONS) stuck[key] = day
    else if (day < limit) limit = day
  }

  const i = sessions.findLastIndex(s => s <= limit)
  if (i < 1) return null
  // A fetch made today knows about today's holidays; an older one does not, so assume weekdays trade.
  const expected = market.on === today ? sessions.at(-1)! : lastWeekdayBefore(today)
  return { date: sessions[i], prev: sessions[i - 1], behind: sessions[i] < expected ? sessions[i] : null, stuck }
}

export interface DayTrade {
  trade_date: string
  trade_type: string
  units: number
  /** INR. */
  amount: number
}

export interface DayMove {
  gain: number
  /** What the gain is measured against: the value at the previous close plus money put in since. */
  base: number
}

/**
 * The change over one day for one holding:
 * value at the end of D − value at the previous close − money put in + money taken out.
 * `valueAt` / `valueBefore` are INR per unit; either may be null, which matters only if units are held then.
 * Without a `day` the units held now are taken as held throughout.
 */
export function dayMove(
  trades: DayTrade[],
  day: Pick<PriceDay, 'date' | 'prev'> | null,
  valueAt: number | null,
  valueBefore: number | null,
): DayMove | null {
  let held = 0, heldBefore = 0, bought = 0, sold = 0
  for (const t of trades) {
    const sign = t.trade_type === 'sell' ? -1 : 1
    if (day && t.trade_date > day.date) continue
    held += sign * t.units
    if (!day || t.trade_date <= day.prev) heldBefore += sign * t.units
    else if (sign > 0) bought += t.amount
    else sold += t.amount
  }
  held = Math.max(0, held)
  heldBefore = Math.max(0, heldBefore)
  const flat = (n: number) => n < 1e-4
  if (flat(held) && flat(heldBefore) && bought === 0) return null
  if ((!flat(held) && valueAt === null) || (!flat(heldBefore) && valueBefore === null)) return null
  const before = flat(heldBefore) ? 0 : heldBefore * valueBefore!
  const now = flat(held) ? 0 : held * valueAt!
  return { gain: now - before - bought + sold, base: before + bought }
}
