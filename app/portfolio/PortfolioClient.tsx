'use client'

import React, { useState, useEffect, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { fyLabel, monthYear, formatDate, monthYYAfter } from '@/lib/formatter'
import { TxnRow, AMOUNT_COL, ppfToDisplayTxn, epfToDisplayTxn } from '@/components/EditableTxnRow'
import { Num } from '@/components/Num'
import { HoldingRow } from '@/components/HoldingRow'
import ScopeControl from '@/components/ScopeControl'
import SortControl from '@/components/SortControl'
import { DEFAULT_SORT, nextSort, sortHoldings, type SortState } from '@/lib/holdings-sort'
import { CheckIcon, ChevronRightIcon, RefreshIcon } from '@/components/icons'
import EmptyState from '@/components/EmptyState'
import UserMenu from '@/components/UserMenu'
import type { PortfolioData } from '@/lib/portfolio-compute'
import { inScope, SECTION_ORDER, type ScopeKey, type SectionKey } from '@/lib/portfolio-scope'
import type { PPFTransaction, EPFTransaction } from '@/lib/portfolio-types'
import type { InterestEstimate } from '@/lib/interest-estimate'

// Holdings, totals and XIRR arrive finished in `data` (lib/portfolio-compute.ts, built in page.tsx —
// progress log #125), one set per scope (#249). The client keeps only what is interactive: the scope,
// sort, open sections, the Prices button, and the PPF/EPF lists, which it edits in place.
interface Props {
  data: PortfolioData
  pricesStale: boolean                   // server-computed: newest saved stock/gold price predates the last market close
  ppfTransactions: PPFTransaction[]
  epfTransactions: EPFTransaction[]
}

const SECTION_LABEL: Record<SectionKey, string> = { stocks: 'Stocks', mf: 'MF', sgb: 'SGB', physical: 'Physical', ppf: 'PPF', epf: 'EPF' }
const EMPTY_TEXT: Record<HoldingSection, string> = {
  stocks: 'No stock holdings yet.', mf: 'No mutual fund holdings yet.', sgb: 'No SGB holdings yet.', physical: 'No physical gold yet.',
}
type HoldingSection = 'stocks' | 'mf' | 'sgb' | 'physical'

// ── Main component ────────────────────────────────────────────────────────────

export default function PortfolioClient({
  data, pricesStale, ppfTransactions: ppfTxns, epfTransactions: epfTxns,
}: Props) {
  const router = useRouter()
  // The scope is screen state only: not persisted, not in the URL. A scope that has since emptied (the last US
  // holding sold) falls back to All rather than showing nothing.
  const [scopeKey, setScopeKey] = useState<ScopeKey>('all')
  const scope = data.scopes[scopeKey] ?? data.scopes.all!
  const { summary } = scope
  const [openSections, setOpenSections] = useState(new Set<string>())
  // Sort is per section and not persisted.
  const [sorts, setSorts] = useState<Record<HoldingSection, SortState>>({
    stocks: DEFAULT_SORT, mf: DEFAULT_SORT, sgb: DEFAULT_SORT, physical: DEFAULT_SORT,
  })
  const [posting, setPosting] = useState(false)
  const [refreshPending, startRefresh] = useTransition()
  const refreshing = posting || refreshPending
  // Outcome of the last tap, for the button: 'updated' shows a check for ~2 s; 'partial' (some prices
  // failed, or the request did) sticks as "Retry" until the next tap.
  const [refreshResult, setRefreshResult] = useState<'idle' | 'updated' | 'partial'>('idle')

  function toggleSection(id: string) {
    setOpenSections(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  // The rows a section lists in this scope, in its sort order.
  const rowsOf = (k: HoldingSection) => sortHoldings(data.rows[k].filter(r => inScope(scope.key, r)), sorts[k])
  const sectionKeys = SECTION_ORDER.filter(k => scope.sections[k])

  // Fetch + save the latest prices server-side, then re-render so the page reads them back.
  // A failed POST still re-renders (harmlessly, with whatever is saved) — the transition
  // keeps the button busy until the new server render has actually landed. The button reports
  // the outcome: some prices failing (or the request failing) leaves it on "Retry".
  async function handleRefresh() {
    setPosting(true)
    let outcome: 'updated' | 'partial' = 'partial'
    try {
      const res = await fetch('/api/portfolio/prices/refresh', { method: 'POST' })
      if (res.ok) {
        const body = await res.json() as {
          stocks?: { failed?: unknown[] }; gold?: string; market?: string
          us?: { requested: number; updated: number; fx: string }
        }
        const usFailed = body.us !== undefined && (body.us.updated < body.us.requested || body.us.fx === 'failed')
        outcome = (body.stocks?.failed?.length ?? 0) > 0 || body.gold === 'failed' || body.market === 'failed' || usFailed ? 'partial' : 'updated'
      }
    } catch { /* outcome stays 'partial'; fall through to the re-render below */ }
    setRefreshResult(outcome)
    startRefresh(() => router.refresh())
    setPosting(false)
  }

  // The "Updated" flash lasts ~2 s counted from when the new render has landed, not from the tap.
  useEffect(() => {
    if (refreshResult !== 'updated' || refreshing) return
    const t = setTimeout(() => setRefreshResult('idle'), 2000)
    return () => clearTimeout(t)
  }, [refreshResult, refreshing])

  // The Prices button doubles as the status — no caption line. Fresh is silent; an amber dot means
  // the saved prices are due (or some failed); see docs/design.md and progress log #121.b.
  const pricesButton = refreshing ? 'updating'
    : refreshResult === 'updated' ? 'updated'
    : refreshResult === 'partial' ? 'retry'
    : pricesStale ? 'stale' : 'fresh'
  const pricesLabel = { updating: 'Updating…', updated: 'Updated', retry: 'Retry', stale: 'Prices', fresh: 'Prices' }[pricesButton]

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg-primary)' }}>
      {/* Header */}
      <div className="sticky top-0 z-10 backdrop-blur-xl px-4 pb-3"
           style={{ background: 'var(--bg-nav)', paddingTop: 'max(env(safe-area-inset-top,0px), 16px)' }}>
        <div className="flex items-center justify-between pt-1">
          <h1 className="text-display font-bold">Portfolio</h1>
          <div className="flex items-center gap-2">
            <button onClick={handleRefresh} disabled={refreshing}
                    aria-label={pricesButton === 'stale' ? 'Refresh prices — saved prices are out of date'
                      : pricesButton === 'retry' ? 'Retry — some prices did not update' : undefined}
                    className="flex items-center gap-1.5 text-accent text-body rounded-lg px-2.5 min-h-[44px] disabled:opacity-40"
                    style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border)' }}>
              <span className="relative inline-flex">
                {pricesButton === 'updated'
                  ? <CheckIcon className="w-4 h-4" />
                  : <RefreshIcon className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />}
                {(pricesButton === 'stale' || pricesButton === 'retry') && (
                  <span className="absolute rounded-full"
                        style={{ top: -3, right: -4, width: 8, height: 8, background: 'var(--c-warning)', border: '1.5px solid var(--bg-secondary)' }} />
                )}
              </span>
              {pricesLabel}
            </button>
            <UserMenu />
          </div>
        </div>
      </div>

      {/* Summary: what the scope's holdings add up to */}
      <div className="grid px-4"
           style={{ gridTemplateColumns: '1fr 1fr 1fr', gap: '0 8px', paddingTop: 12, paddingBottom: 16 }}>
        <div className="flex flex-col gap-3.5">
          <SCell label="Current Value" amount={summary.totalCurrent} />
          <SCell label="Gain" amount={summary.totalGain} signed />
        </div>
        <div className="flex flex-col gap-3.5">
          <SCell label="Invested" amount={summary.totalInvested} />
          <SCell label="XIRR p.a." pct={summary.xirr !== null ? summary.xirr * 100 : null} signed />
        </div>
        <div className="flex flex-col gap-3.5">
          <SCell label={`${data.dayLabel ?? '1D'} Gain`} amount={summary.totalGain1d} signed />
          <SCell label={`${data.dayLabel ?? '1D'} %`} pct={summary.dayPct} signed />
        </div>
      </div>

      <ScopeControl scopes={data.scopes} scope={scope.key} onScope={setScopeKey} />

      {/* Scrollable sections */}
      <div style={{ paddingBottom: 'calc(env(safe-area-inset-bottom,0px) + 88px)' }}>

        {sectionKeys.length === 0 && <EmptyState>No holdings yet.</EmptyState>}

        {sectionKeys.length > 0 && (
          <div className="grid items-baseline gap-x-2 px-4 text-subheadline"
               style={{ gridTemplateColumns: SECTION_HEADER_COLS, color: 'var(--text-2)', paddingTop: 8 }}>
            <span />
            <span className="text-right">Invested</span>
            <span className="text-right">Value</span>
            <span className="text-right">XIRR</span>
            <span />
          </div>
        )}

        {sectionKeys.map(k => {
          const header = scope.sections[k]!
          const rows = k === 'ppf' || k === 'epf' ? [] : rowsOf(k)
          const holding = k === 'ppf' || k === 'epf' ? null : k
          return (
            <React.Fragment key={k}>
              <SectionHeader
                id={k} label={SECTION_LABEL[k]}
                invested={header.invested !== null ? <Num amount={header.invested} align /> : null}
                gainPct={header.gainPct}
                currentValue={header.currentValue}
                open={openSections.has(k)}
                onToggle={() => toggleSection(k)}
                sort={openSections.has(k) && holding && rows.length >= 2
                  ? <SortControl sort={sorts[holding]} onSort={key => setSorts(cur => ({ ...cur, [holding]: nextSort(cur[holding], key) }))} />
                  : null} />
              {openSections.has(k) && (
                <>
                  {holding && rows.map(r => <HoldingRow key={r.key} row={r} onClick={() => router.push(r.href)} />)}
                  {holding && rows.length === 0 && <EmptyState>{EMPTY_TEXT[holding]}</EmptyState>}
                  {k === 'ppf' && <PPFRow transactions={ppfTxns} estimate={data.estimates.ppf} />}
                  {k === 'epf' && <EPFRow transactions={epfTxns} estimate={data.estimates.epf} />}
                </>
              )}
            </React.Fragment>
          )
        })}

        {/* Reports */}
        <div className="px-4" style={{ paddingTop: 16, paddingBottom: 8 }}>
          <span className="label-section">Reports</span>
        </div>
        <button
          onClick={() => router.push('/tax')}
          className="flex items-center gap-3 w-full px-4 tap-row list-row">
          <span className="flex items-center justify-center flex-shrink-0"
                style={{ width: 32, height: 32, border: '1px solid var(--border)', borderRadius: 8 }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--text-2)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 14l2 2 4-4M7 3H5a2 2 0 00-2 2v16a2 2 0 002 2h14a2 2 0 002-2V5a2 2 0 00-2-2h-2M9 3h6a1 1 0 010 2H9a1 1 0 010-2z" />
            </svg>
          </span>
          <div className="flex-1 min-w-0 text-left">
            <p className="text-headline font-semibold" style={{ color: 'var(--text-primary)' }}>Tax Report</p>
            <p className="text-subheadline" style={{ color: 'var(--text-2)' }}>Capital gains</p>
          </div>
          <ChevronRightIcon className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--text-faint)' }} />
        </button>
        <button
          onClick={() => router.push('/dividends')}
          className="flex items-center gap-3 w-full px-4 tap-row list-row">
          <span className="flex items-center justify-center flex-shrink-0"
                style={{ width: 32, height: 32, border: '1px solid var(--border)', borderRadius: 8 }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--text-2)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </span>
          <div className="flex-1 min-w-0 text-left">
            <p className="text-headline font-semibold" style={{ color: 'var(--text-primary)' }}>Dividends</p>
            <p className="text-subheadline" style={{ color: 'var(--text-2)' }}>Income received</p>
          </div>
          <ChevronRightIcon className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--text-faint)' }} />
        </button>

      </div>

    </div>
  )
}

// ── Sub-components ────────────────────────────────────────────────────────────

function SCell({ label, amount, pct, signed }: {
  label: string
  amount?: number | null
  pct?: number | null
  signed?: boolean
}) {
  const val = amount !== undefined ? amount : pct
  const positive = signed && val !== null && val !== undefined && val > 0
  const negative = signed && val !== null && val !== undefined && val < 0
  return (
    <div className="flex flex-col gap-1">
      <p className="text-subheadline" style={{ color: 'var(--text-2)', letterSpacing: '0.02em' }}>{label}</p>
      <p className="text-title-1 font-bold tabnum"
         style={{ color: positive ? 'var(--c-positive)' : negative ? 'var(--c-negative)' : 'var(--text-primary)' }}>
        {amount !== undefined
          ? <Num amount={amount} signed={signed} />
          : <Num pct={pct ?? null} signed={signed} />}
      </p>
    </div>
  )
}

// The header is one overlay button (the whole row toggles) with the optional sort control above it, so the two
// are siblings, not nested buttons.
function SectionHeader({ id, label, invested, gainPct, currentValue, open, onToggle, sort }: {
  id: string; label: string; invested: React.ReactNode
  gainPct: number | null; currentValue: number | null
  open: boolean; onToggle: () => void
  sort: React.ReactNode
}) {
  const positive = gainPct !== null && gainPct >= 0

  return (
    <div id={`sec-${id}`} className="relative grid w-full items-baseline gap-x-2 px-4 list-row"
         style={{ background: 'var(--section-tint)', gridTemplateColumns: SECTION_HEADER_COLS }}>
      <button onClick={onToggle} aria-expanded={open} aria-label={label} className="absolute inset-0 w-full tap-row" />
      <span className="flex items-center min-w-0 pointer-events-none">
        <span className="text-headline font-bold truncate text-left" style={{ color: 'var(--text-primary)' }}>{label}</span>
        {sort && <span className="pointer-events-auto relative z-10 ml-1 -my-3">{sort}</span>}
      </span>
      <span className="text-headline tabnum pointer-events-none" style={{ color: 'var(--text-2)' }}>{invested}</span>
      <span className="text-headline font-semibold tabnum pointer-events-none" style={{ color: 'var(--text-2)' }}>
        <Num amount={currentValue} align />
      </span>
      {gainPct !== null ? (
        <span className={`text-headline font-bold tabnum pointer-events-none ${positive ? 'text-positive' : 'text-negative'}`}>
          <Num pct={gainPct} signed align />
        </span>
      ) : (
        <span />
      )}
      <ChevronRightIcon
        className={`w-4 h-4 transition-transform duration-150 justify-self-end self-center pointer-events-none ${open ? 'rotate-90' : ''}`}
        style={{ color: 'var(--text-muted)' }} />
    </div>
  )
}

// The % column is 78px: at 17px bold it overflows 62px even at +48.2%; 78 also holds an XIRR above 100% (#130).
const SECTION_HEADER_COLS = 'minmax(0,1fr) 58px 78px 78px 1rem'
// The interest a ledger has earned since its latest interest row (#253): a figure, not a ledger row, so no pencil.
function EstimateRow({ estimate }: { estimate: InterestEstimate | null }) {
  if (!estimate) return null
  return (
    <div className="flex items-center px-4 py-3 gap-3">
      <p className="flex-1 min-w-0 text-body tabnum truncate" style={{ color: 'var(--text-2)', fontStyle: 'italic' }}>
        Estimated interest
        <span className="text-subheadline" style={{ fontStyle: 'normal' }}> · {monthYYAfter(estimate.since)} to now</span>
      </p>
      <div className="flex items-center gap-2 flex-shrink-0">
        <p className="font-bold tabnum text-headline" style={{ color: 'var(--text-2)', width: AMOUNT_COL, textAlign: 'left' }}><Num amount={estimate.amount} signed /></p>
        <div className="w-[44px] h-[44px] flex-shrink-0" />
      </div>
    </div>
  )
}

function PPFRow({ transactions, estimate }: { transactions: PPFTransaction[]; estimate: InterestEstimate | null }) {
  const rows = [...transactions].sort((a, b) => b.trade_date.localeCompare(a.trade_date))

  if (rows.length === 0) {
    return <EmptyState>No deposits yet.</EmptyState>
  }

  return (
    <>
      <EstimateRow estimate={estimate} />
      {rows.map(t => (
        <TxnRow key={t.id}
          txn={ppfToDisplayTxn(t)}
          showAssetTag={false}
          alignAmount
        />
      ))}
    </>
  )
}

function EPFRow({ transactions, estimate }: { transactions: EPFTransaction[]; estimate: InterestEstimate | null }) {
  const rows = [...transactions].sort((a, b) => b.trade_date.localeCompare(a.trade_date))

  if (rows.length === 0) {
    return <EmptyState>No transactions yet. Import from passbook.</EmptyState>
  }

  return (
    <>
      <EstimateRow estimate={estimate} />
      {rows.map(t => {
        const isInterest = t.trade_type === 'interest'
        return (
          <TxnRow key={t.id}
            txn={epfToDisplayTxn(t)}
            showAssetTag={false}
            alignAmount
            compactLabel={{
              text: isInterest ? `Interest ${fyLabel(t.trade_date)}` : monthYear(t.wage_month ?? t.trade_date),
              faint: formatDate(t.trade_date),
              italic: isInterest,
            }}
          />
        )
      })}
    </>
  )
}
