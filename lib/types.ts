// ── Database row types (mirror of supabase-schema.sql) ──────────────────────

export interface FiscalYear {
  id: string
  user_id?: string
  label: string
  start_date: string   // "YYYY-MM-DD"
  end_date: string
  total_budget_inr: number
  /** What the previous FY left unspent (negative if over-invested). Computed from transactions, never stored (`withCarryover`). */
  carryover_inr: number
  deploy_capital_inr: number | null
  /** Sleeve split of the pool, in % (#180). An FY with no split set is all Equity (100 / 0 / 0). */
  equity_pct: number
  debt_pct: number
  gold_pct: number
  created_at?: string
}

/** What a plan row is: `stock` is every Equity row, `ppf` the single PPF row (Debt), `mf` a fund row (#181). */
export type AllocationKind = 'stock' | 'ppf' | 'mf' | 'gold'

export interface StockAllocation {
  id: string
  fy_id: string
  user_id?: string
  /** The instrument key: a stock symbol, or `PPF` for the PPF row. */
  symbol: string
  exchange: string
  /** `stock` for every row until #180 adds the others; readers that need stocks filter on it. */
  kind: AllocationKind
  /** % of the row's sleeve (not of the whole pool) — see lib/sleeves.ts `rowBudget`. */
  allocation_pct: number
  /** Empty for an overseas instrument until it has a category (#160). */
  category: string
  /** Display name from the `stocks` master; absent when the master has none. Not a column. */
  name?: string
}

/** The transaction fields allocation math reads. US trades are mapped to this shape with `amount` in INR. */
export type FYTxn = Pick<Transaction, 'symbol' | 'trade_date' | 'trade_type' | 'quantity' | 'amount'>

export interface Transaction {
  id: string
  user_id?: string
  symbol: string
  exchange: string
  trade_date: string   // "YYYY-MM-DD"
  trade_type: 'buy' | 'sell'
  quantity: number
  price: number        // in the instrument's own currency
  fx_rate: number      // INR per unit of that currency on trade_date (1 for INR)
  amount: number       // generated: quantity * price * fx_rate, always INR
  fy_id: string | null
  notes: string
  created_at?: string
}

export interface BuyBand {
  id: string
  user_id?: string
  symbol: string
  anchor_type: 'PE'
  eps: number | null
  pat_now: number | null
  pat_3yr_ago: number | null
  roce_3yr_avg: number | null
  mcap: number | null
  index_level: number | null
  index_pe: number | null
  buy_low: number | null
  buy_high: number | null
  mid_low: number | null
  mid_high: number | null
  trim_price: number | null
  cmp: number | null
  week_52_low: number | null
  week_52_high: number | null
  last_updated_at: string
  generated_at: string
  is_current: boolean
  notes: string
  risk_multiplier?: number | null
  op_profit_cr?: number | null
  revenue_cr?: number | null
  /** Gold ETF rows only (playbook Part E): the trend fund's CMP, 200-week average and 52-week high weekly close, and INR per gram. Nifty sits in `index_level`. */
  trend_cmp?: number | null
  trend_ma200w?: number | null
  trend_high_52w?: number | null
  gold_per_gram?: number | null
}

export interface BuyBandSnapshot {
  id: string
  user_id?: string
  symbol: string
  pat_now: number | null
  pat_3yr_ago: number | null
  op_profit_cr: number | null
  revenue_cr: number | null
  g_computed: number | null
  op_margin: number | null
  label: string | null
  snapshotted_at: string
}

export interface Investability {
  id: string
  user_id?: string
  symbol: string
  assessed_at: string
  g1_moat: number
  g2_owner_earnings: number
  g3_capital_efficiency: number
  g4_innovation: number
  g5_execution_track: number
  g6_sector_winds: number
  g7_governance: number
  g8_supply_regulatory: number
  g9_market_cap: number
  g10_capital_discipline: number
  total_score: number
  investable: boolean
  notes: string
  rationale: Record<string, string>
}

export interface BuyTranche {
  id: string
  user_id?: string
  symbol: string
  qty: number
  price: number
  sort_order: number
  fy_id?: string | null
  created_at?: string
}

export interface DividendTransaction {
  id: string
  user_id?: string
  symbol: string
  exchange: string
  ex_date: string    // "YYYY-MM-DD"
  per_share: number
  shares: number
  amount: number     // generated: per_share * shares
  created_at?: string
}

export interface AdvanceTaxPaidRow {
  id: string
  fy_id: string
  jun: number
  sep: number
  dec: number
  mar: number
}

export interface CarryForwardDbRow {
  id: string
  fy_id: string
  loss_type: 'short' | 'long'
  remaining: number
}

// ── Derived / UI types ───────────────────────────────────────────────────────


export const ALL_CATEGORIES = [
  'Nifty 50 Index',
  'Nifty Next 50 Index',
  'S&P 500 Index',
  'Cap-Light Infra',
  'Hospitals',
  'Branded Pharma',
  'Tobacco Corp',
  'Niche Cap Goods',
  'Jewellery',
] as const

export type StockCategory = typeof ALL_CATEGORIES[number]

/** Suggested category for well-known symbols — used as autocomplete hint only */
export const DEFAULT_CATEGORY: Record<string, StockCategory> = {
  CAMS:        'Cap-Light Infra',
  IEX:         'Cap-Light Infra',
  NARAYANAHRU: 'Hospitals',
  NIFTYBEES:   'Nifty 50 Index',
  JUNIORBEES:  'Nifty Next 50 Index',
  VUAA:        'S&P 500 Index',
  ITC:         'Tobacco Corp',
}

// ── Computed row (dashboard) ─────────────────────────────────────────────────

export interface StockRow {
  symbol: string
  allocationPct: number
  budget: number
  /** This FY's buys and sells, INR. `remaining` = budget - bought + sold. */
  bought: number
  sold: number
  remaining: number
  pctRemaining: number
  qty: number
  avgCost: number
  /** FY-scoped sequential cost (seqCost on this FY's transactions) — drives bar fill and FY deployed % */
  currentCost: number
  cmp: number | null
  unrealisedPnL: number | null
  unrealisedPnLPct: number | null
}
