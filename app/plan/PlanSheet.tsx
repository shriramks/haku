'use client'
import { alertWriteFailure, showAlert } from '@/lib/error-alert'
import { useState } from 'react'
import { Num } from '@/components/Num'
import { Button } from '@/components/Button'
import { ConfirmButtons } from '@/components/ConfirmButtons'
import KeyboardSheet from '@/components/KeyboardSheet'
import { SLEEVES, SLEEVE_LABEL, sleevePct, round1, type Sleeve } from '@/lib/sleeves'
import type { FiscalYear } from '@/lib/types'
import { PlanFigures } from './PlanFigures'

export interface PlanSave {
  total_budget_inr: number
  equity_pct: number
  debt_pct: number
  gold_pct: number
}

/**
 * The one place the plan's pool is edited: the FY budget and how it splits across Equity / Debt / Gold. Nothing is
 * blocked — a split over 100 shows red and still saves. Carryover is read-only context (it is computed, not typed).
 */
export function PlanSheet({ fy, fyHasTrades, prevFYLabel, onClose, onSave, onDelete }: {
  fy: FiscalYear
  /** A year with trades cannot be deleted. */
  fyHasTrades: boolean
  prevFYLabel?: string
  onClose: () => void
  /** Resolves to an error message to show here, or null once saved. */
  onSave: (patch: PlanSave) => Promise<string | null>
  /** Resolves to the reason nothing was deleted, or null once deleted. */
  onDelete: () => Promise<string | null>
}) {
  const [budgetInput, setBudgetInput] = useState(String(fy.total_budget_inr))
  const [vals, setVals] = useState<Record<Sleeve, number>>({
    equity: sleevePct(fy, 'equity'), debt: sleevePct(fy, 'debt'), gold: sleevePct(fy, 'gold'),
  })
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const carryover = fy.carryover_inr ?? 0
  const budget = parseFloat(budgetInput) || 0
  const pool = budget + carryover
  const total = round1(SLEEVES.reduce((s, sl) => s + vals[sl], 0))
  const set = (sl: Sleeve, v: number) => setVals(prev => ({ ...prev, [sl]: Math.max(0, round1(v)) }))

  async function handleSave() {
    if (budget <= 0) { showAlert({ title: "Couldn't Save", message: 'Enter a budget.', informational: true }); return }
    setSaving(true)
    const err = await onSave({ total_budget_inr: budget, equity_pct: vals.equity, debt_pct: vals.debt, gold_pct: vals.gold })
    if (err) alertWriteFailure("Couldn't Save", err, 'The plan is unchanged.')
    setSaving(false)
  }

  async function handleDelete() {
    setDeleting(true)
    const err = await onDelete()
    if (err) { alertWriteFailure("Couldn't Delete Plan", err, 'The plan is unchanged.'); setConfirmDelete(false) }
    setDeleting(false)
  }

  const circle = { width: 44, height: 44, background: 'var(--bg-tertiary)', color: 'var(--text-primary)' }
  return (
    <KeyboardSheet
      onClose={onClose}
      title={`${fy.label} Plan`}
      left={<button onClick={onClose} className="text-accent text-headline" style={{ minHeight: 44 }}>Cancel</button>}
      right={<Button variant="secondary" onClick={handleSave} loading={saving} style={{ minHeight: 44 }}>Save</Button>}>
        <div className="flex items-center justify-between px-5 py-3">
          <p className="text-body">Budget</p>
          <input
            type="number" inputMode="decimal"
            value={budgetInput} onChange={e => setBudgetInput(e.target.value)}
            className="text-headline font-semibold tabnum text-right outline-none rounded-xl px-3 py-1.5 w-36"
            style={{ background: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}
          />
        </div>
        {carryover !== 0 && prevFYLabel && (
          <div className="flex items-center justify-between px-5" style={{ minHeight: 36 }}>
            <p className="text-body" style={{ color: 'var(--text-2)' }}>Carryover from {prevFYLabel}</p>
            <p className="text-body font-semibold tabnum"><Num amount={carryover} signed /></p>
          </div>
        )}

        <div className="pt-2">
          {SLEEVES.map(sl => (
            <div key={sl} className="grid items-center px-5" style={{ gridTemplateColumns: '64px 1fr 72px', columnGap: 8, minHeight: 56 }}>
              <span className="text-body" style={{ color: 'var(--text-2)' }}>{SLEEVE_LABEL[sl]}</span>
              <div className="flex items-center justify-center gap-2">
                <button onClick={() => set(sl, vals[sl] - 1)} aria-label={`Less ${SLEEVE_LABEL[sl]}`} className="flex items-center justify-center rounded-full text-2xl font-light" style={circle}>−</button>
                <div className="flex items-baseline justify-center" style={{ minWidth: 68 }}>
                  <input
                    type="number" inputMode="decimal"
                    value={vals[sl]}
                    onChange={e => set(sl, parseFloat(e.target.value) || 0)}
                    className="text-title-1 font-bold tabnum text-right outline-none bg-transparent"
                    style={{ width: `${String(vals[sl]).length + 0.4}ch`, minWidth: '1.4ch', color: 'var(--text-primary)' }}
                  />
                  <span className="text-title-1 font-bold">%</span>
                </div>
                <button onClick={() => set(sl, vals[sl] + 1)} aria-label={`More ${SLEEVE_LABEL[sl]}`} className="flex items-center justify-center rounded-full text-2xl font-light" style={circle}>+</button>
              </div>
              <span className="text-body tabnum text-right"><Num amount={(vals[sl] / 100) * pool} /></span>
            </div>
          ))}
        </div>
        <PlanFigures rows={[{ label: 'Plan total', now: { pct: total }, gap: true, tone: true }]} />

        {!fyHasTrades && (
          <div className="px-5 pt-2">
            {confirmDelete ? (
              <ConfirmButtons
                message="Delete this plan?"
                cancelLabel="No" confirmLabel="Delete"
                onCancel={() => setConfirmDelete(false)} onConfirm={handleDelete}
                variant="negative" loading={deleting}
              />
            ) : (
              <button onClick={() => setConfirmDelete(true)}
                className="w-full py-3 rounded-xl text-body font-medium text-negative"
                style={{ background: 'color-mix(in srgb, var(--c-negative) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--c-negative) 18%, transparent)' }}>
                Delete Plan
              </button>
            )}
          </div>
        )}
    </KeyboardSheet>
  )
}
