'use client'
import { useState, useEffect, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { getSupabaseBrowser } from '@/lib/supabase-browser'
import { formatUsd, formatShare } from '@/lib/formatter'
import { Num } from '@/components/Num'
import { DEFAULT_CATEGORY, ALL_CATEGORIES, type FiscalYear, type StockAllocation, type StockCategory } from '@/lib/types'
import { SLEEVES, SLEEVE_LABEL, PPF_SYMBOL, GOLD_INSTRUMENTS, GOLD_SYMBOL, GOLD_LABEL, allocSleeve, sleevePct, sleeveBudget, rowBudget, round1, round6, absorbPct, matchPct, pctStep, remainderLine, type Sleeve, type GoldInstrument } from '@/lib/sleeves'
import { rowLeft, NO_ACTIVITY, type RowActivity } from '@/lib/compute'
import { SleeveSection, PLAN_COLS } from './SleeveSection'
import { PlanRow, RemainderRow } from './PlanRow'
import { PlanSheet, type PlanSave } from './PlanSheet'
import { planChanges, sleeveRowsTotal, type PlanChanges } from '@/lib/plan-save'
import { PlanFigures } from './PlanFigures'
import { GapSheet } from './GapSheet'
import { FundPicker } from './FundPicker'
import { fundDisplayName } from '@/lib/fund-name'
import type { MfSchemeResult } from '@/lib/mf-schemes'
import UserMenu from '@/components/UserMenu'
import FYPicker from '@/components/FYPicker'
import { fyName } from '@/lib/fy-utils'
import { getStockName } from '@/lib/stock-names'
import { isNseExchange } from '@/lib/instrument'
import { savePlan, copyAllocations, updatePlanRowCategory, removePlanRow, clearPlanRows, createPlan, deletePlan, renameSymbol, lookupInstrument, registerInstrument, type InstrumentLookup } from '@/app/actions'
import KeyboardSheet from '@/components/KeyboardSheet'
import BottomSheet from '@/components/BottomSheet'
import SheetHeader from '@/components/SheetHeader'
import { LoadingSpinner } from '@/components/LoadingSpinner'
import { Button } from '@/components/Button'
import { Stepper } from '@/components/Stepper'
import { ConfirmButtons } from '@/components/ConfirmButtons'
import { LabeledInput } from '@/components/LabeledInput'
import { RowShell, RowSymbol } from '@/components/StockListRow'

interface Props {
  fiscalYears: FiscalYear[]
  fy: FiscalYear | null
  allocations: StockAllocation[]
  /** Each row's buys and sells in the FY, by symbol. */
  activity: Record<string, RowActivity>
  /** Something is dated in the FY, so it can be neither deleted nor cleared. */
  fyHasTrades: boolean
}

export default function PlanClient({ fiscalYears, fy: selectedFY, allocations, activity, fyHasTrades }: Props) {
  // Everything shown comes from the server render: a save revalidates it, and switching FY changes the URL.
  const router = useRouter()
  const [loading, startSwitch] = useTransition()
  const [picked, setPickerFY] = useState<FiscalYear | null>(null)
  const pickerFY = loading ? picked : selectedFY
  const [showNewPlan, setShowNewPlan] = useState(false)

  /** Resolves to the reason the plan was not deleted, or null once it is gone. */
  async function deleteFY(): Promise<string | null> {
    if (!selectedFY) return null
    const { error } = await deletePlan(selectedFY.id).catch(() => ({ error: 'Network error — try again' }))
    if (error) return error
    // The bottom nav links to the remembered year: forget it if it is the one deleted.
    if (localStorage.getItem('haku_fy') === selectedFY.label) {
      localStorage.removeItem('haku_fy')
      window.dispatchEvent(new Event('haku_fy_change'))
    }
    router.replace('/plan')
    return null
  }

  function switchFY(fy: FiscalYear) {
    startSwitch(() => {
      setPickerFY(fy)
      router.replace(`/plan?fy=${encodeURIComponent(fy.label)}`)
    })
  }

  const totalBudget = selectedFY?.total_budget_inr ?? 0

  return (
    <div style={{ minHeight: '100dvh' }}>
      <PlanTab
        fiscalYears={fiscalYears}
        selectedFY={selectedFY}
        pickerFY={pickerFY}
        allocations={allocations}
        loading={loading}
        totalBudget={totalBudget}
        activity={activity}
        fyHasTrades={fyHasTrades}
        onSwitchFY={switchFY}
        onNewPlan={() => setShowNewPlan(true)}
        onDeleteFY={deleteFY}
      />

      {/* New Plan Sheet */}
      {showNewPlan && (
        <NewPlanSheet
          existingFYs={fiscalYears}
          onClose={() => setShowNewPlan(false)}
          onCreate={(fy) => { setShowNewPlan(false); switchFY(fy) }}
        />
      )}
    </div>
  )
}

// ── Plan Tab ──────────────────────────────────────────────────────────────────

function PlanTab({
  fiscalYears, selectedFY, pickerFY, allocations, loading, totalBudget, activity, fyHasTrades,
  onSwitchFY, onNewPlan, onDeleteFY,
}: {
  fiscalYears: FiscalYear[]
  selectedFY: FiscalYear | null
  /** The FY just picked, while its figures are still loading. */
  pickerFY: FiscalYear | null
  allocations: StockAllocation[]
  loading: boolean
  totalBudget: number
  activity: Record<string, RowActivity>
  fyHasTrades: boolean
  onSwitchFY: (fy: FiscalYear) => void
  onNewPlan: () => void
  onDeleteFY: () => Promise<string | null>
}) {
  /** The FY the Plan sheet was opened on, so it never carries over to another year (as after a delete). */
  const [planSheetFor, setPlanSheetFor] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const editingAlloc = allocations.find(a => a.id === editingId) ?? null
  const [showAdd, setShowAdd] = useState(false)
  /** The sleeve the Add sheet opens on (from tapping its Unassigned line); none for the Add to Plan row. */
  const [addStart, setAddStart] = useState<Sleeve | undefined>(undefined)
  const [confirmClear, setConfirmClear] = useState(false)
  /** The sleeve whose gap sheet is open. */
  const [gapFor, setGapFor] = useState<Sleeve | null>(null)
  const [copying, setCopying] = useState(false)
  const [clearError, setClearError] = useState<string | null>(null)
  const [copyError, setCopyError] = useState<string | null>(null)
  const confirmingClear = confirmClear && !fyHasTrades
  const sortedFYs = [...fiscalYears].sort((a, b) => new Date(a.start_date).getTime() - new Date(b.start_date).getTime())
  const currentFYIdx = sortedFYs.findIndex(fy => fy.id === selectedFY?.id)
  const prevFY = currentFYIdx > 0 ? sortedFYs[currentFYIdx - 1] : null

  const carryover = selectedFY?.carryover_inr ?? 0
  const effectiveBudget = totalBudget + carryover

  // A sleeve's rows, largest first; a row's % is of its sleeve (lib/sleeves.ts).
  const rowsOf = (sleeve: Sleeve) => allocations
    .filter(a => allocSleeve(a.kind) === sleeve)
    .sort((a, b) => b.allocation_pct - a.allocation_pct || a.symbol.localeCompare(b.symbol))
  const rowsTotal = (sleeve: Sleeve) => sleeveRowsTotal(allocations, sleeve)
  const sleeveAmount = (sleeve: Sleeve) => sleeveBudget(selectedFY, sleeve)
  const hasPPF = allocations.some(a => a.kind === 'ppf')
  /** Gold instruments not in the plan yet: with none left, nothing can be added under Gold. */
  const goldFree = GOLD_INSTRUMENTS.filter(i => !allocations.some(a => a.kind === 'gold' && a.symbol === GOLD_SYMBOL[i]))
  const gapOf = (sleeve: Sleeve) => sleevePct(selectedFY, sleeve) > 0 ? remainderLine(rowsTotal(sleeve), sleeveAmount(sleeve)) : null
  const canAddTo = (sleeve: Sleeve) => sleeve !== 'gold' || goldFree.length > 0
  const openAdd = (sleeve?: Sleeve) => { setAddStart(sleeve); setShowAdd(true) }

  /** What tapping a sleeve's gap line does: pick a row to take it, or add one; nothing when neither is possible. */
  function gapTap(sleeve: Sleeve, over: boolean): (() => void) | undefined {
    const canAbsorb = rowsOf(sleeve).some(r => absorbPct(r.allocation_pct, rowsTotal(sleeve)) !== null)
    if (canAbsorb) return () => setGapFor(sleeve)
    return !over && canAddTo(sleeve) ? () => openAdd(sleeve) : undefined
  }
  const openGap = gapFor ? gapOf(gapFor) : null

  /**
   * Every change to the pool or to a row's share is one `savePlan` (one database transaction: all or none). Returns the
   * reason it was refused, to show in the sheet that asked, or null once saved.
   */
  async function save(change: { pool?: PlanSave; updates?: PlanChanges['updates']; adds?: PlanChanges['adds'] }): Promise<string | null> {
    if (!selectedFY) return null
    const res = await savePlan(planChanges(selectedFY, change))
    return res.error
  }

  async function savePool(pool: PlanSave): Promise<string | null> {
    const err = await save({ pool })
    if (!err) setPlanSheetFor(null)
    return err
  }

  async function updateAllocPct(alloc: StockAllocation, pct: number): Promise<string | null> {
    return save({ updates: [{ id: alloc.id, pct }] })
  }

  /** The reason a plan write failed, or null. */
  async function write(action: () => Promise<{ error: string | null }>): Promise<string | null> {
    return (await action().catch(() => ({ error: 'Network error — try again' }))).error
  }

  /** Adds a row, stored at once. Returns an error to show in the Add sheet, or null once added. */
  async function addRow(row: PlanChanges['adds'][number]): Promise<string | null> {
    if (allocations.some(r => r.symbol.toUpperCase() === row.symbol.toUpperCase())) return 'Already in the plan'
    const err = await save({ adds: [row] })
    if (!err) setShowAdd(false)
    return err
  }

  async function addStock(symbol: string, category: StockCategory, pct: number, yahooSymbol: string | null): Promise<string | null> {
    const sym = symbol.toUpperCase()
    let exchange = 'NSE'
    if (yahooSymbol) {
      // Overseas: the server confirms the ticker with Yahoo and writes the shared master row first.
      const reg = await registerInstrument(sym, yahooSymbol)
      if (!reg.exchange) return reg.error ?? 'Could not add the instrument'
      exchange = reg.exchange
    }
    return addRow({ symbol: sym, exchange, kind: 'stock', category, pct })
  }

  /** The PPF row: one per FY, symbol `PPF`, a share of the Debt sleeve. */
  async function addPPF(pct: number): Promise<string | null> {
    return addRow({ symbol: PPF_SYMBOL, exchange: 'PPF', kind: 'ppf', category: '', pct })
  }

  /** A debt / arbitrage fund row: symbol is the AMFI scheme code, a share of the Debt sleeve. */
  async function addFund(scheme: MfSchemeResult, pct: number): Promise<string | null> {
    return addRow({ symbol: scheme.code, exchange: 'AMFI', kind: 'mf', category: '', pct })
  }

  /** A gold row: symbol is `SGB` or `GOLDCASE` (listed on NSE), a share of the Gold sleeve. */
  async function addGold(instrument: GoldInstrument, pct: number): Promise<string | null> {
    return addRow({ symbol: GOLD_SYMBOL[instrument], exchange: instrument === 'etf' ? 'NSE' : 'GOLD', kind: 'gold', category: '', pct })
  }

  async function clearAllStocks() {
    if (!selectedFY) return
    setClearError(null)
    const err = await write(() => clearPlanRows(selectedFY.id))
    if (err) setClearError(err)
    else setConfirmClear(false)
  }

  async function copyFromPrevFY() {
    if (!selectedFY || !prevFY) return
    setCopying(true)
    setCopyError(null)
    setCopyError(await write(() => copyAllocations(prevFY.id, selectedFY.id)))
    setCopying(false)
  }

  /** The text Export Plan shares: each sleeve, then its rows. */
  function planText(): string {
    const l = (n: number) => `${(n / 100000).toFixed(1)}L`
    const lines: string[] = []
    for (const sleeve of SLEEVES) {
      const rows = rowsOf(sleeve)
      const pct = sleevePct(selectedFY, sleeve)
      if (!rows.length && pct === 0) continue
      lines.push(`${SLEEVE_LABEL[sleeve].toUpperCase().padEnd(10)} ${String(pct).padStart(3)}%   ${l(sleeveAmount(sleeve))}`)
      for (const a of rows) {
        lines.push(`  ${a.symbol.padEnd(8)} ${formatShare(a.allocation_pct).padStart(3)}%   ${l(rowBudget(a.allocation_pct, sleeveAmount(sleeve)))}`)
      }
    }
    return [
      `${selectedFY?.label ?? 'Portfolio'}`,
      '─'.repeat(28),
      ...lines,
      '─'.repeat(28),
      `${'Plan'.padEnd(10)}      ${l(effectiveBudget)}`,
    ].join('\n')
  }

  const editingSleeve = editingAlloc ? allocSleeve(editingAlloc.kind) : 'equity'

  const headerControls = (
    <div className="flex items-center gap-2">
      <FYPicker fiscalYears={fiscalYears} selectedFY={pickerFY} onSelect={onSwitchFY} onNew={onNewPlan} />
      <UserMenu />
    </div>
  )

  return (
    <div style={{ paddingBottom: 'calc(env(safe-area-inset-bottom,0px) + 88px)' }}>
      {/* Header */}
      <div
        className="sticky top-0 z-10 backdrop-blur-xl"
        style={{
          background: 'var(--bg-nav)',
          paddingTop: 'max(env(safe-area-inset-top,0px), 16px)',
        }}>
        <div className="flex items-center justify-between px-4 pb-3">
          <h1 className="text-display font-bold">Plan</h1>
          {headerControls}
        </div>
      </div>

      {fiscalYears.length === 0 && (
        <div className="px-4 py-4" style={{ borderColor: 'var(--border)' }}>
          <p className="text-body font-semibold mb-1" style={{ color: 'var(--text-primary)' }}>
            Welcome to Haku
          </p>
          <p className="text-subheadline mb-3" style={{ color: 'var(--text-muted)' }}>
            Start by creating your annual investment plan.
          </p>
          <button
            onClick={onNewPlan}
            className="text-body font-semibold text-accent">
            Create Plan →
          </button>
        </div>
      )}

      {selectedFY ? (
        <>
          {/* Plan line: the pool in one line. The middle says what it is made of; Edit, at the trailing end, is the cue and
              the whole line is the target. It opens the Plan sheet (budget and split). */}
          <div className="pt-2">
            <button onClick={() => setPlanSheetFor(selectedFY.id)}
              className="w-full grid px-4 tap-row text-left" style={{ gridTemplateColumns: 'auto 1fr auto auto', columnGap: 12, minHeight: 56, alignItems: 'baseline', alignContent: 'center' }}>
              <span className="text-title-1 font-bold">Plan</span>
              <span className="text-body tabnum truncate" style={{ color: 'var(--text-2)' }}>
                {carryover !== 0 && prevFY && (
                  <><Num amount={totalBudget} /> + carryover <Num amount={carryover} /></>
                )}
              </span>
              <span className="text-title-1 font-bold tabnum"><Num amount={effectiveBudget} /></span>
              <span className="text-headline font-semibold text-accent">Edit</span>
            </button>
          </div>

          {loading ? (
            <div className="flex justify-center py-12">
              <LoadingSpinner />
            </div>
          ) : (
            <div>
              {/* Column heads — the same grid as every line below */}
              <div className="grid px-4 pt-3" style={{ gridTemplateColumns: PLAN_COLS }}>
                <span />
                <span className="label-field text-center">Share</span>
                <span className="label-field text-right">Invested</span>
                <span className="label-field text-right" style={{ paddingRight: 20 }}>Left</span>
              </div>
              {SLEEVES.map(sleeve => {
                const rows = rowsOf(sleeve)
                const amount = sleeveAmount(sleeve)
                const pct = sleevePct(selectedFY, sleeve)
                const remainder = gapOf(sleeve)
                const invested = rows.reduce((sum, a) => sum + (activity[a.symbol]?.held ?? 0), 0)
                const left = rows.reduce((sum, a) => sum + rowLeft(rowBudget(a.allocation_pct, amount), activity[a.symbol] ?? NO_ACTIVITY), 0)
                return (
                  <SleeveSection
                    key={sleeve}
                    sleeve={sleeve}
                    pct={pct}
                    invested={invested}
                    left={left}
                    hasRows={rows.length > 0}
                    gapLine={remainder && <RemainderRow line={remainder} onTap={gapTap(sleeve, remainder.kind === 'over')} />}>
                    {rows.map(alloc => (
                      <PlanRow
                        key={alloc.id}
                        alloc={alloc}
                        budget={rowBudget(alloc.allocation_pct, amount)}
                        activity={activity[alloc.symbol] ?? NO_ACTIVITY}
                        onEdit={() => setEditingId(alloc.id)}
                      />
                    ))}
                  </SleeveSection>
                )
              })}
              {(() => {
                const poolRemainder = remainderLine(SLEEVES.reduce((sum, sl) => sum + sleevePct(selectedFY, sl), 0), effectiveBudget)
                return poolRemainder ? <div className="pt-2"><RemainderRow line={poolRemainder} /></div> : null
              })()}

              {/* Add row */}
              {!confirmingClear && (
                <button onClick={() => { setAddStart(undefined); setShowAdd(true) }}
                  className="w-full flex items-center gap-3 px-4 py-3.5 tap-row mt-5">
                  <div className="w-6 h-6 rounded-full bg-positive flex items-center justify-center flex-shrink-0">
                    <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="white" strokeWidth="2.5" strokeLinecap="round">
                      <path d="M12 4v16m8-8H4"/>
                    </svg>
                  </div>
                  <span className="text-body text-accent">Add to Plan</span>
                </button>
              )}

              {/* Footer rows — Export + Clear All */}
              {allocations.length > 0 && (
                <div className="mt-4">
                  <button
                    onClick={async () => {
                      const text = planText()
                      if (navigator.share) {
                        await navigator.share({ title: `${selectedFY?.label ?? 'Portfolio'} Allocation`, text })
                      } else {
                        await navigator.clipboard.writeText(text)
                      }
                    }}
                    className="w-full text-left px-4 py-4 text-body text-accent tap-row">
                    Export Plan
                  </button>
                  {fyHasTrades ? null : !confirmingClear ? (
                    <button onClick={() => setConfirmClear(true)}
                      className="w-full text-left px-4 py-4 text-body text-negative tap-row">
                      Clear All
                    </button>
                  ) : (
                    <ConfirmButtons
                      className="px-4 py-3"
                      cancelLabel="Cancel" confirmLabel="Remove all?"
                      onCancel={() => { setConfirmClear(false); setClearError(null) }} onConfirm={clearAllStocks}
                      variant="negative"
                    />
                  )}
                  {clearError && <p role="alert" className="px-4 py-2 text-body text-negative">{clearError}</p>}
                </div>
              )}

              {allocations.length === 0 && !showAdd && prevFY && (
                <div className="px-4 pt-4 space-y-2">
                  <button onClick={copyFromPrevFY} disabled={copying}
                    className="w-full py-3 rounded-2xl text-body font-semibold disabled:opacity-40"
                    style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}>
                    {copying ? 'Copying…' : `Copy plan from ${prevFY.label}`}
                  </button>
                  {copyError && <p role="alert" className="text-body text-negative">{copyError}</p>}
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="text-center py-20 px-6" style={{ color: 'var(--text-muted)' }}>
          <p className="text-headline font-medium mb-2">No plan yet</p>
          <p className="text-body mb-4">Create a plan to start allocating your investments for the year.</p>
        </div>
      )}

      {gapFor && openGap && (
        <GapSheet
          sleeve={gapFor}
          gap={openGap}
          totalPct={rowsTotal(gapFor)}
          rows={rowsOf(gapFor)}
          amount={sleeveAmount(gapFor)}
          activity={activity}
          onClose={() => setGapFor(null)}
          onSave={async (id, pct) => { const err = await save({ updates: [{ id, pct }] }); if (!err) setGapFor(null); return err }}
          onAdd={openGap.kind === 'unassigned' && canAddTo(gapFor) ? () => { const sleeve = gapFor; setGapFor(null); openAdd(sleeve) } : undefined}
        />
      )}

      {showAdd && selectedFY && (
        <AddToPlanSheet
          start={addStart}
          hasPPF={hasPPF}
          fundCodes={new Set(allocations.filter(a => a.kind === 'mf').map(a => a.symbol))}
          equityTotal={rowsTotal('equity')}
          equityAmount={sleeveAmount('equity')}
          debtTotal={rowsTotal('debt')}
          debtAmount={sleeveAmount('debt')}
          goldSymbols={new Set(allocations.filter(a => a.kind === 'gold').map(a => a.symbol))}
          goldTotal={rowsTotal('gold')}
          goldAmount={sleeveAmount('gold')}
          activity={activity}
          onClose={() => setShowAdd(false)}
          onAddStock={addStock}
          onAddPPF={addPPF}
          onAddFund={addFund}
          onAddGold={addGold}
        />
      )}

      {selectedFY && planSheetFor === selectedFY.id && (
        <PlanSheet
          fy={selectedFY}
          fyHasTrades={fyHasTrades}
          prevFYLabel={prevFY?.label}
          onClose={() => setPlanSheetFor(null)}
          onSave={savePool}
          onDelete={async () => { const err = await onDeleteFY(); if (!err) setPlanSheetFor(null); return err }}
        />
      )}

      {editingAlloc && (
        <StockEditSheet
          alloc={editingAlloc}
          sleeve={editingSleeve}
          totalBudget={sleeveAmount(editingSleeve)}
          totalPct={rowsTotal(editingSleeve)}
          activity={activity[editingAlloc.symbol] ?? NO_ACTIVITY}
          onClose={() => setEditingId(null)}
          onSave={async pct => { const err = await updateAllocPct(editingAlloc, pct); if (!err) setEditingId(null); return err }}
          onCategoryChange={cat => write(() => updatePlanRowCategory(editingAlloc.id, cat))}
          onRemove={async () => { const err = await write(() => removePlanRow(editingAlloc.id)); if (!err) setEditingId(null); return err }}
          onRename={newSym => write(() => renameSymbol(editingAlloc.symbol, newSym))}
        />
      )}
    </div>
  )
}

/** The FY's money out of and into a row, as sheet lines. Sold is shown only when something was sold. */
function activityFigures({ bought, sold }: RowActivity) {
  return [
    ...(sold > 0 ? [{ label: 'Sold', now: { amount: sold } }] : []),
    { label: 'Bought', now: { amount: bought } },
  ]
}

// ── Stock edit sheet ──────────────────────────────────────────────────────────

function StockEditSheet({ alloc, sleeve, totalBudget, totalPct, activity, onClose, onSave, onCategoryChange, onRemove, onRename }: {
  alloc: StockAllocation
  /** The sleeve the row sits in: its amount is `totalBudget`, and `totalPct` is the sum of its rows' %. */
  sleeve: Sleeve
  totalBudget: number
  totalPct: number
  /** The row's buys and sells this FY. */
  activity: RowActivity
  onClose: () => void
  /** Resolves to the reason a save was refused, or null once saved. */
  onSave: (pct: number) => Promise<string | null>
  /** Each resolves to the reason nothing was written, or null. */
  onCategoryChange: (cat: StockCategory) => Promise<string | null>
  onRemove: () => Promise<string | null>
  onRename: (newSymbol: string) => Promise<string | null>
}) {
  const [pct, setPct] = useState(alloc.allocation_pct)
  const [category, setCategory] = useState(alloc.category)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [newSymbol, setNewSymbol] = useState(alloc.symbol)
  const [renameSaving, setRenameSaving] = useState(false)
  const [confirmRename, setConfirmRename] = useState(false)

  const sliderMax  = round6(Math.min(100, 100 - totalPct + alloc.allocation_pct))
  const matched    = matchPct(activity.held, totalBudget)
  const isMatched  = Math.abs(rowBudget(pct, totalBudget) - activity.held) < 1
  const wasBudget  = (alloc.allocation_pct / 100) * totalBudget
  const nowBudget  = (pct / 100) * totalBudget
  const nowPlanPct = round6(totalPct - alloc.allocation_pct + pct)

  async function handleSave() {
    if (pct <= 0) return
    setSaving(true)
    setError(null)
    const err = await onSave(pct)
    if (err) setError(err)
    setSaving(false)
  }

  async function handleCategory(next: StockCategory) {
    const previous = category
    setCategory(next)
    setError(null)
    const err = await onCategoryChange(next)
    if (err) { setCategory(previous); setError(err) }
  }

  async function handleRemove() {
    setRemoving(true)
    setError(null)
    const err = await onRemove()
    if (err) setError(err)
    setRemoving(false)
  }

  const renameTo = newSymbol.trim().toUpperCase()

  function cancelRename() {
    setRenaming(false)
    setConfirmRename(false)
    setNewSymbol(alloc.symbol)
    setError(null)
  }

  /** Save on the new ticker asks first; only the confirmation renames. */
  function askRename() {
    if (!renameTo || renameTo === alloc.symbol) { cancelRename(); return }
    setError(null)
    setConfirmRename(true)
  }

  async function handleRename() {
    setRenameSaving(true)
    const err = await onRename(renameTo)
    setRenameSaving(false)
    setConfirmRename(false)
    if (err) setError(err)
    else setRenaming(false)
  }

  const subtitle = alloc.kind === 'ppf' ? 'Public Provident Fund'
    : alloc.kind === 'gold' ? GOLD_LABEL[GOLD_INSTRUMENTS.find(i => GOLD_SYMBOL[i] === alloc.symbol) ?? 'sgb']
    : (alloc.name ?? getStockName(alloc.symbol))

  return (
    <KeyboardSheet
      onClose={onClose}
      title={
        <div>
          <p className="truncate">{alloc.kind === 'mf' ? (alloc.name ?? alloc.symbol) : alloc.symbol}</p>
          {alloc.kind !== 'mf' && subtitle && (
            <p className="text-footnote font-normal truncate" style={{ color: 'var(--text-muted)' }}>{subtitle}</p>
          )}
        </div>
      }
      left={<button onClick={onClose} className="text-accent text-headline" style={{ minHeight: 44 }}>Cancel</button>}
      right={<Button variant="secondary" onClick={handleSave} loading={saving} style={{ minHeight: 44 }}>Save</Button>}>

        {/* % stepper → slider → figures */}
        <div className="px-5 pt-5 pb-2 text-center">
          <Stepper value={pct} min={0.1} max={sliderMax} step={0.1} onChange={setPct} suffix="%" />
          <div className="mt-4 px-1">
            <input
              type="range" min={0} max={sliderMax} step={pctStep(sliderMax)}
              value={pct} aria-label="Share"
              onChange={e => setPct(parseFloat(e.target.value))}
              className="w-full accent-accent"
              style={{ height: 4 }}
            />
            <div className="flex justify-between text-footnote mt-1" style={{ color: 'var(--text-faint)' }}>
              <span>0%</span>
              <span>{formatShare(sliderMax)}% max</span>
            </div>
          </div>
          {matched !== null && (
            <div className="flex justify-center pt-3">
              <button onClick={() => setPct(matched)} disabled={isMatched}
                className={`flex items-center justify-center gap-2 rounded-xl text-body font-semibold px-4 tabnum${isMatched ? '' : ' text-accent'}`}
                style={{ minHeight: 44, ...(isMatched
                  ? { background: 'var(--bg-tertiary)', color: 'var(--text-muted)' }
                  : { background: 'rgba(10,132,255,0.12)' }) }}>
                Match Invested <span><Num amount={activity.held} /></span>
              </button>
            </div>
          )}
        </div>
        <PlanFigures withWas rows={[
          { label: 'Planned',   was: { amount: wasBudget }, now: { amount: nowBudget } },
          ...activityFigures(activity),
          { label: 'Left',      was: { amount: rowLeft(wasBudget, activity) }, now: { amount: rowLeft(nowBudget, activity) }, tone: true },
          { label: `${SLEEVE_LABEL[sleeve]} total`, now: { pct: nowPlanPct }, gap: true, tone: true },
        ]} />
        {/* Category picker (stocks only) */}
        {alloc.kind === 'stock' && <div className="flex items-center justify-between px-5 py-4">
          <p className="text-body">Category</p>
          <select
            value={category}
            onChange={e => handleCategory(e.target.value as StockCategory)}
            className="text-body outline-none text-right"
            style={{ background: 'transparent', color: 'var(--text-2)', maxWidth: 200 }}>
            {ALL_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>}

        {/* Rename Ticker */}
        {alloc.kind !== 'stock' || !isNseExchange(alloc.exchange) ? null : confirmRename ? (
          <ConfirmButtons
            className="px-5 py-4"
            message={`Rename ${alloc.symbol} to ${renameTo}?`}
            cancelLabel="Cancel" confirmLabel="Rename"
            onCancel={cancelRename} onConfirm={handleRename}
            variant="primary" loading={renameSaving}
          />
        ) : renaming ? (
          <div className="flex items-center justify-between px-5 py-4">
            <p className="text-body" style={{ color: 'var(--text-2)' }}>New Ticker</p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newSymbol}
                onChange={e => setNewSymbol(e.target.value.toUpperCase())}
                onKeyDown={e => { if (e.key === 'Enter') askRename(); if (e.key === 'Escape') cancelRename() }}
                autoFocus
                className="text-body font-semibold text-right outline-none uppercase"
                style={{ color: 'var(--text-primary)', width: 100, border: '1px solid var(--accent)', borderRadius: 8, padding: '4px 8px', background: 'var(--bg-tertiary)' }}
              />
              <button onClick={askRename}
                disabled={!renameTo || renameTo === alloc.symbol}
                className="text-accent text-subheadline font-semibold disabled:opacity-40"
                style={{ background: 'rgba(10,132,255,0.12)', border: '1px solid rgba(10,132,255,0.20)', borderRadius: 8, padding: '4px 12px', minHeight: 32 }}>
                Save
              </button>
              <button onClick={cancelRename}
                className="text-subheadline" style={{ color: 'var(--text-faint)', padding: '0 4px' }}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => { setNewSymbol(alloc.symbol); setRenaming(true) }}
            className="flex items-center justify-between w-full px-5 py-4"
            style={{ minHeight: 44 }}>
            <p className="text-body" style={{ color: 'var(--text-2)' }}>Rename Ticker</p>
            <span className="text-body text-accent">›</span>
          </button>
        )}

        {/* One line for whichever write in this sheet failed. */}
        {error && <div className="px-5 py-2"><p role="alert" className="text-body text-negative">{error}</p></div>}

        {/* Remove */}
        <div className="px-5 pt-4">
          {confirmRemove ? (
            <ConfirmButtons
              message="Transactions kept"
              cancelLabel="Keep" confirmLabel="Remove"
              onCancel={() => setConfirmRemove(false)} onConfirm={handleRemove}
              variant="negative" loading={removing}
            />
          ) : (
            <button onClick={() => setConfirmRemove(true)}
              className="w-full py-3 rounded-xl text-body font-medium text-negative"
              style={{ background: 'rgba(255,59,48,0.08)', border: '1px solid rgba(255,59,48,0.18)' }}>
              Remove from Plan
            </button>
          )}
        </div>
    </KeyboardSheet>
  )
}

// ── Add to Plan (one sheet; Type: Equity | Debt | Gold) ──────────────────────────────

type AddType = Sleeve

/** Under Debt and Gold: what is added (PPF | Fund, SGB | ETF). Same segmented control as Type. */
function InstrumentControl<T extends string>({ options, value, onChange }: {
  options: { value: T; label: string }[]
  value: T
  onChange: (i: T) => void
}) {
  return (
    <div className="flex items-center justify-between px-5 py-4">
      <p className="text-body" style={{ color: 'var(--text-2)' }}>Instrument</p>
      <div className="flex rounded-xl p-0.5" style={{ background: 'var(--bg-tertiary)' }}>
        {options.map(o => (
          <button key={o.value} onClick={() => onChange(o.value)}
            className="text-body font-semibold rounded-xl px-4"
            style={{
              minHeight: 36,
              background: value === o.value ? 'var(--bg-secondary)' : 'transparent',
              color: value === o.value ? 'var(--text-primary)' : 'var(--text-2)',
            }}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** The Type control, same segmented control as Market. */
function TypeControl({ options, value, onChange }: {
  options: AddType[]
  value: AddType
  onChange: (t: AddType) => void
}) {
  return (
    <div className="flex items-center justify-between px-5 py-4">
      <p className="text-body" style={{ color: 'var(--text-2)' }}>Type</p>
      <div className="flex rounded-xl p-0.5" style={{ background: 'var(--bg-tertiary)' }}>
        {options.map(t => (
          <button key={t} onClick={() => onChange(t)}
            className="text-body font-semibold rounded-xl px-4"
            style={{
              minHeight: 36,
              background: value === t ? 'var(--bg-secondary)' : 'transparent',
              color: value === t ? 'var(--text-primary)' : 'var(--text-2)',
            }}>
            {SLEEVE_LABEL[t]}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * The one Add entry point. Type picks what is added — Equity a stock, Debt the PPF row — and only the body of the
 * sheet changes: it is one component with one shell, so switching Type does not re-open (re-slide) the sheet.
 * A type with nothing left to add is not offered.
 */
function AddToPlanSheet({ start, hasPPF, fundCodes, equityTotal, equityAmount, debtTotal, debtAmount, goldSymbols, goldTotal, goldAmount, activity, onClose, onAddStock, onAddPPF, onAddFund, onAddGold }: {
  /** The sleeve to open on, with its free share as the starting %; none opens on Equity at 10%. */
  start?: Sleeve
  hasPPF: boolean
  /** AMFI scheme codes already in this FY's plan. */
  fundCodes: Set<string>
  /** Sum of the Equity rows' % (of the sleeve), and the sleeve's amount. */
  equityTotal: number
  equityAmount: number
  /** The same for Debt. */
  debtTotal: number
  debtAmount: number
  /** Gold rows already in this FY's plan (`GOLD_SYMBOL`), and the Gold sleeve's total % and amount. */
  goldSymbols: Set<string>
  goldTotal: number
  goldAmount: number
  activity: Record<string, RowActivity>
  onClose: () => void
  /** Resolves to an error message to show here, or null once added. `yahooSymbol` is set for an overseas instrument. */
  onAddStock: (symbol: string, category: StockCategory, pct: number, yahooSymbol: string | null) => Promise<string | null>
  onAddPPF: (pct: number) => Promise<string | null>
  onAddFund: (scheme: MfSchemeResult, pct: number) => Promise<string | null>
  onAddGold: (instrument: GoldInstrument, pct: number) => Promise<string | null>
}) {
  const goldFree = GOLD_INSTRUMENTS.filter(i => !goldSymbols.has(GOLD_SYMBOL[i]))
  const types: AddType[] = goldFree.length > 0 ? ['equity', 'debt', 'gold'] : ['equity', 'debt']
  const [type, setType]         = useState<AddType>(start && types.includes(start) ? start : 'equity')
  const [switched, setSwitched] = useState(false)   // the symbol field only grabs focus when the sheet opens, not on a Type switch
  const isDebt = type === 'debt'
  const isGold = type === 'gold'

  // Equity: a stock
  const [symbol, setSymbol]     = useState('')
  const [pct, setPct]           = useState(start === 'equity' ? Math.max(0, round6(Math.min(100, 100 - equityTotal))) || 0.1 : 10)
  const [category, setCategory] = useState<StockCategory>('Cap-Light Infra')
  const [market, setMarket]     = useState<'IND' | 'Other'>('IND')
  const [yahoo, setYahoo]       = useState('')
  const [lookup, setLookup]     = useState<
    { status: 'idle' } | { status: 'loading' } | { status: 'ok'; instrument: InstrumentLookup } | { status: 'error'; error: string }
  >({ status: 'idle' })
  // Debt: the PPF row, or a fund (PPF is offered only while there is no PPF row)
  const [instrument, setInstrument] = useState<'ppf' | 'fund'>(hasPPF ? 'fund' : 'ppf')
  const [fund, setFund]         = useState<MfSchemeResult | null>(null)
  const isFund = isDebt && (hasPPF || instrument === 'fund')
  const debtMax = round6(Math.min(100, Math.max(0, 100 - debtTotal)))
  const [ppfPct, setPPFPct]     = useState(start === 'debt' ? debtMax : Math.min(10, debtMax))
  // Gold: an SGB or an ETF row, whichever is not in the plan yet
  const [goldInstrument, setGoldInstrument] = useState<GoldInstrument>(goldFree[0] ?? 'sgb')
  const goldMax = round6(Math.min(100, Math.max(0, 100 - goldTotal)))
  const [goldPct, setGoldPct]   = useState(start === 'gold' ? goldMax : Math.min(10, goldMax))

  const [saving, setSaving]     = useState(false)
  const [addError, setAddError] = useState<string | null>(null)
  const overseas = market === 'Other'

  // Quote-checks the typed Yahoo symbol once typing pauses; a stale answer is dropped.
  useEffect(() => {
    if (type !== 'equity' || !overseas) return
    const ys = yahoo.trim()
    if (!ys) { setLookup({ status: 'idle' }); return }
    setLookup({ status: 'loading' })
    let stale = false
    const timer = setTimeout(async () => {
      const r = await lookupInstrument(ys)
      if (stale) return
      setLookup(r.instrument ? { status: 'ok', instrument: r.instrument } : { status: 'error', error: r.error ?? 'No quote found' })
    }, 600)
    return () => { stale = true; clearTimeout(timer) }
  }, [type, overseas, yahoo])

  // An overseas symbol is the Yahoo ticker's base (VUAA.L -> VUAA), so it is typed once.
  const shownSymbol = overseas ? yahoo.trim().toUpperCase().split('.')[0] : symbol
  const equityMax = round6(Math.min(100, 100 - equityTotal))

  // The % control (stepper + slider) and its figures are shared; they read whichever type is showing.
  const sliderMax = isGold ? goldMax : isDebt ? debtMax : equityMax
  const value     = isGold ? goldPct : isDebt ? ppfPct : pct
  const setValue  = isGold ? setGoldPct : isDebt ? setPPFPct : setPct
  const step      = pctStep(sliderMax)
  const budget    = rowBudget(value, isGold ? goldAmount : isDebt ? debtAmount : equityAmount)
  const addKey    = isGold ? GOLD_SYMBOL[goldInstrument] : isFund ? fund?.code ?? '' : isDebt ? PPF_SYMBOL : shownSymbol
  const addActivity = activity[addKey] ?? NO_ACTIVITY
  const nowTotal  = round6((isGold ? goldTotal : isDebt ? debtTotal : equityTotal) + value)
  const canAdd    = isGold ? value > 0
    : isFund ? (!!fund && value > 0) : isDebt ? value > 0 : (!!shownSymbol && pct > 0 && (!overseas || lookup.status === 'ok'))

  async function handleAdd() {
    if (!canAdd) return
    setSaving(true)
    setAddError(null)
    const error = isGold
      ? await onAddGold(goldInstrument, goldPct)
      : isFund
      ? await onAddFund(fund!, ppfPct)
      : isDebt
      ? await onAddPPF(ppfPct)
      : await onAddStock(shownSymbol, category, pct, overseas ? yahoo.trim().toUpperCase() : null)
    if (error) setAddError(error)
    setSaving(false)
  }

  const title = isGold ? GOLD_SYMBOL[goldInstrument] : isFund ? (fund ? fundDisplayName(fund.name) : 'Add Fund') : isDebt ? 'PPF' : (shownSymbol || 'Add Stock')
  return (
    <KeyboardSheet
      onClose={onClose}
      title={title}
      left={<button onClick={onClose} className="text-accent text-headline" style={{ minHeight: 44 }}>Cancel</button>}
      right={<Button variant="secondary" onClick={handleAdd} loading={saving} disabled={!canAdd} style={{ minHeight: 44 }}>Add</Button>}>

        {types.length > 1 && (
          <TypeControl options={types} value={type} onChange={t => { setType(t); setSwitched(true); setAddError(null) }} />
        )}

        {isDebt && !hasPPF && (
          <InstrumentControl
            options={[{ value: 'ppf', label: 'PPF' }, { value: 'fund', label: 'Fund' }]}
            value={instrument} onChange={i => { setInstrument(i); setAddError(null) }} />
        )}

        {isGold && goldFree.length > 1 && (
          <InstrumentControl
            options={goldFree.map(i => ({ value: i, label: GOLD_SYMBOL[i] }))}
            value={goldInstrument} onChange={i => { setGoldInstrument(i); setAddError(null) }} />
        )}

        {isFund && (fund ? (
          <div className="flex items-center justify-between gap-3 px-5 py-4">
            <p className="text-body" style={{ color: 'var(--text-2)' }}>Fund</p>
            <div className="flex items-center gap-3 min-w-0">
              <p className="text-body font-semibold truncate">{fundDisplayName(fund.name)}</p>
              <button type="button" onClick={() => setFund(null)} className="text-subheadline flex-shrink-0 text-accent" style={{ minHeight: 44 }}>Change</button>
            </div>
          </div>
        ) : (
          <FundPicker inPlan={fundCodes} onPick={s => { setFund(s); setAddError(null) }} />
        ))}

        {type === 'equity' && (
          <>
            {/* Symbol input (IND only: an overseas symbol comes from its Yahoo ticker) */}
            {!overseas && <div className="flex items-center justify-between px-5 py-4">
              <p className="text-body" style={{ color: 'var(--text-2)' }}>Symbol</p>
              <input
                placeholder="INFY"
                value={symbol}
                onChange={e => {
                  const s = e.target.value.toUpperCase()
                  setSymbol(s)
                  if (DEFAULT_CATEGORY[s]) setCategory(DEFAULT_CATEGORY[s])
                }}
                className="text-body font-semibold text-right outline-none uppercase placeholder:font-normal placeholder:normal-case bg-transparent"
                style={{ color: 'var(--text-primary)', width: 120 }}
                autoFocus={!switched}
              />
            </div>}

            {/* Market: an Indian listing is resolved automatically; anything else needs its Yahoo symbol */}
            <div className="flex items-center justify-between px-5 py-4">
              <p className="text-body" style={{ color: 'var(--text-2)' }}>Market</p>
              <div className="flex rounded-xl p-0.5" style={{ background: 'var(--bg-tertiary)' }}>
                {(['IND', 'Other'] as const).map(m => (
                  <button key={m} onClick={() => { setMarket(m); setAddError(null) }}
                    className="text-body font-semibold rounded-xl px-4"
                    style={{
                      minHeight: 36,
                      background: market === m ? 'var(--bg-secondary)' : 'transparent',
                      color: market === m ? 'var(--text-primary)' : 'var(--text-2)',
                    }}>
                    {m}
                  </button>
                ))}
              </div>
            </div>

            {overseas && (
              <>
                <div className="flex items-center justify-between px-5 py-4">
                  <p className="text-body" style={{ color: 'var(--text-2)' }}>Yahoo symbol</p>
                  <input
                    placeholder="VUAA.L"
                    value={yahoo}
                    onChange={e => {
                      const y = e.target.value.toUpperCase()
                      setYahoo(y)
                      setAddError(null)
                      const base = y.split('.')[0]
                      if (DEFAULT_CATEGORY[base]) setCategory(DEFAULT_CATEGORY[base])
                    }}
                    className={`text-body font-semibold text-right outline-none uppercase placeholder:font-normal bg-transparent${lookup.status === 'error' ? ' text-negative' : ''}`}
                    style={{ color: lookup.status === 'error' ? undefined : 'var(--text-primary)', width: 140 }}
                  />
                </div>
                {lookup.status === 'loading' && (
                  <div className="px-5 py-3"><p className="text-body" style={{ color: 'var(--text-2)' }}>Checking</p></div>
                )}
                {lookup.status === 'error' && (
                  <div className="px-5 py-3"><p className="text-body text-negative">{lookup.error}</p></div>
                )}
                {lookup.status === 'ok' && (
                  <div className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="text-headline font-semibold truncate">{lookup.instrument.name || lookup.instrument.yahooSymbol}</p>
                      <p className="text-subheadline" style={{ color: 'var(--text-2)' }}>{lookup.instrument.exchange}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-headline font-semibold tabnum">{formatUsd(lookup.instrument.price)}</p>
                      <p className="text-subheadline" style={{ color: 'var(--text-2)' }}>{lookup.instrument.currency}</p>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* % stepper + slider + figures */}
        {(!isFund || fund) && <div className="px-5 pt-5 pb-2 text-center">
          <Stepper value={value} min={0.1} max={sliderMax} step={0.1} onChange={setValue} suffix="%" />
          <div className="mt-4 px-1">
            <input
              type="range" min={0} max={sliderMax} step={step}
              value={value}
              onChange={e => setValue(parseFloat(e.target.value))}
              className="w-full accent-accent"
              style={{ height: 4 }}
            />
            <div className="flex justify-between text-footnote mt-1" style={{ color: 'var(--text-faint)' }}>
              <span>0%</span>
              <span>{formatShare(sliderMax)}% max</span>
            </div>
          </div>
        </div>}
        {(!isFund || fund) && <PlanFigures rows={[
          { label: 'Planned',   now: { amount: budget } },
          ...activityFigures(addActivity),
          { label: 'Left',      now: { amount: rowLeft(budget, addActivity) }, tone: true },
          { label: `${SLEEVE_LABEL[type]} total`, now: { pct: nowTotal }, gap: true, tone: true },
        ]} />}

        {/* Category picker (a stock has one; PPF does not) */}
        {type === 'equity' && <div className="flex items-center justify-between px-5 py-4">
          <p className="text-body" style={{ color: 'var(--text-2)' }}>Category</p>
          <select
            value={category}
            onChange={e => setCategory(e.target.value as StockCategory)}
            className="text-body outline-none text-right"
            style={{ background: 'transparent', color: 'var(--text-2)', maxWidth: 200 }}>
            {ALL_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>}

        {addError && <div className="px-5 py-3"><p className="text-body text-negative">{addError}</p></div>}
    </KeyboardSheet>
  )
}

// ── New Plan Sheet ────────────────────────────────────────────────────────────

function NewPlanSheet({ existingFYs, onClose, onCreate }: {
  existingFYs: FiscalYear[]
  onClose: () => void
  onCreate: (fy: FiscalYear) => void
}) {
  const currentYear = new Date().getFullYear()
  const yearRange = [currentYear - 1, currentYear, currentYear + 1, currentYear + 2, currentYear + 3]
  const existingLabels = new Set(existingFYs.map(f => f.label))

  const [selectedYear, setSelectedYear] = useState<number | null>(() => {
    return yearRange.find(y => !existingLabels.has(fyName(y))) ?? null
  })
  const [budget, setBudget]             = useState('')
  const [copyStocks, setCopyStocks]     = useState(true)
  const [creating, setCreating]         = useState(false)
  const [error, setError]               = useState('')
  const [sourceFY, setSourceFY]         = useState<FiscalYear | null>(null)
  const [sourceAllocs, setSourceAllocs] = useState<StockAllocation[]>([])

  const label = selectedYear ? fyName(selectedYear) : ''

  // When the user picks a year, find the chronologically prior FY and fetch its allocations
  useEffect(() => {
    if (!selectedYear) return
    const newStart = new Date(`${selectedYear}-04-01`)
    const sorted = [...existingFYs]
      .filter(fy => new Date(fy.start_date) < newStart)
      .sort((a, b) => new Date(b.start_date).getTime() - new Date(a.start_date).getTime())
    const prior = sorted[0] ?? null
    setSourceFY(prior)
    setSourceAllocs([])

    if (!prior) return

    const sb = getSupabaseBrowser()
    sb.from('stock_allocations').select('id, fy_id, symbol, exchange, kind, allocation_pct, category').eq('fy_id', prior.id)
      .then(({ data }) => { if (data?.length) setSourceAllocs(data) })
  }, [selectedYear, existingFYs])

  async function create() {
    if (!selectedYear) { setError('Select a fiscal year'); return }
    if (!budget || parseFloat(budget) <= 0) { setError('Enter a valid budget'); return }
    if (existingLabels.has(label)) { setError(`${label} already exists`); return }

    setCreating(true)
    setError('')
    const res = await createPlan({
      year: selectedYear,
      budget: parseFloat(budget),
      copyFromId: copyStocks && sourceAllocs.length > 0 && sourceFY ? sourceFY.id : null,
    }).catch(() => ({ fy: null, error: 'Network error — try again' }))
    setCreating(false)
    if (res.fy) onCreate(res.fy)
    else setError(res.error)
  }

  return (
    <BottomSheet onClose={onClose} className="overflow-hidden">
      <SheetHeader
        title="New Plan"
        left={<button onClick={onClose} className="text-accent text-headline" style={{ minHeight: 44 }}>Cancel</button>}
        right={<Button variant="secondary" onClick={create} loading={creating} style={{ minHeight: 44 }}>Create</Button>}
      />

        <div className="px-5 pt-4 space-y-4">
          {error && (
            <p className="text-negative text-body text-center">{error}</p>
          )}

          <div>
            <p className="text-subheadline mb-2" style={{ color: 'var(--text-muted)' }}>Fiscal Year</p>
            <div className="flex gap-2 flex-wrap">
              {yearRange.map(yr => {
                const taken = existingLabels.has(fyName(yr))
                const active = selectedYear === yr
                return (
                  <button key={yr} type="button"
                    onClick={() => !taken && setSelectedYear(yr)}
                    disabled={taken}
                    className="px-4 py-2.5 rounded-xl text-body font-semibold transition-colors disabled:opacity-35"
                    style={active
                      ? { background: 'var(--text-primary)', color: 'var(--bg-primary)' }
                      : { background: 'var(--bg-tertiary)', color: 'var(--text-2)', border: '1px solid var(--border)' }}>
                    FY{yr}
                  </button>
                )
              })}
            </div>
            {selectedYear && (
              <p className="text-subheadline mt-1.5" style={{ color: 'var(--text-faint)' }}>
                Apr {selectedYear} – Mar {selectedYear + 1}
              </p>
            )}
          </div>

          <LabeledInput
            label="Total budget"
            value={budget}
            onChange={setBudget}
            placeholder="2400000"
          />

          {sourceAllocs.length > 0 && (
            <label className="flex items-center gap-3 cursor-pointer">
              <input type="checkbox" checked={copyStocks}
                onChange={e => setCopyStocks(e.target.checked)}
                className="w-5 h-5 rounded accent-accent" />
              <div>
                <p className="text-body">Copy {sourceAllocs.length} rows from {sourceFY?.label}</p>
                <p className="text-subheadline" style={{ color: 'var(--text-muted)' }}>
                  Allocation %s and categories are copied
                </p>
              </div>
            </label>
          )}
        </div>
    </BottomSheet>
  )
}
