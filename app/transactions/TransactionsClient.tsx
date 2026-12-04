'use client'
import Link from 'next/link'
import { useState, useEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { loadAllStockTransactions } from '@/app/actions'
import { loadPortfolioTables } from '@/app/portfolio/actions'
import { Num } from '@/components/Num'
import BottomSheet from '@/components/BottomSheet'
import SheetHeader from '@/components/SheetHeader'
import type { Transaction, FiscalYear } from '@/lib/types'
import type { MFund, MFTransaction, SGBTransaction, PPFTransaction, EPFTransaction } from '@/lib/portfolio-types'
import { fundDisplayName } from '@/lib/fund-name'
import UserMenu from '@/components/UserMenu'
import { FilterIcon, ChevronRightIcon, ChevronDownIcon, SearchIcon, CheckIcon } from '@/components/icons'
import { mfAssetClass } from '@/lib/tax-compute'
import { investedByYear, type YearClass } from '@/lib/invested-by-year'
import { isGoldEtfSymbol } from '@/lib/sleeves'
import KeyboardSheet from '@/components/KeyboardSheet'
import {
  TxnRow, ASSET_LABELS, type AssetType, type DisplayTxn,
  stockToDisplayTxn, mfToDisplayTxn, sgbToDisplayTxn, ppfToDisplayTxn, epfToDisplayTxn,
} from '@/components/EditableTxnRow'

function assetFilterLabel(f: Set<AssetType>): string {
  const names = Array.from(f).map(a => ASSET_LABELS[a])
  if (names.length <= 2) return names.join(', ')
  return `${names.length} assets`
}

// ── Date filter types + helpers ───────────────────────────────────────────────

interface DateFilter {
  label: string
  from: string
  to: string
}

function toYMD(d: Date) { return d.toISOString().slice(0, 10) }

const ROLLING_OPTIONS = [
  { key: 'last7',  label: 'Last 7 days' },
  { key: 'last30', label: 'Last 30 days' },
  { key: 'last3m', label: 'Last 3 months' },
]

function getRollingRange(key: string): { from: string; to: string } {
  const today = new Date()
  const ago = (days: number) => { const d = new Date(today); d.setDate(today.getDate() - days); return d }
  const agoMonths = (m: number) => { const d = new Date(today); d.setMonth(today.getMonth() - m); return d }
  if (key === 'last7')  return { from: toYMD(ago(6)),       to: toYMD(today) }
  if (key === 'last30') return { from: toYMD(ago(29)),      to: toYMD(today) }
  if (key === 'last3m') return { from: toYMD(agoMonths(3)), to: toYMD(today) }
  return { from: '', to: '' }
}


type TxnView = 'log' | 'yearly'

const VIEW_LABELS: Record<TxnView, string> = { log: 'Log', yearly: 'Yearly' }

const CLASS_ROWS: { key: YearClass; label: string; color: string }[] = [
  { key: 'equity', label: 'Equity', color: 'var(--c-equity)' },
  { key: 'debt',   label: 'Debt',   color: 'var(--c-debt)' },
  { key: 'gold',   label: 'Gold',   color: 'var(--c-gold)' },
]

/** The asset a row counts as in the Asset filter and the yearly roll-up: a listed gold ETF is a stock row (it edits like one) but counts as Gold (#197). */
const assetClassOf = (t: DisplayTxn): AssetType => (t.asset === 'stock' && isGoldEtfSymbol(t.name) ? 'gold' : t.asset)

// In · Out · Net, shared by a year row and its Equity / Debt / Gold lines.
const YEAR_GRID = 'minmax(0,1fr) 64px 64px 68px 1rem'

// ── Main component ────────────────────────────────────────────────────────────

export default function TransactionsClient({
  transactions: initial,
  fiscalYears,
  currentFY,
  filterSymbol,
  filterFundId,
  initialAssetFilter,
  initialFyId,
}: {
  transactions: Transaction[]
  fiscalYears: FiscalYear[]
  currentFY: FiscalYear | null
  filterSymbol?: string
  filterFundId?: string
  initialAssetFilter?: AssetType
  initialFyId?: string
}) {
  const defaultDateFilter: DateFilter | null = currentFY
    ? { label: currentFY.label, from: currentFY.start_date, to: currentFY.end_date }
    : null

  // `initialAllHistoryLoaded`: true when the RSC already shipped all-time history
  // (?symbol=/?fund= views always do; no currentFY means no slice was applied).
  const initialAllHistoryLoaded = !initialFyId || !!filterSymbol || !!filterFundId

  const [txns,    setTxns]    = useState(initial)
  const [mfFunds, setMfFunds] = useState<MFund[]>([])
  const [mfTxns,  setMfTxns]  = useState<MFTransaction[]>([])
  const [sgbTxns, setSgbTxns] = useState<SGBTransaction[]>([])
  const [ppfTxns, setPpfTxns] = useState<PPFTransaction[]>([])
  const [epfTxns, setEpfTxns] = useState<EPFTransaction[]>([])
  const [mounted, setMounted] = useState(false)
  const [portfolioLoaded,    setPortfolioLoaded]    = useState(false)
  const [allHistoryLoaded,   setAllHistoryLoaded]   = useState(initialAllHistoryLoaded)
  const [allHistoryLoading,  setAllHistoryLoading]  = useState(false)
  // A lazy load that failed: what is on screen would be a part of the list passing for all of it.
  const [loadFailed,         setLoadFailed]         = useState(false)
  const [loadTry,            setLoadTry]            = useState(0)

  // View: the month-grouped Log (default) or per-FY Yearly totals.
  const [view,         setView]         = useState<TxnView>('log')
  const [viewMenuOpen, setViewMenuOpen] = useState(false)
  const [openFy,       setOpenFy]       = useState<number | null>(null)

  // Filters
  const [typeFilter,   setTypeFilter]   = useState<'all' | 'buy' | 'sell'>('all')
  const [symbolFilter, setSymbolFilter] = useState('all')
  const [dateFilter,   setDateFilter]   = useState<DateFilter | null>(defaultDateFilter)
  const [assetFilter,  setAssetFilter]  = useState<Set<AssetType>>(
    new Set(initialAssetFilter ? [initialAssetFilter] : [])
  )

  // Sheet visibility
  const [filterOpen,     setFilterOpen]     = useState(false)
  const [stockSheetOpen, setStockSheetOpen] = useState(false)
  const [dateSheetOpen,  setDateSheetOpen]  = useState(false)
  const [assetSheetOpen, setAssetSheetOpen] = useState(false)

  useEffect(() => { setMounted(true) }, [])

  // On RSC refresh (e.g. after a write + router.refresh()), sync the updated slice
  // and reset allHistoryLoaded so the lazy-load can re-trigger if needed.
  useEffect(() => {
    setTxns(initial)
    setAllHistoryLoaded(initialAllHistoryLoaded)
  }, [initial, initialAllHistoryLoaded])

  // Lazy-load portfolio tables (MF/Gold/PPF/EPF) after the initial RSC render.
  // These tables are excluded from the RSC payload to keep it small. Goes through
  // the unstable_cache-wrapped getters (loadPortfolioTables) instead of querying
  // Supabase directly, so repeat visits hit the warm Data Cache.
  // Loaded again on every new server render (`initial` changes), so an added entry shows without a reload.
  useEffect(() => {
    if (filterSymbol) return // ?symbol= view shows stocks only — no portfolio needed
    let stale = false
    loadPortfolioTables().then(({ mfFunds, mfTransactions, sgbTransactions, ppfTransactions, epfTransactions }) => {
      if (stale) return
      setMfFunds(mfFunds)
      setMfTxns(mfTransactions)
      setSgbTxns(sgbTransactions)
      setPpfTxns(ppfTransactions)
      setEpfTxns(epfTransactions)
      setPortfolioLoaded(true)
    }).catch(() => { if (!stale) setLoadFailed(true) })
    return () => { stale = true }
  }, [initial, loadTry]) // filterSymbol is a stable URL param — intentionally omitted from deps

  // When the date filter moves outside the current FY, fetch the full all-time
  // transaction history on demand (hits the server-side cache — fast when warm).
  useEffect(() => {
    if (allHistoryLoaded || !initialFyId || !currentFY) return
    // Yearly spans every FY, so it needs the full history whatever the date filter says.
    const isCurrFY = view === 'log' && (!dateFilter ||
      (dateFilter.from === currentFY.start_date && dateFilter.to === currentFY.end_date))
    if (isCurrFY) return
    setAllHistoryLoading(true)
    loadAllStockTransactions().then(allTxns => {
      setTxns(allTxns)
      setAllHistoryLoaded(true)
      setAllHistoryLoading(false)
    }).catch(() => { setAllHistoryLoading(false); setLoadFailed(true) })
  }, [dateFilter, view, allHistoryLoaded, initialFyId, currentFY, loadTry])

  // Clear symbol filter when switching away from stocks
  useEffect(() => {
    if (assetFilter.size > 0 && !assetFilter.has('stock')) setSymbolFilter('all')
  }, [assetFilter])

  function handleDelete(id: string, asset: AssetType) {
    if (asset === 'stock') setTxns(prev => prev.filter(t => t.id !== id))
    else if (asset === 'mf') setMfTxns(prev => prev.filter(t => t.id !== id))
    else if (asset === 'gold') setSgbTxns(prev => prev.filter(t => t.id !== id))
    else if (asset === 'ppf') setPpfTxns(prev => prev.filter(t => t.id !== id))
    else if (asset === 'epf') setEpfTxns(prev => prev.filter(t => t.id !== id))
  }
  function updateTxn(u: Transaction)       { setTxns(prev => prev.map(t => t.id === u.id ? u : t)) }
  function updateMFTxn(u: MFTransaction)   { setMfTxns(prev => prev.map(t => t.id === u.id ? u : t)) }
  function updateSGBTxn(u: SGBTransaction) { setSgbTxns(prev => prev.map(t => t.id === u.id ? u : t)) }
  function updatePPFTxn(u: PPFTransaction) { setPpfTxns(prev => prev.map(t => t.id === u.id ? u : t)) }
  function updateEPFTxn(u: EPFTransaction) { setEpfTxns(prev => prev.map(t => t.id === u.id ? u : t)) }

  function resetFilters() {
    setTypeFilter('all')
    setSymbolFilter('all')
    setDateFilter(defaultDateFilter)
    setAssetFilter(new Set())
  }

  // ── Normalise all transaction types into one list ──
  const allDisplayTxns = useMemo((): DisplayTxn[] => {
    const fundMap = new Map(mfFunds.map(f => [f.id, f]))

    const stocks = txns.map(stockToDisplayTxn)
    const mfs    = mfTxns.map(t => mfToDisplayTxn(t, fundDisplayName(fundMap.get(t.fund_id)?.scheme_name ?? 'Unknown Fund')))
    const gold   = sgbTxns.map(sgbToDisplayTxn)
    const ppf    = ppfTxns.map(ppfToDisplayTxn)
    const epf    = epfTxns.map(epfToDisplayTxn)

    return [...stocks, ...mfs, ...gold, ...ppf, ...epf]
      .sort((a, b) => b.trade_date.localeCompare(a.trade_date))
  }, [txns, mfTxns, sgbTxns, ppfTxns, epfTxns, mfFunds])

  // ── Stock symbols for the symbol picker ──
  const symbols = useMemo(() =>
    Array.from(new Set(txns.map(t => t.symbol))).sort(), [txns])

  // ── Display title for a ?fund= view — resolved once mfFunds loads client-side ──
  const filterFundSchemeName = filterFundId ? mfFunds.find(f => f.id === filterFundId)?.scheme_name : undefined
  const filterFundName = filterFundSchemeName ? fundDisplayName(filterFundSchemeName) : undefined

  // ── Apply filters ──
  const isDefaultDate = dateFilter?.from === defaultDateFilter?.from && dateFilter?.to === defaultDateFilter?.to
  const isYearly = view === 'yearly' && !filterSymbol && !filterFundId
  const hasFilters = typeFilter !== 'all' || symbolFilter !== 'all' || (!isYearly && !isDefaultDate) || assetFilter.size > 0

  // Every filter except date: Yearly applies these and ignores the date range.
  const matching = useMemo(() => allDisplayTxns
    .filter(t => !filterSymbol || (t.asset === 'stock' && t.name === filterSymbol))
    .filter(t => !filterFundId || (t.asset === 'mf' && t.rawMF?.fund_id === filterFundId))
    .filter(t => assetFilter.size === 0 || assetFilter.has(assetClassOf(t)))
    .filter(t => typeFilter === 'all' || (typeFilter === 'buy' ? t.direction === 'in' : t.direction === 'out'))
    .filter(t => symbolFilter === 'all' || (t.asset === 'stock' && t.name === symbolFilter)),
    [allDisplayTxns, filterSymbol, filterFundId, assetFilter, typeFilter, symbolFilter]
  )

  const displayed = useMemo(
    () => matching.filter(t => !dateFilter || (t.trade_date >= dateFilter.from && t.trade_date <= dateFilter.to)),
    [matching, dateFilter]
  )

  const grouped = useMemo(() => groupByMonth(displayed), [displayed])

  const yearly = useMemo(() => {
    const classOfFund = new Map(mfFunds.map(f => [f.id, mfAssetClass(f)]))
    return investedByYear(
      matching.map(t => ({ asset: assetClassOf(t), trade_date: t.trade_date, direction: t.direction, amount: t.amount, fundId: t.rawMF?.fund_id })),
      id => classOfFund.get(id) ?? 'equity',
    )
  }, [matching, mfFunds])

  // Yearly sums every FY and the portfolio tables (MF/Gold/PPF/EPF) — wait for both.
  const yearlyLoading = isYearly && (!allHistoryLoaded || !portfolioLoaded)
  // An empty list is only empty once every table that could fill it has arrived.
  const awaitingPortfolio = !filterSymbol && !portfolioLoaded && displayed.length === 0

  // Show asset tag in rows only when multiple asset types are visible
  const showAssetTag = assetFilter.size !== 1 && !filterSymbol && !filterFundId

  // ── Dismissible filter tags ──
  const activeTags: { key: string; label: string; clear: () => void }[] = []
  if (assetFilter.size > 0)
    activeTags.push({ key: 'asset',  label: assetFilterLabel(assetFilter),                 clear: () => setAssetFilter(new Set()) })
  if (typeFilter !== 'all')
    activeTags.push({ key: 'type',   label: typeFilter === 'buy' ? 'Buys' : 'Sells',       clear: () => setTypeFilter('all') })
  if (!filterSymbol && symbolFilter !== 'all')
    activeTags.push({ key: 'symbol', label: symbolFilter,                                   clear: () => setSymbolFilter('all') })
  if (!isYearly && dateFilter && !isDefaultDate)
    activeTags.push({ key: 'date',   label: dateFilter.label,                               clear: () => setDateFilter(defaultDateFilter) })

  // The row's Filter control names what is applied: up to two filters by name, else a count.
  const filterSummary = activeTags.length === 0 ? 'Filter'
    : activeTags.length <= 2 ? activeTags.map(t => t.label).join(', ')
    : `${activeTags.length} filters`

  // ── Filter sheet ──
  const filterSheet = filterOpen && mounted && createPortal(
    <BottomSheet onClose={() => setFilterOpen(false)}>
      <SheetHeader
        title="Filter"
        left={
          <button
            onClick={resetFilters}
            className="text-headline"
            style={{ color: hasFilters ? 'var(--c-negative)' : 'var(--text-muted)' }}
            disabled={!hasFilters}>
            Reset
          </button>
        }
        right={
          <button onClick={() => setFilterOpen(false)} className="font-semibold text-headline text-accent">
            Done
          </button>
        }
      />

      {/* Asset */}
      <button
        onClick={() => setAssetSheetOpen(true)}
        className="w-full flex items-center justify-between px-5"
        style={{ minHeight: 52 }}>
        <span className="text-body">Asset</span>
        <span className="flex items-center gap-1.5 text-body"
              style={{ color: assetFilter.size === 0 ? 'var(--text-muted)' : 'var(--accent)' }}>
          {assetFilter.size === 0 ? 'Any' : assetFilterLabel(assetFilter)}
          <ChevronRightIcon className="w-4 h-4 opacity-40" />
        </span>
      </button>

      {/* Type */}
      <div className="px-5 py-4">
        <p className="label-field mb-2">Type</p>
        <div className="flex rounded-xl overflow-hidden border" style={{ borderColor: 'var(--border)' }}>
          {(['all', 'buy', 'sell'] as const).map(t => (
            <button key={t} onClick={() => setTypeFilter(t)}
              className="flex-1 py-2.5 text-body font-medium transition-colors"
              style={typeFilter === t
                ? { background: 'var(--accent)', color: 'white' }
                : { background: 'var(--bg-tertiary)', color: 'var(--text-muted)' }}>
              {t === 'all' ? 'All' : t === 'buy' ? 'Buys' : 'Sells'}
            </button>
          ))}
        </div>
      </div>

      {/* Stock picker — only when stocks are in view */}
      {!filterSymbol && !filterFundId && (assetFilter.size === 0 || assetFilter.has('stock')) && (
        <button
          onClick={() => setStockSheetOpen(true)}
          className="w-full flex items-center justify-between px-5"
          style={{ minHeight: 52 }}>
          <span className="text-body">Stock</span>
          <span className="flex items-center gap-1.5 text-body"
                style={{ color: symbolFilter === 'all' ? 'var(--text-muted)' : 'var(--accent)' }}>
            {symbolFilter === 'all' ? 'Any' : symbolFilter}
            <ChevronRightIcon className="w-4 h-4 opacity-40" />
          </span>
        </button>
      )}

      {/* Date — Yearly spans every FY, so it has no date range */}
      {!isYearly && <button
        onClick={() => setDateSheetOpen(true)}
        className="w-full flex items-center justify-between px-5"
        style={{ minHeight: 52 }}>
        <span className="text-body">Date</span>
        <span className="flex items-center gap-1.5 text-body"
              style={{ color: dateFilter ? 'var(--accent)' : 'var(--text-muted)' }}>
          {dateFilter?.label ?? 'Any time'}
          <ChevronRightIcon className="w-4 h-4 opacity-40" />
        </span>
      </button>}
    </BottomSheet>,
    document.body
  )

  // ── Asset sub-sheet ──
  const assetSheet = assetSheetOpen && mounted && createPortal(
    <AssetSubSheet
      value={assetFilter}
      onApply={v => { setAssetFilter(v); setAssetSheetOpen(false) }}
      onClose={() => setAssetSheetOpen(false)}
    />,
    document.body
  )

  // ── Stock sub-sheet ──
  const stockSheet = stockSheetOpen && mounted && createPortal(
    <StockSubSheet
      symbols={symbols}
      value={symbolFilter}
      onSelect={s => { setSymbolFilter(s); setStockSheetOpen(false) }}
      onClose={() => setStockSheetOpen(false)}
    />,
    document.body
  )

  // ── Date sub-sheet ──
  const dateSheet = dateSheetOpen && mounted && createPortal(
    <DateSubSheet
      value={dateFilter}
      fiscalYears={fiscalYears}
      onApply={f => { setDateFilter(f); setDateSheetOpen(false) }}
      onClose={() => setDateSheetOpen(false)}
    />,
    document.body
  )

  return (
    <div style={{ minHeight: '100dvh' }}>
      {/* ── Sticky header ── */}
      <div
        className="sticky top-0 z-10 backdrop-blur-xl"
        style={{
          background: 'var(--bg-nav)',
          paddingTop: 'max(env(safe-area-inset-top,0px), 16px)',
        }}>
        <div className="flex items-center justify-between px-4 pt-1">
          <div className="min-w-0">
            <h1 className="text-display font-bold truncate">
              {filterSymbol ?? (filterFundId ? (filterFundName ?? 'Mutual Fund') : 'Transactions')}
            </h1>
            {(filterSymbol || filterFundId) && (
              <Link href="/transactions" className="text-subheadline text-accent">← All</Link>
            )}
          </div>
          <UserMenu />
        </div>

        {/* View · Filter · Import */}
        <div className="relative flex items-center justify-between gap-3 px-4">
          {filterSymbol || filterFundId ? <span /> : (
            <button
              onClick={() => setViewMenuOpen(o => !o)}
              aria-haspopup="menu" aria-expanded={viewMenuOpen}
              className="flex items-center gap-1 text-headline font-semibold"
              style={{ minHeight: 44, color: 'var(--accent)' }}>
              {VIEW_LABELS[view]}
              <ChevronDownIcon className="w-3.5 h-3.5" />
            </button>
          )}

          <div className="flex items-center gap-1 min-w-0">
            <div className="flex items-center min-w-0">
              <button
                onClick={() => setFilterOpen(true)}
                className="flex items-center gap-1.5 text-body font-medium min-w-0"
                style={{ minHeight: 44, color: 'var(--accent)' }}>
                <FilterIcon className="w-4 h-4 flex-shrink-0" />
                <span className="truncate">{filterSummary}</span>
              </button>
              {activeTags.length > 0 && (
                <button
                  onClick={resetFilters}
                  aria-label="Clear filters"
                  className="flex items-center justify-center flex-shrink-0 text-headline font-semibold"
                  style={{ width: 44, height: 44, marginLeft: -6, color: 'var(--accent)' }}>
                  ×
                </button>
              )}
            </div>
            <Link
              href="/import"
              className="flex items-center gap-1.5 text-body font-medium flex-shrink-0"
              style={{ minHeight: 44, color: 'var(--accent)', textDecoration: 'none' }}>
              <ImportIcon className="w-4 h-4" />
              Import
            </Link>
          </div>

          {viewMenuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setViewMenuOpen(false)} />
              <div role="menu" className="absolute z-20 overflow-hidden rounded-xl"
                   style={{
                     left: 16, top: 44, width: 190,
                     background: 'var(--bg-secondary)', border: '1px solid var(--border)',
                     boxShadow: '0 10px 30px color-mix(in srgb, black 28%, transparent)',
                   }}>
                {(['log', 'yearly'] as const).map(v => (
                  <button key={v} role="menuitem"
                          onClick={() => { setView(v); setViewMenuOpen(false) }}
                          className="flex w-full items-center justify-between px-4 text-body text-left"
                          style={{
                            minHeight: 44,
                            color: v === view ? 'var(--accent)' : 'var(--text-primary)',
                            fontWeight: v === view ? 600 : 400,
                          }}>
                    {VIEW_LABELS[v]}
                    {v === view && <CheckIcon className="w-4 h-4" />}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

      </div>

      {/* ── Txn list ── */}
      {loadFailed ? (
        <div className="flex flex-col items-center gap-3 py-16">
          <p className="text-headline font-medium">Could not load</p>
          <button onClick={() => { setLoadFailed(false); setLoadTry(n => n + 1) }}
            className="text-body font-semibold text-accent" style={{ minHeight: 44, minWidth: 44 }}>
            Retry
          </button>
        </div>
      ) : allHistoryLoading || yearlyLoading || awaitingPortfolio ? (
        <div className="flex flex-col items-center justify-center gap-2"
             style={{
               color: 'var(--text-muted)',
               minHeight: 'calc(100dvh - var(--nav-h, 64px) - var(--safe-bottom, 0px) - 100px)',
             }}>
          <div className="w-6 h-6 rounded-full border-2 border-t-transparent animate-spin"
               style={{ borderColor: 'var(--accent)', borderTopColor: 'transparent' }} />
          <p className="text-body mt-1">Loading transactions…</p>
        </div>
      ) : isYearly ? (
        yearly.length === 0 ? <EmptyState hasFilters={hasFilters} /> : (
          <div style={{ paddingBottom: 'calc(env(safe-area-inset-bottom,0px) + 88px)' }}>
            {yearly.map(y => {
              const open = openFy === y.fyEnd
              return (
                <div key={y.fyEnd}>
                  <button
                    onClick={() => setOpenFy(open ? null : y.fyEnd)}
                    aria-expanded={open}
                    className="list-row w-full text-left"
                    style={{ display: 'grid', gridTemplateColumns: YEAR_GRID, columnGap: 8, alignItems: 'baseline', padding: '16px 16px' }}>
                    <span className="text-headline font-semibold">{y.label}</span>
                    <YearFigure kind="in" amount={y.in} />
                    <YearFigure kind="out" amount={y.out} />
                    <span className="tabnum text-headline font-semibold text-right"><Num amount={y.net} signed={y.net < 0} /></span>
                    <ChevronRightIcon className="w-4 h-4 self-center" style={{ color: 'var(--text-faint)', transform: open ? 'rotate(90deg)' : undefined }} />
                  </button>
                  {open && (
                    <div className="px-4 pb-2">
                      {CLASS_ROWS.filter(c => y.byClass[c.key].in > 0 || y.byClass[c.key].out > 0).map(c => (
                        <div key={c.key}
                             style={{ display: 'grid', gridTemplateColumns: YEAR_GRID, columnGap: 8, alignItems: 'center', minHeight: 44 }}>
                          <span className="flex items-center gap-2 text-body">
                            <span className="w-2 h-2 rounded-full" style={{ background: c.color }} />
                            {c.label}
                          </span>
                          <YearFigure kind="in" amount={y.byClass[c.key].in} />
                          <YearFigure kind="out" amount={y.byClass[c.key].out} />
                          <span className="tabnum text-headline font-semibold text-right"><Num amount={y.byClass[c.key].net} signed={y.byClass[c.key].net < 0} /></span>
                          <span />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )
      ) : displayed.length === 0 ? (
        <EmptyState hasFilters={hasFilters} />
      ) : (
        <div className="pt-1 space-y-5" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom,0px) + 88px)' }}>
          {grouped.map(({ month, items, investedTotal, withdrawnTotal }) => (
            <section key={month}>
              <div className="flex items-end justify-between gap-3 px-4 pt-4 pb-3">
                <p className="font-extrabold tracking-tight" style={{ fontSize: 26, letterSpacing: -0.8 }}>{month}</p>
                <div className="flex-shrink-0 pb-0.5" style={{ display: 'grid', gridTemplateColumns: 'auto auto', columnGap: 5, rowGap: 1, alignItems: 'baseline' }}>
                  {investedTotal > 0 && (
                    <>
                      <span className="tabnum text-footnote font-semibold text-right text-positive"><Num amount={investedTotal} /></span>
                      <span className="text-footnote" style={{ color: 'var(--text-muted)' }}>invested</span>
                    </>
                  )}
                  {withdrawnTotal > 0 && (
                    <>
                      <span className="tabnum text-footnote font-semibold text-right text-negative"><Num amount={withdrawnTotal} /></span>
                      <span className="text-footnote" style={{ color: 'var(--text-muted)' }}>withdrawn</span>
                    </>
                  )}
                </div>
              </div>
              <div>
                {items.map(txn => (
                  <TxnRow
                    key={txn.id}
                    txn={txn}
                    showAssetTag={showAssetTag}
                    onDelete={handleDelete}
                    onSavedStock={updateTxn}
                    onSavedMF={updateMFTxn}
                    onSavedSGB={updateSGBTxn}
                    onSavedPPF={updatePPFTxn}
                    onSavedEPF={updateEPFTxn}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {filterSheet}
      {assetSheet}
      {stockSheet}
      {dateSheet}
    </div>
  )
}

function EmptyState({ hasFilters }: { hasFilters: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 text-center px-6"
         style={{
           color: 'var(--text-muted)',
           minHeight: 'calc(100dvh - var(--nav-h, 64px) - var(--safe-bottom, 0px) - 100px)',
         }}>
      <svg className="w-12 h-12 mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
        <path strokeLinecap="round" strokeLinejoin="round"
          d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
      </svg>
      <p className="text-headline font-medium">
        {hasFilters ? 'No matching transactions' : 'No transactions yet'}
      </p>
    </div>
  )
}

/** One In or Out figure: +green / −red, a dash when there is none. */
function YearFigure({ kind, amount }: { kind: 'in' | 'out'; amount: number }) {
  if (amount === 0) return <span className="tabnum text-body text-right" style={{ color: 'var(--text-2)' }}>—</span>
  return (
    <span className={`tabnum text-body text-right ${kind === 'in' ? 'text-positive' : 'text-negative'}`}>
      <Num amount={kind === 'in' ? amount : -amount} signed />
    </span>
  )
}

function ImportIcon({ className, ...props }: React.SVGProps<SVGSVGElement>) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v10m0 0l-4-4m4 4l4-4" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1" />
    </svg>
  )
}

// ── AssetSubSheet ─────────────────────────────────────────────────────────────

const ASSET_OPTIONS: { key: AssetType; label: string }[] = [
  { key: 'stock', label: 'Stocks' },
  { key: 'mf',    label: 'Mutual Funds' },
  { key: 'gold',  label: 'Gold' },
  { key: 'ppf',   label: 'PPF' },
  { key: 'epf',   label: 'EPF' },
]

function AssetSubSheet({ value, onApply, onClose }: {
  value: Set<AssetType>
  onApply: (v: Set<AssetType>) => void
  onClose: () => void
}) {
  const [local, setLocal] = useState(new Set(value))
  const allSelected = local.size === 0

  function toggle(a: AssetType) {
    setLocal(prev => {
      const next = new Set(prev)
      if (next.has(a)) next.delete(a)
      else next.add(a)
      return next
    })
  }

  return (
    <BottomSheet onClose={onClose} zIndex={210}>
      <SheetHeader
        title="Asset"
        left={null}
        right={<button onClick={() => onApply(local)} className="font-semibold text-headline text-accent">Done</button>}
      />
      <div style={{ overflowY: 'auto', maxHeight: '50vh' }}>
        <button
          onClick={() => setLocal(new Set())}
          className="w-full flex items-center justify-between px-5"
          style={{
            minHeight: 52,
            background: allSelected ? 'color-mix(in srgb, var(--accent) 4%, transparent)' : undefined,
          }}>
          <span className="text-body"
                style={{ color: allSelected ? 'var(--accent)' : 'var(--text-primary)', fontWeight: allSelected ? 500 : 400 }}>
            All assets
          </span>
          {allSelected && <CheckIcon className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--accent)' } as React.CSSProperties} />}
        </button>
        {ASSET_OPTIONS.map(({ key, label }) => {
          const sel = local.has(key)
          return (
            <button key={key}
              onClick={() => toggle(key)}
              className="w-full flex items-center justify-between px-5"
              style={{
                minHeight: 52,
                background: sel ? 'color-mix(in srgb, var(--accent) 4%, transparent)' : undefined,
              }}>
              <span className="text-body"
                    style={{ color: sel ? 'var(--accent)' : 'var(--text-primary)', fontWeight: sel ? 500 : 400 }}>
                {label}
              </span>
              {sel && <CheckIcon className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--accent)' } as React.CSSProperties} />}
            </button>
          )
        })}
      </div>
    </BottomSheet>
  )
}

// ── StockSubSheet ─────────────────────────────────────────────────────────────

function StockSubSheet({ symbols, value, onSelect, onClose }: {
  symbols: string[]
  value: string
  onSelect: (s: string) => void
  onClose: () => void
}) {
  const [search, setSearch] = useState('')
  const filtered = symbols.filter(s => s.toLowerCase().includes(search.toLowerCase()))

  return (
    <KeyboardSheet
      title="Stock"
      left={<div className="w-14" />}
      right={<button onClick={onClose} className="font-semibold text-headline text-accent">Done</button>}
      onClose={onClose}
      zIndex={210}>
      <div className="px-5 py-3 sticky top-0" style={{ background: 'var(--bg-secondary)' }}>
        <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl"
             style={{ background: 'var(--bg-tertiary)', border: '1px solid var(--border)' }}>
          <SearchIcon className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--text-muted)' } as React.CSSProperties} />
          <input
            type="text"
            placeholder="Search…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            autoFocus
            className="flex-1 outline-none text-body bg-transparent"
            style={{ color: 'var(--text-primary)' }}
          />
        </div>
      </div>
      <div>
        <button
          onClick={() => onSelect('all')}
          className="w-full flex items-center justify-between px-5"
          style={{
            minHeight: 52,
            background: value === 'all' ? 'color-mix(in srgb, var(--accent) 4%, transparent)' : undefined,
          }}>
          <span className="text-body"
                style={{ color: value === 'all' ? 'var(--accent)' : 'var(--text-primary)', fontWeight: value === 'all' ? 500 : 400 }}>
            Any stock
          </span>
          {value === 'all' && <CheckIcon className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--accent)' } as React.CSSProperties} />}
        </button>
        {filtered.map(s => (
          <button key={s}
            onClick={() => onSelect(s)}
            className="w-full flex items-center justify-between px-5"
            style={{
              minHeight: 52,
              background: value === s ? 'color-mix(in srgb, var(--accent) 4%, transparent)' : undefined,
            }}>
            <span className="text-body"
                  style={{ color: value === s ? 'var(--accent)' : 'var(--text-primary)', fontWeight: value === s ? 500 : 400 }}>
              {s}
            </span>
            {value === s && <CheckIcon className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--accent)' } as React.CSSProperties} />}
          </button>
        ))}
      </div>
    </KeyboardSheet>
  )
}

// ── DateSubSheet ──────────────────────────────────────────────────────────────

function DateSubSheet({ value, fiscalYears, onApply, onClose }: {
  value: DateFilter | null
  fiscalYears: FiscalYear[]
  onApply: (f: DateFilter | null) => void
  onClose: () => void
}) {
  const [customFrom, setCustomFrom] = useState(value?.from ?? '')
  const [customTo,   setCustomTo]   = useState(value?.to   ?? '')

  function isSelected(from: string, to: string) {
    return customFrom === from && customTo === to
  }

  function selectPreset(from: string, to: string) {
    setCustomFrom(from)
    setCustomTo(to)
  }

  function apply() {
    if (!customFrom || !customTo) { onApply(null); return }
    const rolling = ROLLING_OPTIONS.find(o => {
      const r = getRollingRange(o.key)
      return r.from === customFrom && r.to === customTo
    })
    if (rolling) { onApply({ label: rolling.label, from: customFrom, to: customTo }); return }
    const fy = fiscalYears.find(f => f.start_date === customFrom && f.end_date === customTo)
    if (fy) { onApply({ label: fy.label, from: customFrom, to: customTo }); return }
    const fmt = (d: string) =>
      new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' })
    onApply({ label: `${fmt(customFrom)} – ${fmt(customTo)}`, from: customFrom, to: customTo })
  }

  return (
    <KeyboardSheet
      title="Date"
      left={
        <button
          onClick={() => onApply(null)}
          className="text-headline"
          style={{ color: value ? 'var(--c-negative)' : 'var(--text-muted)' }}
          disabled={!value}>
          Clear
        </button>
      }
      right={<button onClick={apply} className="font-semibold text-headline text-accent">Done</button>}
      onClose={onClose}
      zIndex={210}>

      <div className="px-5 pt-3">
        <p className="label-field mb-1">Recent</p>
        {ROLLING_OPTIONS.map(opt => {
          const range = getRollingRange(opt.key)
          const sel = isSelected(range.from, range.to)
          return (
            <button key={opt.key}
              onClick={() => selectPreset(range.from, range.to)}
              className="w-full flex items-center justify-between py-3.5">
              <span className="text-body" style={{ color: sel ? 'var(--accent)' : 'var(--text-primary)', fontWeight: sel ? 500 : 400 }}>
                {opt.label}
              </span>
              {sel && <CheckIcon className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--accent)' } as React.CSSProperties} />}
            </button>
          )
        })}
      </div>

      <div className="px-5 pt-3">
        <p className="label-field mb-1">Fiscal year</p>
        {[...fiscalYears].reverse().map(fy => {
          const sel = isSelected(fy.start_date, fy.end_date)
          return (
            <button key={fy.id}
              onClick={() => selectPreset(fy.start_date, fy.end_date)}
              className="w-full flex items-center justify-between py-3.5">
              <span className="text-body" style={{ color: sel ? 'var(--accent)' : 'var(--text-primary)', fontWeight: sel ? 500 : 400 }}>
                {fy.label}
              </span>
              {sel && <CheckIcon className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--accent)' } as React.CSSProperties} />}
            </button>
          )
        })}
      </div>

      <div className="px-5 pt-4 pb-2">
        <p className="label-field mb-2">Custom range</p>
        <div className="flex items-center gap-2">
          <input
            type="date" value={customFrom} onChange={e => setCustomFrom(e.target.value)}
            className="flex-1 px-3 py-2.5 rounded-xl text-body outline-none"
            style={{ background: 'var(--bg-tertiary)', color: 'var(--text-primary)', border: '1px solid var(--border)', colorScheme: 'light dark' }}
          />
          <span className="text-body flex-shrink-0" style={{ color: 'var(--text-faint)' }}>→</span>
          <input
            type="date" value={customTo} onChange={e => setCustomTo(e.target.value)}
            className="flex-1 px-3 py-2.5 rounded-xl text-body outline-none"
            style={{ background: 'var(--bg-tertiary)', color: 'var(--text-primary)', border: '1px solid var(--border)', colorScheme: 'light dark' }}
          />
        </div>
      </div>
    </KeyboardSheet>
  )
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function groupByMonth(txns: DisplayTxn[]) {
  const map = new Map<string, DisplayTxn[]>()
  for (const t of txns) {
    const key = new Date(t.trade_date + 'T00:00:00')
      .toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(t)
  }
  return Array.from(map.entries()).map(([month, items]) => ({
    month,
    items,
    investedTotal:  items.filter(t => t.direction === 'in').reduce((s, t) => s + t.amount, 0),
    withdrawnTotal: items.filter(t => t.direction === 'out').reduce((s, t) => s + t.amount, 0),
  }))
}
