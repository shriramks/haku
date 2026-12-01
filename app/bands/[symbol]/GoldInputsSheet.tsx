'use client'
import { goldStoredState, goldZone, type GoldSignal, type GoldZone } from '@/lib/gold-bands'
import type { BuyBand } from '@/lib/types'
import { priceFormatter } from '@/lib/formatter'
import BottomSheet from '@/components/BottomSheet'
import SheetHeader from '@/components/SheetHeader'
import { DetailRow } from '@/components/detail-rows'

export const GOLD_ZONE_LABEL: Record<GoldZone, string> = {
  DEEP_VALUE: 'Deep value zone', BUY: 'Buy zone', MID: 'Mid zone', TRIM: 'Trim zone',
}
const SIGNAL_LABEL: Record<GoldSignal, string> = { WAIT: 'Wait', ADD_SLOWLY: 'Add slowly', ADD_AGGRESSIVELY: 'Add aggressively' }

const pct = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n * 100).toFixed(1)}%`

/** The zone a gold ETF band row is in at its price, or null before the first Regen Bands (playbook Part E). */
export function goldBandZone(band: BuyBand | null, cmp: number | null): GoldZone | null {
  if (!band || cmp == null || band.buy_low == null || band.buy_high == null || band.trim_price == null) return null
  return goldZone(cmp, band.buy_low, band.buy_high, band.trim_price)
}

/** Read-only: the stored inputs behind the gold ETF's bands. Regen Bands is the only way to refresh them. */
export default function GoldInputsSheet({ band, onClose }: { band: BuyBand | null; onClose: () => void }) {
  const state = band ? goldStoredState({
    index_level: band.index_level, gold_per_gram: band.gold_per_gram ?? null, trend_cmp: band.trend_cmp ?? null,
    trend_ma200w: band.trend_ma200w ?? null, trend_high_52w: band.trend_high_52w ?? null,
  }) : null
  const fmt = priceFormatter('INR').num
  const updated = band?.generated_at
    ? new Date(band.generated_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    : '—'

  return (
    <BottomSheet onClose={onClose}>
      <SheetHeader
        title="Gold inputs"
        left={<button onClick={onClose} className="text-accent text-headline" style={{ minHeight: 44 }}>Close</button>}
      />
      {band && state ? (
        <div className="pb-4">
          <DetailRow label="Trend fund price (GOLDBEES)" value={fmt(band.trend_cmp!)} />
          <DetailRow label="200-week average" value={fmt(band.trend_ma200w!)} />
          <DetailRow label="Distance from average" value={pct(state.d)} />
          <DetailRow label="52-week high" value={fmt(band.trend_high_52w!)} />
          <DetailRow label="Below 52-week high" value={pct(state.pullback)} />
          <DetailRow label="Nifty 50" value={band.index_level!.toLocaleString('en-IN', { maximumFractionDigits: 0 })} />
          <DetailRow label="Gold per gram" value={band.gold_per_gram!.toLocaleString('en-IN', { maximumFractionDigits: 0 })} />
          <DetailRow label="Nifty / gold" value={state.ratio.toFixed(2)} />
          <DetailRow label="Signal" value={SIGNAL_LABEL[state.signal]} />
          <DetailRow label="Updated" value={updated} />
        </div>
      ) : (
        <p className="px-5 pb-6 text-body" style={{ color: 'var(--text-2)' }}>No inputs yet — Regen Bands</p>
      )}
    </BottomSheet>
  )
}
