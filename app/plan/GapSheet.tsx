'use client'
import { useState } from 'react'
import { Num } from '@/components/Num'
import { Button } from '@/components/Button'
import KeyboardSheet from '@/components/KeyboardSheet'
import { CheckIcon, PlusIcon } from '@/components/icons'
import { formatShare } from '@/lib/formatter'
import { rowLeft, NO_ACTIVITY, type RowActivity } from '@/lib/compute'
import { SLEEVE_LABEL, absorbPct, rowBudget, type Remainder, type Sleeve } from '@/lib/sleeves'
import type { StockAllocation } from '@/lib/types'

const COLS = '1.3fr 1.5fr 0.7fr 20px'

/**
 * Closes a sleeve's gap (#220): every row that can take all of it, as it is now (share and Left). The picked row alone
 * shows what it would become. Save moves that row, and the sleeve adds up to exactly 100.
 */
export function GapSheet({ sleeve, gap, totalPct, rows, amount, activity, onClose, onSave, onAdd }: {
  sleeve: Sleeve
  gap: Remainder
  /** The sum of the sleeve's row shares, unrounded. */
  totalPct: number
  rows: StockAllocation[]
  /** The sleeve's amount. */
  amount: number
  activity: Record<string, RowActivity>
  onClose: () => void
  /** Resolves to the reason the save was refused, or null once saved. */
  onSave: (id: string, pct: number) => Promise<string | null>
  /** Opens Add to Plan on this sleeve; absent when the gap is an overshoot or nothing is left to add. */
  onAdd?: () => void
}) {
  const [picked, setPicked] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const choices = rows.flatMap(row => {
    const pct = absorbPct(row.allocation_pct, totalPct)
    if (pct === null) return []
    const leftAt = (share: number) => rowLeft(rowBudget(share, amount), activity[row.symbol] ?? NO_ACTIVITY)
    return [{ row, pct, left: leftAt(row.allocation_pct), newLeft: leftAt(pct) }]
  })
  const over = gap.kind === 'over'

  async function handleSave() {
    const choice = choices.find(c => c.row.id === picked)
    if (!choice) return
    setSaving(true)
    setError(null)
    const err = await onSave(choice.row.id, choice.pct)
    if (err) setError(err)
    setSaving(false)
  }

  return (
    <KeyboardSheet
      onClose={onClose}
      title={
        <div>
          <p className="tabnum">{over ? 'Over' : 'Unassigned'} {formatShare(Math.abs(gap.pct))}%</p>
          <p className="text-footnote font-normal tabnum" style={{ color: 'var(--text-muted)' }}>{SLEEVE_LABEL[sleeve]} · <Num amount={gap.amount} /></p>
        </div>
      }
      left={<button onClick={onClose} className="text-accent text-headline" style={{ minHeight: 44 }}>Cancel</button>}
      right={<Button variant="secondary" onClick={handleSave} loading={saving} disabled={!picked} style={{ minHeight: 44 }}>Save</Button>}>

        {choices.length > 0 && (
          <div className="grid px-5 pt-3 gap-x-2" style={{ gridTemplateColumns: COLS }}>
            <span />
            <span className="label-field text-right">Share</span>
            <span className="label-field text-right">Left</span>
          </div>
        )}
        {choices.map(({ row, pct, left: nowLeft, newLeft }) => {
          const on = picked === row.id
          const left = on ? newLeft : nowLeft
          return (
          <button key={row.id} onClick={() => setPicked(row.id)} aria-pressed={on}
            className="grid w-full px-5 gap-x-2 items-center text-left tap-row" style={{ gridTemplateColumns: COLS, minHeight: 56 }}>
            <span className="text-headline font-bold truncate">{row.kind === 'mf' ? (row.name ?? row.symbol) : row.symbol}</span>
            <span className="text-right text-body tabnum whitespace-nowrap" style={{ color: 'var(--text-2)' }}>
              {on && <>{formatShare(row.allocation_pct)}% → </>}
              <span className="text-headline font-semibold" style={{ color: 'var(--text-primary)' }}>{formatShare(on ? pct : row.allocation_pct)}%</span>
            </span>
            <span className="text-right text-headline font-medium tabnum" style={{ color: left < 0 ? 'var(--c-negative)' : 'var(--text-primary)' }}>
              <Num amount={left} signed={left < 0} />
            </span>
            <span>{on && <CheckIcon className="w-5 h-5 text-accent" />}</span>
          </button>
          )
        })}

        {error && <div className="px-5 py-3"><p role="alert" className="text-body text-negative">{error}</p></div>}

        {onAdd && (
          <button onClick={onAdd} className="w-full flex items-center gap-3 px-5 py-3.5 tap-row" style={{ minHeight: 56 }}>
            <span className="w-6 h-6 rounded-full bg-positive flex items-center justify-center flex-shrink-0"><PlusIcon className="w-3.5 h-3.5 text-white" /></span>
            <span className="text-body text-accent">Add to Plan</span>
          </button>
        )}
    </KeyboardSheet>
  )
}
