'use client'
import { useState } from 'react'
import { Num } from '@/components/Num'
import { PctStepper } from '@/components/PctStepper'
import { ConfirmButtons } from '@/components/ConfirmButtons'
import { RowSymbol } from '@/components/StockListRow'
import { draftSleeveTotal, type PlanDraft } from '@/lib/plan-draft'
import { SLEEVES, SLEEVE_LABEL, allocSleeve, fyPool, remainderLine, rowBudget, round1, type Sleeve } from '@/lib/sleeves'
import type { FiscalYear, StockAllocation } from '@/lib/types'
import { RemainderRow } from './PlanRow'

/**
 * Plan in Edit mode: the one place every figure of the plan is set. A budget field, then each sleeve's split and its
 * rows' shares as `− % +` steppers, with what is left unassigned and the plan total as they change. It edits a draft
 * (`PlanDraft`); nothing is stored until Done. Added rows can be taken out again here, before they are saved.
 */
export function PlanEditView({ fy, prevFYLabel, fyHasTxns, draft, rows, error, onDraft, onAdd, onRemoveAdded, onDeleteFY }: {
  fy: FiscalYear
  prevFYLabel?: string
  fyHasTxns: boolean
  draft: PlanDraft
  /** The draft's rows: saved rows with draft shares, then added rows. */
  rows: StockAllocation[]
  error: string | null
  onDraft: (next: PlanDraft) => void
  onAdd: () => void
  onRemoveAdded: (tempId: string) => void
  onDeleteFY: () => void
}) {
  const [budgetText, setBudgetText] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const carryover = fy.unallocated_carryover_inr ?? 0
  const pool = fyPool({ total_budget_inr: draft.budget, unallocated_carryover_inr: carryover })
  const planTotal = round1(SLEEVES.reduce((s, sl) => s + draft.sleeves[sl], 0))
  const setSleeve = (sl: Sleeve, v: number) => onDraft({ ...draft, sleeves: { ...draft.sleeves, [sl]: v } })
  const isAdded = (id: string) => draft.added.some(a => a.tempId === id)
  const setRow = (r: StockAllocation, v: number) => isAdded(r.id)
    ? onDraft({ ...draft, added: draft.added.map(a => a.tempId === r.id ? { ...a, pct: v } : a) })
    : onDraft({ ...draft, rows: { ...draft.rows, [r.id]: v } })

  return (
    <div>
      {error && <div className="px-4 pt-1 pb-2"><p className="text-body text-negative">{error}</p></div>}

      <div className="grid px-4" style={{ gridTemplateColumns: 'auto 1fr auto', columnGap: 12, minHeight: 56, alignItems: 'center' }}>
        <label htmlFor="plan-budget" className="text-title-1 font-bold">Budget</label>
        <span />
        <input id="plan-budget" type="text" inputMode="decimal"
          value={budgetText ?? String(draft.budget)}
          onFocus={e => { setBudgetText(String(draft.budget)); e.currentTarget.select() }}
          onChange={e => {
            const t = e.target.value
            if (!/^\d*\.?\d{0,2}$/.test(t)) return
            setBudgetText(t)
            onDraft({ ...draft, budget: parseFloat(t) || 0 })
          }}
          onBlur={() => setBudgetText(null)}
          className="text-title-1 font-bold tabnum text-right outline-none rounded-xl px-3"
          style={{ background: 'var(--bg-tertiary)', color: 'var(--text-primary)', width: 150, height: 40 }} />
      </div>
      {carryover !== 0 && prevFYLabel && (
        <div className="flex items-center justify-between px-4" style={{ minHeight: 36 }}>
          <p className="text-body" style={{ color: 'var(--text-2)' }}>Carryover from {prevFYLabel}</p>
          <p className="text-body tabnum" style={{ color: 'var(--text-2)' }}><Num amount={carryover} signed /></p>
        </div>
      )}

      {SLEEVES.map(sl => {
        const amount = (draft.sleeves[sl] / 100) * pool
        const slRows = rows.filter(r => allocSleeve(r.kind) === sl)
          .sort((a, b) => b.allocation_pct - a.allocation_pct || a.symbol.localeCompare(b.symbol))
        const remainder = draft.sleeves[sl] > 0 ? remainderLine(draftSleeveTotal(rows, sl), amount) : null
        return (
          <div key={sl} style={{ paddingTop: 6 }}>
            <div className="flex items-center justify-between px-4" style={{ minHeight: 56 }}>
              <span className="text-title-1 font-bold">{SLEEVE_LABEL[sl]}</span>
              <PctStepper big label={`${SLEEVE_LABEL[sl]} share`} value={draft.sleeves[sl]} onChange={v => setSleeve(sl, v)} />
            </div>
            {slRows.map(r => (
              <div key={r.id} className="flex items-center justify-between gap-2 px-4" style={{ minHeight: 56 }}>
                <div className="min-w-0">
                  <RowSymbol symbol={r.kind === 'mf' ? (r.name ?? r.symbol) : r.symbol} />
                  <p className="text-subheadline tabnum" style={{ color: 'var(--text-2)' }}><Num amount={rowBudget(r.allocation_pct, amount)} /></p>
                </div>
                <div className="flex items-center flex-shrink-0">
                  {isAdded(r.id) && (
                    <button type="button" onClick={() => onRemoveAdded(r.id)} aria-label={`Remove ${r.symbol}`}
                      className="text-subheadline text-negative" style={{ minHeight: 44, minWidth: 44 }}>Remove</button>
                  )}
                  <PctStepper label={`${r.symbol} share`} value={r.allocation_pct} onChange={v => setRow(r, v)} />
                </div>
              </div>
            ))}
            {remainder && <RemainderRow line={remainder} />}
          </div>
        )
      })}

      <div className="flex items-center justify-between px-4" style={{ minHeight: 44, paddingTop: 6 }}>
        <span className="text-body" style={{ color: 'var(--text-2)' }}>Plan total</span>
        <span className="text-headline font-semibold tabnum" style={{ color: planTotal > 100 ? 'var(--c-negative)' : 'var(--text-primary)' }}><Num pct={planTotal} /></span>
      </div>

      <button onClick={onAdd} className="w-full flex items-center gap-3 px-4 py-3.5 tap-row mt-2">
        <div className="w-6 h-6 rounded-full bg-positive flex items-center justify-center flex-shrink-0">
          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="white" strokeWidth="2.5" strokeLinecap="round"><path d="M12 4v16m8-8H4" /></svg>
        </div>
        <span className="text-body text-accent">Add to Plan</span>
      </button>

      {confirmDelete ? (
        <ConfirmButtons className="px-4 py-3"
          message={fyHasTxns ? 'Clear allocations?' : 'Delete this plan?'}
          cancelLabel="No" confirmLabel={fyHasTxns ? 'Clear' : 'Delete'}
          onCancel={() => setConfirmDelete(false)} onConfirm={onDeleteFY} variant="negative" />
      ) : (
        <button onClick={() => setConfirmDelete(true)} className="w-full text-left px-4 py-4 text-body text-negative tap-row">
          {fyHasTxns ? 'Clear Plan' : 'Delete Plan'}
        </button>
      )}
    </div>
  )
}
