'use client'
import { useState } from 'react'
import { setRiskMultiplier } from '@/app/actions'
import type { BuyBand } from '@/lib/types'
import BottomSheet from '@/components/BottomSheet'
import SheetHeader from '@/components/SheetHeader'
import { LabeledInput } from '@/components/LabeledInput'

export default function RiskOverlaySheet({ band, onClose }: {
  band: BuyBand | null
  onClose: () => void
}) {
  const [value, setValue] = useState(band?.risk_multiplier != null ? String(band.risk_multiplier) : '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const parsed = parseFloat(value.trim())
  const isValid = Number.isFinite(parsed) && parsed > 0 && parsed < 1
  const showWarning = value.trim() !== '' && !isValid

  async function write(multiplier: number | null) {
    if (!band) return
    setSaving(true)
    setError(null)
    const res = await setRiskMultiplier(band.id, multiplier).catch(() => ({ error: 'Network error — try again' }))
    setSaving(false)
    if (res.error) setError(res.error)
    else onClose()
  }

  /**
   * Only a value between 0 and 1 is saved. Blank never clears the overlay (a number field also reports unreadable
   * text as blank): Remove Overlay does.
   */
  function save() {
    if (isValid) write(parsed)
  }

  return (
    <BottomSheet onClose={onClose}>
      <SheetHeader
        title="Risk Overlay"
        left={<button onClick={onClose} className="text-accent text-headline" style={{ minHeight: 44 }}>Cancel</button>}
        right={
          <button onClick={save} disabled={saving || !isValid}
            className="text-accent text-headline font-semibold disabled:opacity-40" style={{ minHeight: 44 }}>
            {saving ? '…' : 'Save'}
          </button>
        }
      />
      <div className="px-5 pt-4 pb-3">
        <p className="text-subheadline" style={{ color: 'var(--text-muted)', lineHeight: 1.55 }}>
          Risk Overlay adjusts buy bands when a known stock-specific or sector-specific risk may impair earnings durability, valuation multiple, or business model stability.
        </p>
      </div>
      <div className="px-5 pb-4">
        <LabeledInput
          label="Multiplier (0–1 · e.g. 0.85 = 15% discount)"
          value={value}
          onChange={setValue}
          placeholder="e.g. 0.85"
          step="0.01"
          autoFocus
          invalid={showWarning}
          onEnter={save}
        />
        {showWarning && (
          <p className="text-subheadline mt-1.5" style={{ color: 'var(--c-warning)' }}>
            Enter a value between 0 and 1.
          </p>
        )}
        {error && <p role="alert" className="text-subheadline mt-1.5 text-negative">{error}</p>}
      </div>
      {band?.risk_multiplier != null && band.risk_multiplier !== 1 && (
        <div className="px-5">
          <button
            onClick={() => write(null)}
            disabled={saving}
            className="w-full py-3 rounded-xl text-body font-medium text-negative disabled:opacity-40"
            style={{ background: 'color-mix(in srgb, var(--c-negative) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--c-negative) 18%, transparent)' }}>
            Remove Overlay
          </button>
        </div>
      )}
    </BottomSheet>
  )
}
