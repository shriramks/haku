'use client'
import type { MilestoneKey, Schedule, ScheduleRow } from '@/lib/advance-tax'
import type { Bucket } from '@/lib/tax-liability'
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

// ── Total Tax — the sum first (tax to Total, less TDS and paid, to what is left),
// then a Breakdown of every bucket that feeds it. ───────────────────────────

const SURCHARGE_LABEL: Record<SurchargeBracket, string> = { NONE: '', S10: '10%', S15: '15%', S25: '25%' }

export interface TaxBucketRow {
  bucket:    Bucket
  label:     string
  rateLabel: string
  rawGain:   number
  exemption: number
  setOff:    number
  lossUsed:  number
  taxable:   number
  tax:       number | null
}

export interface GoldEtfSummary {
  hasActivity: boolean
  ltcg:        number
  stcg:        number
}

export function TaxBody({
  rows, goldEtf, dividendIncome, dividendRateLabel, dividendTax,
  setOffLines, newCarryForwardLine,
  tax, surcharge, surchargeBracket, cess, interest, total, tdsCredit, advancePaid, balanceLabel, balance, onShare,
}: {
  rows:                TaxBucketRow[]
  goldEtf:             GoldEtfSummary
  dividendIncome:      number
  dividendRateLabel:   string
  dividendTax:         number
  setOffLines:         string[]
  newCarryForwardLine: string | null
  tax:                 number
  surcharge:           number
  surchargeBracket:    SurchargeBracket
  cess:                number
  interest:            number
  total:               number
  tdsCredit:           number
  advancePaid:         number
  balanceLabel:        string
  balance:             number
  onShare:             () => void
}) {
  return (
    <div>
      <DetailRow label="Tax"><Num amount={tax} align /></DetailRow>
      {surchargeBracket !== 'NONE' && (
        <DetailRow label={`Surcharge @ ${SURCHARGE_LABEL[surchargeBracket]}`}><Num amount={surcharge} align /></DetailRow>
      )}
      <DetailRow label="Cess @ 4%"><Num amount={cess} align /></DetailRow>
      {interest >= 0.5 && <DetailRow label="Interest"><Num amount={interest} align /></DetailRow>}
      <DetailRow label="Total" bold><Num amount={total} align /></DetailRow>
      <DetailRow label="Dividend TDS" muted><Num amount={-tdsCredit} signed align /></DetailRow>
      <DetailRow label="Advance tax paid" muted><Num amount={-advancePaid} signed align /></DetailRow>
      <DetailRow label={balanceLabel} bold><Num amount={balance} align /></DetailRow>

      <SectionLabel label="Breakdown" className="px-4" />

      {rows.map(r => (
        <div key={r.bucket}>
          <SectionLabel label={`${r.label} · ${r.rateLabel}`} className="px-4" />
          <DetailRow label="Raw gain"><Num amount={r.rawGain} signed align /></DetailRow>
          {r.exemption > 0 && <DetailRow label="Exemption" muted><Num amount={-r.exemption} signed align /></DetailRow>}
          {r.setOff > 0 && <DetailRow label="Loss set off" muted><Num amount={-r.setOff} signed align /></DetailRow>}
          {r.lossUsed > 0 && <DetailRow label="Loss used" muted><Num amount={r.lossUsed} align /></DetailRow>}
          <DetailRow label="Taxable" bold><Num amount={r.taxable} align /></DetailRow>
          {r.tax !== null && <DetailRow label="Tax"><Num amount={r.tax} align /></DetailRow>}
        </div>
      ))}

      {goldEtf.hasActivity && (
        <>
          <SectionLabel label="Gold ETF" className="px-4" />
          <DetailRow label="LTCG" bold><Num amount={goldEtf.ltcg} signed align /></DetailRow>
          <DetailRow label="STCG" bold><Num amount={goldEtf.stcg} signed align /></DetailRow>
        </>
      )}

      <SectionLabel label={`Dividends · ${dividendRateLabel}`} className="px-4" />
      <DetailRow label="Taxable" bold><Num amount={dividendIncome} align /></DetailRow>
      <DetailRow label="Tax"><Num amount={dividendTax} align /></DetailRow>

      {setOffLines.length > 0 && (
        <>
          <SectionLabel label="Set-off" className="px-4" />
          {setOffLines.map((line, i) => (
            <p key={i} className="px-4 pb-1.5 text-footnote" style={{ color: 'var(--text-muted)' }}>{line}</p>
          ))}
        </>
      )}

      {newCarryForwardLine && (
        <p className="px-4 pb-1.5 pt-1 text-footnote" style={{ color: 'var(--text-muted)' }}>{newCarryForwardLine}</p>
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
