'use client'
import { useState } from 'react'
import type { MilestoneKey, Schedule, ScheduleRow } from '@/lib/advance-tax'
import type { CarryForwardAmounts } from '@/lib/tax-liability'
import type { TaxBucketRow } from '@/lib/tax-rows'
import { LTCG_EXEMPTION } from '@/lib/tax-liability'
import { Num } from '@/components/Num'
import { DetailRow, SectionLabel } from '@/components/detail-rows'
import { ProgressBar } from '@/components/ProgressBar'
import { ChevronRightIcon, ShareIcon } from '@/components/icons'
import { formatINRFine } from '@/lib/formatter'
import type { SurchargeBracket } from '@/lib/tax-liability'

export type SectionKey = 'advance' | 'tax' | 'harvesting'

// ── Collapsible section — same header as Portfolio's SectionHeader: `.list-row`
// (56px), bold headline label, the section's hero value on the right, a right
// chevron that rotates down when open. No border; spacing is set by the page. ─

export function Section({
  title, sectionKey, expanded, onToggle, value, children,
}: {
  title:      string
  sectionKey: SectionKey
  expanded:   Set<SectionKey>
  onToggle:   (k: SectionKey) => void
  value:      React.ReactNode
  children:   React.ReactNode
}) {
  const isOpen = expanded.has(sectionKey)
  return (
    <div>
      <button
        onClick={() => onToggle(sectionKey)}
        className="flex items-center justify-between w-full px-4 list-row tap-row">
        <span className="text-headline font-bold" style={{ color: 'var(--text-primary)' }}>{title}</span>
        <span className="flex items-center gap-2.5">
          <span className="text-headline font-semibold tabnum" style={{ color: 'var(--text-2)' }}>{value}</span>
          <ChevronRightIcon
            className="w-4 h-4 transition-transform duration-150"
            style={{ color: 'var(--text-muted)', transform: isOpen ? 'rotate(90deg)' : 'none' }}
          />
        </span>
      </button>
      {isOpen && children}
    </div>
  )
}

// ── Advance Tax — one row per due date ───────────────────────────────────────
// A passed date shows what was paid; an upcoming one what is still to pay
// (`buildSchedule`, lib/advance-tax.ts). Tapping a row opens the breakdown and
// the Paid input (`PaidAmountSheet`).

/** What the balance is called: still to pay, left over after the year, or paid beyond the tax. */
export function balanceLabel({ left, closed }: Schedule, open: 'Left' | 'Left to pay'): string {
  return left <= -0.5 ? 'Paid extra' : closed ? 'Balance' : open
}

export function InstalmentsBody({
  rows, onEdit,
}: {
  rows:   ScheduleRow[]
  onEdit: (key: MilestoneKey) => void
}) {
  return (
    <div>
      {rows.map(row => <MilestoneRow key={row.key} row={row} onTap={() => onEdit(row.key)} />)}
    </div>
  )
}

// Three fixed columns, same on every row, no column heads (each cell carries its
// own small word): date | due <still to pay> | paid <what was logged on this date>.
// Accent is the tap cue (the row opens a sheet, so no chevron): the due amount,
// or the paid amount on a row with no due. The date never wraps.
const ROW_GRID: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: '56px 1fr 1fr', columnGap: 8, alignItems: 'baseline',
}

function MilestoneRow({ row, onTap }: { row: ScheduleRow; onTap: () => void }) {
  const muted    = row.isPast ? 'var(--text-2)' : 'var(--text-primary)'
  const hasPaid  = row.paid >= 0.5
  const showDue  = row.due !== null && (row.due >= 0.5 || !hasPaid)
  const showPaid = row.isPast || hasPaid
  return (
    <button onClick={onTap} className="w-full px-4 tap-row list-row text-left" style={ROW_GRID}>
      <span className="text-headline font-semibold whitespace-nowrap" style={{ color: muted }}>{row.label}</span>
      <span className="tabnum text-right whitespace-nowrap">
        {showDue && (
          <>
            <span className="text-subheadline" style={{ color: 'var(--text-2)' }}>due</span>{' '}
            <span className={row.isNext ? 'text-headline font-bold' : 'text-body'} style={{ color: 'var(--accent)' }}><Num amount={row.due} /></span>
          </>
        )}
      </span>
      <span className="tabnum text-right whitespace-nowrap">
        {showPaid && (
          <>
            <span className="text-subheadline" style={{ color: 'var(--text-2)' }}>paid</span>{' '}
            <span className="text-body" style={{ color: showDue ? muted : 'var(--accent)' }}><Num amount={row.paid} /></span>
          </>
        )}
      </span>
    </button>
  )
}

// ── Total Tax — the sum first (tax to Total, less what is paid, to what is left),
// then one row per bucket that feeds Tax. ───────────────────────────

const SURCHARGE_LABEL: Record<SurchargeBracket, string> = { NONE: '', S10: '10%', S15: '15%', S25: '25%' }

export interface GoldEtfSummary {
  hasActivity: boolean
  ltcg:        number
  stcg:        number
}

export function TaxBody({
  rows, carried, tax, surcharge, surchargeBracket, cess, interest, total, advancePaid, balanceLabel, balance, onShare,
}: {
  rows:             TaxBucketRow[]
  carried:          CarryForwardAmounts
  tax:              number
  surcharge:        number
  surchargeBracket: SurchargeBracket
  cess:             number
  interest:         number
  total:            number
  advancePaid:      number
  balanceLabel:     string
  balance:          number
  onShare:          () => void
}) {
  const [open, setOpen] = useState<Set<TaxBucketRow['key']>>(new Set())

  function toggle(key: TaxBucketRow['key']) {
    setOpen(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <div>
      <DetailRow label="Tax"><Num amount={tax} align /></DetailRow>
      {surchargeBracket !== 'NONE' && (
        <DetailRow label={`Surcharge @ ${SURCHARGE_LABEL[surchargeBracket]}`}><Num amount={surcharge} align /></DetailRow>
      )}
      <DetailRow label="Cess @ 4%"><Num amount={cess} align /></DetailRow>
      {interest >= 0.5 && <DetailRow label="Interest"><Num amount={interest} align /></DetailRow>}
      <DetailRow label="Total" bold><Num amount={total} align /></DetailRow>
      <DetailRow label="Advance tax paid" muted><Num amount={-advancePaid} signed align /></DetailRow>
      <DetailRow label={balanceLabel} bold><Num amount={balance} align /></DetailRow>

      <SectionLabel label="Breakdown" className="px-4" />

      {rows.map(r => <BucketRow key={r.key} row={r} isOpen={open.has(r.key)} onToggle={() => toggle(r.key)} />)}

      {(carried.shortTerm >= 0.5 || carried.longTerm >= 0.5) && (
        <>
          <SectionLabel label="Carried to next FY" className="px-4" />
          {carried.shortTerm >= 0.5 && <DetailRow label="Short-term loss"><Num amount={carried.shortTerm} align /></DetailRow>}
          {carried.longTerm >= 0.5 && <DetailRow label="Long-term loss"><Num amount={carried.longTerm} align /></DetailRow>}
        </>
      )}

      <div className="px-4" style={{ paddingTop: 12, paddingBottom: 8 }}>
        <button
          onClick={onShare}
          className="flex items-center justify-center gap-2 w-full tap-row"
          style={{ minHeight: 44, color: 'var(--accent)' }}>
          <ShareIcon className="w-[17px] h-[17px]" />
          <span className="text-headline font-semibold">Share</span>
        </button>
      </div>
    </div>
  )
}

// One bucket: its tax, and on tap its working. The chevron sits by the rate so the
// amounts stay in one column with the sum above; a bucket with nothing in it has none.

function BucketRow({ row, isOpen, onToggle }: { row: TaxBucketRow; isOpen: boolean; onToggle: () => void }) {
  const opens = row.working.length > 0
  return (
    <div>
      <button
        onClick={onToggle}
        disabled={!opens}
        aria-expanded={opens ? isOpen : undefined}
        className={`flex items-center justify-between w-full px-4 list-row text-left${opens ? ' tap-row' : ''}`}>
        <span className="flex items-baseline gap-2">
          <span className="text-headline font-semibold" style={{ color: 'var(--text-primary)' }}>{row.label}</span>
          <span className="text-subheadline" style={{ color: 'var(--text-2)' }}>{row.rateLabel}</span>
          {opens && (
            <ChevronRightIcon
              className="w-3.5 h-3.5 self-center transition-transform duration-150"
              style={{ color: 'var(--text-muted)', transform: isOpen ? 'rotate(90deg)' : 'none' }}
            />
          )}
        </span>
        <span className="text-headline font-normal tabnum" style={{ color: 'var(--text-primary)' }}><Num amount={row.tax} align /></span>
      </button>
      {opens && isOpen && (
        <div className="pb-2">
          {row.working.map(l => (
            <div key={l.label} className="flex items-center justify-between px-4 text-body" style={{ minHeight: 32 }}>
              <span style={{ color: 'var(--text-2)' }}>{l.label}</span>
              <span className="tabnum" style={{ color: 'var(--text-primary)' }}><Num amount={l.amount} signed={l.signed} align /></span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Harvesting ───────────────────────────────────────────────────────────────

export function HarvestingBody({
  exemptionUsed, unrealisedLoss,
}: {
  exemptionUsed:  number
  unrealisedLoss: number | null
}) {
  const remaining = LTCG_EXEMPTION - exemptionUsed
  const barPct    = Math.min(100, Math.max(0, (exemptionUsed / LTCG_EXEMPTION) * 100))

  return (
    <div>
      <SectionLabel label="Equity LTCG Exemption" className="px-4" />
      <DetailRow label="Annual limit" muted><span>1.25<span className="num-u"> L</span></span></DetailRow>
      <DetailRow label="Used"><Num amount={exemptionUsed} align /></DetailRow>
      <DetailRow label="Remaining" bold><Num amount={remaining} align /></DetailRow>
      <div className="px-4 pb-3 pt-1">
        <ProgressBar percent={barPct} />
      </div>

      <SectionLabel label="Unrealised Losses" className="px-4" />
      <DetailRow label="Harvestable now" bold>
        {unrealisedLoss !== null && unrealisedLoss < 0
          ? <Num amount={unrealisedLoss} signed align />
          : <span style={{ color: 'var(--text-2)' }}>None</span>
        }
      </DetailRow>
    </div>
  )
}
