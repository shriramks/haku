'use client'
import { useState, useMemo, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import type { FiscalYear, Transaction, DividendTransaction, AdvanceTaxPaidRow } from '@/lib/types'
import type { MFund, MFTransaction, SGBTransaction } from '@/lib/portfolio-types'
import { gatherBucketedGains, computeStockGains, computeMFGains, computeGoldEtfGains, mfAssetClass, groupBy, netStockQty } from '@/lib/tax-compute'
import type { RealisedGain, UnrealisedPosition } from '@/lib/tax-compute'
import { bucketGains, applySetOff, computeTax, dividendTDS, sumCarryForward, SURCHARGE_RATE } from '@/lib/tax-liability'
import type { Bucket, SurchargeBracket } from '@/lib/tax-liability'
import { advanceTaxMilestones, computeInstalments, buildSchedule, shouldSuppressInstalments, buildLiabilityAsOf } from '@/lib/advance-tax'
import type { ScheduleRow, MilestoneKey, AdvanceTaxPaid } from '@/lib/advance-tax'
import { computeCarryForward } from '@/lib/tax-carryforward'
import { saveAdvanceTaxPaid } from '@/app/actions'
import { todayISO, formatINRFine } from '@/lib/formatter'
import KeyboardSheet from '@/components/KeyboardSheet'
import { usePersistedState } from '@/lib/use-persisted-state'
import FYPicker from '@/components/FYPicker'
import UserMenu from '@/components/UserMenu'
import { Button } from '@/components/Button'
import SlabRateSelect, { DEFAULT_SLAB_RATE, SLAB_RATES } from '@/components/SlabRateSelect'
import SurchargeSelect, { DEFAULT_SURCHARGE_BRACKET } from '@/components/SurchargeSelect'
import { Num } from '@/components/Num'
import { LTCG_EXEMPTION } from '@/lib/tax-liability'
import { Section, InstalmentsBody, TaxBody, HarvestingBody, balanceLabel } from './TaxSections'
import type { SectionKey, TaxBucketRow, GoldEtfSummary } from './TaxSections'

interface Props {
  fiscalYears:    FiscalYear[]
  currentFY:      FiscalYear | null
  stockTxns:      Transaction[]
  foreignTxns:    Transaction[]
  mfFunds:        MFund[]
  mfTxns:         MFTransaction[]
  mfNavs:         Record<string, number>
  cmps:           Record<string, number>
  sgbTxns:        SGBTransaction[]
  dividends:      DividendTransaction[]
  advanceTaxPaid: AdvanceTaxPaidRow[]
}

const BUCKET_ORDER: Bucket[] = ['equityLTCG', 'equitySTCG', 'debtLTCG', 'debtSTCG', 'foreignLTCG', 'foreignSTCG']
const BUCKET_LABEL: Record<Bucket, string> = {
  equityLTCG: 'Equity LTCG', equitySTCG: 'Equity STCG', debtLTCG: 'Debt LTCG', debtSTCG: 'Debt STCG',
  foreignLTCG: 'Foreign LTCG', foreignSTCG: 'Foreign STCG',
}

export default function TaxClient({
  fiscalYears, currentFY, stockTxns, foreignTxns, mfFunds, mfTxns, mfNavs, cmps, sgbTxns, dividends, advanceTaxPaid: paidRows,
}: Props) {
  const router = useRouter()
  const [selectedId, setSelectedId]   = useState(currentFY?.id)
  const selectedFY = fiscalYears.find(f => f.id === selectedId) ?? null
  const [slabRatePct, setSlabRatePct] = usePersistedState<number>('haku_tax_slab', DEFAULT_SLAB_RATE,
    (v): v is number => typeof v === 'number' && SLAB_RATES.includes(v))
  const [surchargeBracket, setSurchargeBracket] = usePersistedState<SurchargeBracket>('haku_tax_surcharge', DEFAULT_SURCHARGE_BRACKET,
    (v): v is SurchargeBracket => v === 'NONE' || v === 'S10' || v === 'S15' || v === 'S25')
  const [expanded, setExpanded]       = useState<Set<SectionKey>>(new Set(['advance']))

  const [editingMilestone, setEditingMilestone] = useState<MilestoneKey | null>(null)

  function toggle(key: SectionKey) {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const stockMap = useMemo(() => groupBy(stockTxns, t => t.symbol),    [stockTxns])
  const foreignMap = useMemo(() => groupBy(foreignTxns, t => t.symbol), [foreignTxns])
  const mfMap    = useMemo(() => groupBy(mfTxns,    t => t.fund_id),   [mfTxns])
  const goldMap  = useMemo(() => groupBy(sgbTxns,   t => t.gold_type), [sgbTxns])

  const carryForwardLibRows = useMemo(() =>
    computeCarryForward({ fiscalYears, stockMap, mfMap, mfFunds, goldMap, foreignMap, asOfToday: todayISO() }),
    [fiscalYears, stockMap, mfMap, mfFunds, goldMap, foreignMap])

  const fyRange = useMemo(() => selectedFY ? { start: selectedFY.start_date, end: selectedFY.end_date } : null, [selectedFY])

  const computed = useMemo(() => {
    if (!fyRange) return { equity: [] as RealisedGain[], debt: [] as RealisedGain[], foreign: [] as RealisedGain[], dividendIncome: 0 }
    const asOf = todayISO()
    const { equity, debt, foreign } = gatherBucketedGains({ stockMap, mfMap, mfFunds, goldMap, foreignMap, fyRange, asOf })
    const dividendIncome = dividends
      .filter(d => d.ex_date >= fyRange.start && d.ex_date <= fyRange.end)
      .reduce((s, d) => s + d.amount, 0)
    return { equity, debt, foreign, dividendIncome }
  }, [fyRange, stockMap, mfMap, goldMap, foreignMap, mfFunds, dividends])

  const raw = useMemo(() => bucketGains(computed.equity, computed.debt, computed.foreign), [computed])

  // Gold ETF's own LTCG/STCG, for the informational Breakdown group only —
  // it's already counted inside raw.debtLTCG/debtSTCG above (same bucket,
  // same rate mechanics per #77); this doesn't feed the tax pipeline twice.
  const goldEtf: GoldEtfSummary = useMemo(() => {
    if (!fyRange) return { hasActivity: false, ltcg: 0, stcg: 0 }
    const etfTxns = goldMap.get('etf')
    if (!etfTxns) return { hasActivity: false, ltcg: 0, stcg: 0 }
    const realised = computeGoldEtfGains(etfTxns, fyRange, todayISO())
    let ltcg = 0, stcg = 0
    for (const g of realised) { if (g.gainType === 'LTCG') ltcg += g.gain; else stcg += g.gain }
    return { hasActivity: realised.length > 0, ltcg, stcg }
  }, [fyRange, goldMap])

  const incomingCarryForward = useMemo(() => {
    if (!selectedFY) return { shortTerm: 0, longTerm: 0 }
    return sumCarryForward(carryForwardLibRows.filter(r => r.fyStartDate < selectedFY.start_date))
  }, [carryForwardLibRows, selectedFY])

  const setOff     = useMemo(() => applySetOff(raw, incomingCarryForward, slabRatePct), [raw, incomingCarryForward, slabRatePct])
  const taxResult  = useMemo(() => computeTax(setOff.final, computed.dividendIncome, slabRatePct, surchargeBracket), [setOff, computed.dividendIncome, slabRatePct, surchargeBracket])
  const tds        = dividendTDS(computed.dividendIncome)

  const paidRow = useMemo(() => selectedFY ? paidRows.find(r => r.fy_id === selectedFY.id) : undefined, [paidRows, selectedFY])
  const paid: AdvanceTaxPaid = {
    jun: paidRow?.jun ?? 0, sep: paidRow?.sep ?? 0, dec: paidRow?.dec ?? 0, mar: paidRow?.mar ?? 0, mar31: paidRow?.mar31 ?? 0,
  }

  const schedule = useMemo(() => {
    if (!selectedFY) return buildSchedule([], todayISO())
    const milestones     = advanceTaxMilestones(selectedFY)
    const liabilityAsOf  = buildLiabilityAsOf({ stockMap, mfMap, mfFunds, goldMap, foreignMap, dividends, fyStart: selectedFY.start_date, incomingCarryForward, slabRatePct, surchargeBracket })
    return buildSchedule(computeInstalments(milestones, liabilityAsOf, paid, todayISO()), todayISO())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFY, stockMap, mfMap, mfFunds, goldMap, foreignMap, dividends, incomingCarryForward, slabRatePct, surchargeBracket, paid.jun, paid.sep, paid.dec, paid.mar, paid.mar31])

  // The 31 Mar target is taxResult.total - tds, so total - TDS - advance tax paid = schedule.left.
  const total        = taxResult.total + schedule.interest
  const showSchedule = !shouldSuppressInstalments(taxResult.total - tds) || schedule.paid > 0
  const editingRow   = schedule.rows.find(r => r.key === editingMilestone)

  const taxRows: TaxBucketRow[] = useMemo(() => BUCKET_ORDER
    .filter(bucket => !bucket.startsWith('foreign') || raw[bucket] !== 0 || setOff.final[bucket] !== 0)
    .map(bucket => {
    const setOffAmt = setOff.moves.filter(m => m.to === bucket).reduce((s, m) => s + m.amount, 0)
    const lossUsed  = setOff.moves.filter(m => m.from === bucket).reduce((s, m) => s + m.amount, 0)
    const exemption = bucket === 'equityLTCG' ? setOff.exemptionApplied : 0
    const line      = taxResult.lines.find(l => l.bucket === bucket)
    const rateLabel = bucket === 'equitySTCG' ? '20%' : bucket === 'debtSTCG' || bucket === 'foreignSTCG' ? `${slabRatePct}% slab` : '12.5%'
    return {
      bucket, label: BUCKET_LABEL[bucket], rateLabel,
      rawGain: raw[bucket], exemption, setOff: setOffAmt, lossUsed,
      // A loss is never taxable: what set-off used shows as Loss used, the rest as carried to next FY.
      taxable: Math.max(0, setOff.final[bucket]), tax: line ? line.tax : null,
    }
  }), [raw, setOff, taxResult, slabRatePct])

  const setOffLines = useMemo(() => {
    if (setOff.moves.length === 0) return [] as string[]
    const groups = new Map<string, { total: number; dests: Map<Bucket, number> }>()
    for (const m of setOff.moves) {
      const g = groups.get(m.from) ?? { total: 0, dests: new Map<Bucket, number>() }
      g.total += m.amount
      g.dests.set(m.to, (g.dests.get(m.to) ?? 0) + m.amount)
      groups.set(m.from, g)
    }
    return [...groups.entries()].map(([from, g]) => {
      const destStr = [...g.dests.entries()].map(([b, amt]) => `${formatINRFine(amt)} to ${BUCKET_LABEL[b]}`).join(', ')
      if (from === 'carryForwardLong' || from === 'carryForwardShort') {
        const lossType = from === 'carryForwardLong' ? 'long' : 'short'
        const sources = [...new Set(
          carryForwardLibRows
            .filter(r => r.lossType === lossType && selectedFY && r.fyStartDate < selectedFY.start_date && r.remaining > 0)
            .sort((a, b) => a.fyStartDate < b.fyStartDate ? -1 : 1)
            .map(r => fiscalYears.find(fy => fy.start_date === r.fyStartDate)?.label ?? r.fyStartDate)
        )].join(', ') || 'a prior FY'
        return `${formatINRFine(g.total)} ${lossType}-term carryforward from ${sources} used: ${destStr}.`
      }
      return `${formatINRFine(g.total)} ${BUCKET_LABEL[from as Bucket]} loss set off: ${destStr}.`
    })
  }, [setOff, carryForwardLibRows, selectedFY, fiscalYears])

  const newCarryForwardLine = useMemo(() => {
    const { shortTerm, longTerm } = setOff.newCarryForward
    const parts: string[] = []
    if (shortTerm > 0) parts.push(`${formatINRFine(shortTerm)} short-term`)
    if (longTerm > 0) parts.push(`${formatINRFine(longTerm)} long-term`)
    return parts.length === 0 ? null : `Carried to next FY: ${parts.join(', ')}.`
  }, [setOff])

  // Plain text for the Total Tax share button — walks the same data TaxBody
  // renders, in the same order (topline, then Breakdown's bucket/Gold
  // ETF/Dividends/Set-off/carry-forward groups).
  const taxShareText = useMemo(() => {
    const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + formatINRFine(Math.abs(n))
    const dividendTax = taxResult.lines.find(l => l.bucket === 'dividends')?.tax ?? 0
    const lines: string[] = [
      `Total Tax — ${selectedFY?.label ?? ''}`,
      '',
      `Tax: ${formatINRFine(taxResult.tax)}`,
      ...(surchargeBracket !== 'NONE' ? [`Surcharge @ ${SURCHARGE_RATE[surchargeBracket] * 100}%: ${formatINRFine(taxResult.surcharge)}`] : []),
      `Cess @ 4%: ${formatINRFine(taxResult.cess)}`,
      ...(schedule.interest >= 0.5 ? [`Interest: ${formatINRFine(schedule.interest)}`] : []),
      `Total: ${formatINRFine(total)}`,
      `Dividend TDS: −${formatINRFine(tds)}`,
      `Advance tax paid: −${formatINRFine(schedule.paid)}`,
      `${balanceLabel(schedule, 'Left to pay')}: ${formatINRFine(Math.abs(schedule.left))}`,
      '',
      'BREAKDOWN',
    ]
    for (const r of taxRows) {
      lines.push('', `${r.label} · ${r.rateLabel}`.toUpperCase())
      lines.push(`Raw gain: ${signed(r.rawGain)}`)
      if (r.exemption > 0) lines.push(`Exemption: −${formatINRFine(r.exemption)}`)
      if (r.setOff > 0) lines.push(`Loss set off: −${formatINRFine(r.setOff)}`)
      if (r.lossUsed > 0) lines.push(`Loss used: ${formatINRFine(r.lossUsed)}`)
      lines.push(`Taxable: ${formatINRFine(r.taxable)}`)
      if (r.tax !== null) lines.push(`Tax: ${formatINRFine(r.tax)}`)
    }
    if (goldEtf.hasActivity) {
      lines.push('', 'GOLD ETF')
      lines.push(`LTCG: ${signed(goldEtf.ltcg)}`)
      lines.push(`STCG: ${signed(goldEtf.stcg)}`)
    }
    lines.push('', `Dividends · ${slabRatePct}% slab`.toUpperCase())
    lines.push(`Taxable: ${formatINRFine(computed.dividendIncome)}`)
    lines.push(`Tax: ${formatINRFine(dividendTax)}`)
    if (setOffLines.length > 0) lines.push('', 'SET-OFF', ...setOffLines)
    if (newCarryForwardLine) lines.push('', newCarryForwardLine)
    return lines.join('\n')
  }, [selectedFY, taxResult, surchargeBracket, tds, schedule, total, taxRows, goldEtf, slabRatePct, computed.dividendIncome, setOffLines, newCarryForwardLine])

  async function shareTax() {
    if (navigator.share) {
      await navigator.share({ title: `Total Tax — ${selectedFY?.label ?? ''}`, text: taxShareText })
    } else {
      await navigator.clipboard.writeText(taxShareText)
    }
  }

  const harvestingData = useMemo(() => {
    if (!fyRange) return { unrealisedLoss: null as number | null }
    const asOf = todayISO()
    const positions: UnrealisedPosition[] = []
    for (const [symbol, txns] of stockMap) {
      if (netStockQty(txns) <= 0) continue
      positions.push(...computeStockGains(txns, symbol, cmps[symbol] ?? null, fyRange, asOf).unrealised)
    }
    for (const [fundId, txns] of mfMap) {
      const fund = mfFunds.find(f => f.id === fundId)
      if (fund && mfAssetClass(fund) === 'debt') continue
      const nav = fund ? mfNavs[fund.scheme_code] ?? null : null
      positions.push(...computeMFGains(txns, fundId, 'equity', null, nav, fyRange, asOf).unrealised)
    }
    const pricesAvailable = Object.keys(cmps).length > 0 || Object.keys(mfNavs).length > 0
    const unrealisedLoss = pricesAvailable
      ? positions.filter(p => p.gain !== null && p.gain < 0).reduce((s, p) => s + (p.gain ?? 0), 0)
      : null
    return { unrealisedLoss }
  }, [fyRange, stockMap, mfMap, mfFunds, cmps, mfNavs])

  /** The reason it was not saved, or null. */
  async function savePaid(fy: FiscalYear, key: MilestoneKey, amount: number): Promise<string | null> {
    return (await saveAdvanceTaxPaid(fy.id, key, amount).catch(() => ({ error: 'Network error — try again' }))).error
  }

  return (
    <div style={{ background: 'var(--bg-primary)', minHeight: '100dvh', paddingBottom: 'calc(env(safe-area-inset-bottom,0px) + 88px)' }}>

      {/* Header */}
      <div className="sticky top-0 z-10 backdrop-blur-xl px-4 pb-3"
           style={{ background: 'var(--bg-nav)', paddingTop: 'max(env(safe-area-inset-top,0px), 16px)' }}>
        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-1">
            <button
              onClick={() => router.push('/portfolio')}
              className="tap-area flex items-center justify-center flex-shrink-0"
              style={{ width: 32, height: 32, marginLeft: -6, color: 'var(--accent)' }}
              aria-label="Back to Portfolio">
              <svg width="10" height="16" viewBox="0 0 9 14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <path d="M7 1L1 7l6 6" />
              </svg>
            </button>
            <h1 className="text-display font-bold">Tax</h1>
          </div>
          <div className="flex items-center gap-2">
            <FYPicker fiscalYears={fiscalYears} selectedFY={selectedFY} onSelect={fy => setSelectedId(fy.id)} />
            <UserMenu />
          </div>
        </div>
      </div>

      <div style={{ height: 12 }} />
      <div className="flex items-center justify-between px-4" style={{ minHeight: 44 }}>
        <span className="text-body" style={{ color: 'var(--text-2)' }}>Slab rate</span>
        <SlabRateSelect value={slabRatePct} onChange={setSlabRatePct} />
      </div>
      <div className="flex items-center justify-between px-4" style={{ minHeight: 44 }}>
        <span className="text-body" style={{ color: 'var(--text-2)' }}>Surcharge</span>
        <SurchargeSelect value={surchargeBracket} onChange={setSurchargeBracket} />
      </div>
      <div style={{ height: 12 }} />

      {selectedFY && showSchedule && (
        <Section title="Advance Tax" sectionKey="advance" expanded={expanded} onToggle={toggle}
                 value={<>
                   <span className="text-subheadline font-normal">{balanceLabel(schedule, 'Left')}</span>{' '}
                   <Num amount={schedule.left} />
                 </>}>
          <InstalmentsBody rows={schedule.rows} onEdit={setEditingMilestone} />
        </Section>
      )}

      <Section title="Total Tax" sectionKey="tax" expanded={expanded} onToggle={toggle}
               value={<Num amount={total} align />}>
        <TaxBody
          rows={taxRows}
          goldEtf={goldEtf}
          dividendIncome={computed.dividendIncome}
          dividendRateLabel={`${slabRatePct}% slab`}
          dividendTax={taxResult.lines.find(l => l.bucket === 'dividends')?.tax ?? 0}
          setOffLines={setOffLines}
          newCarryForwardLine={newCarryForwardLine}
          tax={taxResult.tax}
          surcharge={taxResult.surcharge}
          surchargeBracket={surchargeBracket}
          cess={taxResult.cess}
          interest={schedule.interest}
          total={total}
          tdsCredit={tds}
          advancePaid={schedule.paid}
          balanceLabel={balanceLabel(schedule, 'Left to pay')}
          balance={Math.abs(schedule.left)}
          onShare={shareTax}
        />
      </Section>

      <Section title="Harvesting" sectionKey="harvesting" expanded={expanded} onToggle={toggle}
               value={<Num amount={LTCG_EXEMPTION - setOff.exemptionApplied} align />}>
        <HarvestingBody
          exemptionUsed={setOff.exemptionApplied}
          unrealisedLoss={harvestingData.unrealisedLoss}
        />
      </Section>

      {editingRow && selectedFY && (
        <PaidAmountSheet
          row={editingRow}
          onClose={() => setEditingMilestone(null)}
          onSave={amount => savePaid(selectedFY, editingRow.key, amount)}
        />
      )}
    </div>
  )
}

// ── Edit paid-amount sheet ───────────────────────────────────────────────────

function PaidAmountSheet({ row, onClose, onSave }: {
  row:    ScheduleRow
  onClose: () => void
  onSave: (amount: number) => Promise<string | null>
}) {
  const [value, setValue]   = useState(row.paid ? String(row.paid) : '')
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState<string | null>(null)

  // Lock body scroll while the sheet is open — matches AddTxnModal. Without
  // this, iOS auto-scrolls the page to keep the focused input visible at the
  // same time this sheet's own viewport-following position moves it — the two
  // fight each other and split the sheet across the screen.
  useEffect(() => {
    const scrollY = window.scrollY
    document.body.style.position = 'fixed'
    document.body.style.width = '100%'
    return () => {
      document.body.style.position = ''
      document.body.style.width = ''
      window.scrollTo(0, scrollY)
    }
  }, [])

  async function handleSave() {
    setSaving(true)
    setError(null)
    const err = await onSave(parseFloat(value) || 0)
    setSaving(false)
    if (err) setError(err)
    else onClose()
  }

  return (
    <KeyboardSheet
      title={row.label}
      left={<button onClick={onClose} className="text-accent text-headline" style={{ minHeight: 44 }}>Cancel</button>}
      right={<Button variant="secondary" onClick={handleSave} loading={saving} style={{ minHeight: 44 }}>Save</Button>}
      onClose={onClose}>
      <SheetRow label="Share" amount={row.share} />
      {row.unpaid   >= 0.5 && <SheetRow label="Unpaid"    amount={row.unpaid} />}
      {row.interest >= 0.5 && <SheetRow label="Interest"  amount={row.interest} />}
      {row.ahead    >= 0.5 && <SheetRow label="Paid ahead" amount={-row.ahead} />}
      <SheetRow label="Total Due" amount={row.totalDue} bold />

      <div className="flex items-center justify-between px-5 py-4">
        <p className="text-body">Paid</p>
        <input
          type="number" inputMode="decimal"
          value={value} onChange={e => setValue(e.target.value)}
          className="text-headline font-semibold tabnum text-right outline-none rounded-xl px-3 py-1.5 w-36"
          style={{ background: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}
          autoFocus
        />
      </div>
      {error && <p role="alert" className="px-5 pb-3 text-subheadline text-negative">{error}</p>}
    </KeyboardSheet>
  )
}

function SheetRow({ label, amount, bold }: { label: string; amount: number; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between px-5" style={{ minHeight: 44 }}>
      <span className={bold ? 'text-headline font-bold' : 'text-body'}>{label}</span>
      <span className={`tabnum ${bold ? 'text-headline font-bold' : 'text-body'}`}><Num amount={amount} signed={amount < 0} /></span>
    </div>
  )
}
