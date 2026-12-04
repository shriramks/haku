'use client'
import { useState, useTransition, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { runPool } from '@/lib/run-pool'
import { LoadingSpinner } from '@/components/LoadingSpinner'
import type { StockRow, BuyBand, FiscalYear } from '@/lib/types'
import { effectiveBands } from '@/lib/band-calculator'
import FYPicker from '@/components/FYPicker'
import UserMenu from '@/components/UserMenu'
import { RefreshIcon, SparkleIcon, ChevronRightIcon, YieldIcon } from '@/components/icons'
import KeyboardSheet from '@/components/KeyboardSheet'
import { RowShell, RowSymbol } from '@/components/StockListRow'
import { priceFormatter } from '@/lib/formatter'
import { resolveCmp, type StockPriceInfo } from '@/lib/resolve-cmp'
import { revalidateBuyBands, refreshBandPrices } from '@/app/actions'

// Mini 3-zone band bar for list rows (deep · buy · mid — no trim zone, matches BandBar)
function MiniBar({ buyLow, buyHigh, midHigh, cmp }: {
  buyLow: number; buyHigh: number; midHigh: number; cmp: number | null
}) {
  const min = buyLow * 0.85
  const max = midHigh * 1.12
  const range = max - min
  const p = (v: number) => Math.max(0, ((v - min) / range) * 100)

  const dW = p(buyLow)
  const bW = p(buyHigh) - dW
  const mW = 100 - dW - bW
  // Allow marker to reach right edge when CMP is in trim territory
  const cmpX = cmp != null ? Math.min(100, p(cmp)) : null

  return (
    <div style={{ position: 'relative' }}>
      <div style={{ display: 'flex', height: 7, borderRadius: 4, overflow: 'hidden', gap: 1.5 }}>
        <div style={{ width: `${dW}%`, background: 'var(--signal-deep)', opacity: 0.65 }} />
        <div style={{ width: `${bW}%`, background: 'var(--signal-buy)' }} />
        <div style={{ width: `${mW}%`, background: 'var(--signal-hold)' }} />
      </div>
      {cmpX !== null && (
        <div style={{
          position: 'absolute', top: -4, left: `${cmpX}%`,
          transform: 'translateX(-50%)',
          width: 3, height: 13, borderRadius: 2,
          background: 'var(--text-primary)', opacity: 0.85,
        }} />
      )}
    </div>
  )
}

interface Props {
  rows: StockRow[]
  bands: BuyBand[]
  fiscalYears: FiscalYear[]
  selectedFY: FiscalYear | null
  /** Quote currency by symbol; a symbol not listed is INR. */
  currencies: Record<string, string>
  /** Saved prices by symbol; shown ahead of the band's own, as on Portfolio. */
  savedPrices: Record<string, StockPriceInfo>
}

/** A stored yield (0.0712) as the % typed and shown (7.12). */
const toPercent = (decimal: number | string) => String(Number((Number(decimal) * 100).toFixed(2)))

/** How many band requests run together. */
const AT_ONCE = 3

async function regenBands(symbol: string): Promise<boolean> {
  const res = await fetch(`/api/bands/generate/${encodeURIComponent(symbol)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'bands' }),
  })
  const json = await res.json()
  return res.ok && !!json.band
}

export default function BandsClient({ rows, bands, fiscalYears, selectedFY, currencies, savedPrices }: Props) {
  const router = useRouter()
  const [refreshingAll, setRefreshingAll] = useState(false)
  const [regeneratingAll, setRegeneratingAll] = useState(false)
  const [regenDone, setRegenDone] = useState(0)
  // Switching FY changes the URL and takes the next server render.
  const [switching, startSwitch] = useTransition()
  const [picked, setPickedFY] = useState<FiscalYear | null>(null)
  const [actionError, setActionError] = useState('')
  const [showYieldSheet, setShowYieldSheet] = useState(false)
  // The India 10Y yield as typed, in %. Empty until read, so a failed read can never be saved over it.
  const [riskFree, setRiskFree] = useState('')
  const [savingRiskFree, setSavingRiskFree] = useState(false)
  const [riskFreeError, setRiskFreeError] = useState('')

  async function refreshAllCMP() {
    setRefreshingAll(true)
    setActionError('')
    try {
      // Every symbol's price is saved. Index bands (a stored index_pe) are then regenerated
      // too: their CMP and PE must move together, never fresh CMP against a stale PE.
      const indexSet = new Set(bands.filter(b => b.index_pe != null).map(b => b.symbol))
      const { failed } = await refreshBandPrices(rows.map(r => r.symbol))
      const notRefreshed = new Set(failed)

      const indexRows = rows.map(r => r.symbol).filter(s => indexSet.has(s) && !notRefreshed.has(s))
      for (const symbol of await runPool(indexRows, AT_ONCE, regenBands)) notRefreshed.add(symbol)
      await revalidateBuyBands()
      router.refresh()

      if (notRefreshed.size > 0) {
        setActionError(
          notRefreshed.size === 1
            ? `Failed to refresh CMP for ${[...notRefreshed][0]}`
            : `Failed to refresh CMP for ${notRefreshed.size} stocks`
        )
      }
    } catch {
      setActionError('Failed to refresh CMP for all stocks')
    } finally {
      setRefreshingAll(false)
    }
  }

  async function regenAllBands() {
    setRegeneratingAll(true)
    setRegenDone(0)
    setActionError('')
    try {
      const failed = await runPool(rows.map(r => r.symbol), AT_ONCE, regenBands, setRegenDone)
      if (failed.length > 0) setActionError(`Failed to regen bands for ${failed.join(', ')}`)
      await revalidateBuyBands()
      router.refresh()
    } catch {
      setActionError('Could not reload the bands')
    } finally {
      setRegeneratingAll(false)
    }
  }

  function switchFY(fy: FiscalYear) {
    startSwitch(() => {
      setPickedFY(fy)
      router.replace(`/bands?fy=${encodeURIComponent(fy.label)}`, { scroll: false })
    })
  }

  async function openYieldSheet() {
    setShowYieldSheet(true)
    setRiskFreeError('')
    setRiskFree('')
    try {
      const res = await fetch('/api/settings/gemini-key')
      const json = await res.json()
      if (!res.ok || json.riskFree == null) throw new Error('not read')
      setRiskFree(toPercent(json.riskFree))
    } catch {
      setRiskFreeError('Could not load')
    }
  }

  async function saveRiskFree() {
    setSavingRiskFree(true)
    setRiskFreeError('')
    try {
      const res = await fetch('/api/settings/gemini-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ riskFree: Number((Number(riskFree) / 100).toFixed(4)) }),
      })
      const json = await res.json()
      if (!res.ok) {
        setRiskFreeError(json.error ?? 'Failed to save')
      } else {
        setShowYieldSheet(false)
      }
    } catch {
      setRiskFreeError('Network error')
    }
    setSavingRiskFree(false)
  }

  const sortedRows = useMemo(() => [...rows].sort((a, b) => a.symbol.localeCompare(b.symbol)), [rows])

  const fyParam = selectedFY ? `?fy=${encodeURIComponent(selectedFY.label)}` : ''

  return (
    <div style={{ minHeight: '100dvh', paddingBottom: 'calc(env(safe-area-inset-bottom,0px) + 88px)' }}>
      {/* Header */}
      <div
        className="sticky top-0 z-10 backdrop-blur-xl px-4 pb-3"
        style={{
          background: 'var(--bg-nav)',
          paddingTop: 'max(env(safe-area-inset-top,0px), 16px)',
        }}>
        <div className="flex items-center justify-between pt-1">
          <h1 className="text-display font-bold">Buy Bands</h1>
          <div className="flex items-center gap-2">
            <FYPicker
              fiscalYears={fiscalYears}
              selectedFY={switching ? picked : selectedFY}
              onSelect={switchFY}
            />
            <UserMenu
              extraSections={[
                {
                  title: 'Valuation',
                  items: [
                    {
                      label: 'Set 10Y Yield',
                      icon: <YieldIcon className="w-5 h-5" />,
                      onClick: openYieldSheet,
                    },
                  ],
                },
              ]}
            />
          </div>
        </div>
      </div>

      {/* Global actions */}
      <div className="px-4">
        <div className="flex items-center justify-end gap-2 py-2">
          <button onClick={refreshAllCMP} disabled={refreshingAll || regeneratingAll}
            className="flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 text-accent text-subheadline rounded-xl px-3 py-2"
            style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border)', minHeight: 44 }}>
            <RefreshIcon className={`w-3.5 h-3.5 ${refreshingAll ? 'animate-spin' : ''}`} />
            {refreshingAll ? 'Refreshing…' : 'Refresh CMP'}
          </button>
          <button onClick={regenAllBands} disabled={regeneratingAll || refreshingAll}
            className="flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 text-accent text-subheadline rounded-xl px-3 py-2"
            style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border)', minHeight: 44 }}>
            <SparkleIcon className={`w-3.5 h-3.5 ${regeneratingAll ? 'animate-spin' : ''}`} />
            {regeneratingAll ? `Regenerating ${regenDone}/${rows.length}` : 'Regen Bands'}
          </button>
        </div>
        {actionError && (
          <p className="pb-3 text-subheadline text-negative text-right">{actionError}</p>
        )}
      </div>

      {/* Stock rows */}
      <div>
        {switching ? (
          <div className="flex justify-center py-16"><LoadingSpinner /></div>
        ) : sortedRows.map((row) => {
          const band      = bands.find(b => b.symbol === row.symbol)
          const isDone    = row.remaining <= 0
          // effectiveBands applies the risk overlay so the list bar matches
          // detail/tranches — never read raw buy_low/buy_high here.
          const { buyLow, buyHigh, midHigh, trimPrice } = effectiveBands(band ?? null)
          const cmp       = resolveCmp(row.symbol, savedPrices, band?.cmp)
          const hasBands  = buyLow != null && trimPrice != null

          return (
            <RowShell
              key={row.symbol}
              onClick={() => router.push(`/bands/${encodeURIComponent(row.symbol)}${fyParam}`)}
              dim={isDone}
            >
              <div className="flex items-center gap-3">
                {/* Ticker */}
                <div className="flex-shrink-0 overflow-hidden" style={{ width: 112 }}>
                  <RowSymbol symbol={row.symbol} />
                </div>

                {/* Mini bar */}
                <div className="flex-1 min-w-0">
                  {hasBands ? (
                    <MiniBar
                      buyLow={buyLow!} buyHigh={buyHigh!}
                      midHigh={midHigh!}
                      cmp={cmp}
                    />
                  ) : (
                    <div style={{ height: 7, borderRadius: 4, background: 'var(--bg-tertiary)' }} />
                  )}
                </div>

                {/* CMP */}
                {cmp != null ? (
                  <p className="text-headline font-bold tabnum flex-shrink-0" style={{ color: 'var(--text-primary)' }}>
                    {priceFormatter(currencies[row.symbol]).num(cmp)}
                  </p>
                ) : (
                  <p className="text-subheadline flex-shrink-0" style={{ color: 'var(--text-2)' }}>No CMP</p>
                )}

                <ChevronRightIcon className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--text-faint)' }} />
              </div>
            </RowShell>
          )
        })}
      </div>

      {showYieldSheet && (
        <KeyboardSheet title="Set 10Y Yield" onClose={() => setShowYieldSheet(false)}
          left={<button onClick={() => setShowYieldSheet(false)} className="text-accent text-headline" style={{ minHeight: 44 }}>Cancel</button>}
          right={
            <button onClick={saveRiskFree} disabled={savingRiskFree || !(Number(riskFree) > 0)}
              className="text-accent text-headline font-semibold disabled:opacity-40" style={{ minHeight: 44 }}>
              {savingRiskFree ? 'Saving…' : 'Save'}
            </button>
          }>
          <div className="px-5 pt-4 pb-4">
            <p className="label-field mb-2">India 10Y yield</p>
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="0.01"
                inputMode="decimal"
                aria-label="India 10Y yield, percent"
                value={riskFree}
                onChange={e => setRiskFree(e.target.value)}
                className="flex-1 min-w-0 px-4 py-3.5 rounded-2xl text-headline tabnum outline-none"
                style={{ background: 'var(--bg-tertiary)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}
                autoFocus
              />
              <span className="text-headline" style={{ color: 'var(--text-2)' }}>%</span>
            </div>
            {riskFreeError && <p className="text-subheadline text-negative mt-2">{riskFreeError}</p>}
          </div>
        </KeyboardSheet>
      )}
    </div>
  )
}
