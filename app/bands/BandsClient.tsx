'use client'
import { useState, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { getSupabaseBrowser } from '@/lib/supabase-browser'
import type { StockRow, BuyBand, FiscalYear } from '@/lib/types'
import { effectiveBands } from '@/lib/band-calculator'
import FYPicker from '@/components/FYPicker'
import UserMenu from '@/components/UserMenu'
import { RefreshIcon, SparkleIcon, ChevronRightIcon, YieldIcon } from '@/components/icons'
import BottomSheet from '@/components/BottomSheet'
import SheetHeader from '@/components/SheetHeader'
import { RowShell, RowSymbol } from '@/components/StockListRow'
import { priceFormatter } from '@/lib/formatter'
import { resolveCmp, type StockPriceInfo } from '@/lib/resolve-cmp'
import { revalidateBuyBands, refreshStockPrices } from '@/app/actions'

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
  fyId: string
  fiscalYears: FiscalYear[]
  selectedFY: FiscalYear | null
  investabilities: { symbol: string; investable: boolean; total_score: number }[]
  /** Quote currency by symbol; a symbol not listed is INR. */
  currencies: Record<string, string>
  /** Saved prices by symbol; shown ahead of the band's own, as on Portfolio. */
  savedPrices: Record<string, StockPriceInfo>
}

export default function BandsClient({ rows, bands: initialBands, fyId, fiscalYears, selectedFY, investabilities, currencies, savedPrices }: Props) {
  const router = useRouter()
  const [bands, setBands] = useState(initialBands)
  const [prices, setPrices] = useState(savedPrices)
  const [week52, setWeek52] = useState<Record<string, { low: number | null; high: number | null }>>(() => {
    const init: Record<string, { low: number | null; high: number | null }> = {}
    for (const b of initialBands) {
      if (b.week_52_low != null || b.week_52_high != null)
        init[b.symbol] = { low: b.week_52_low, high: b.week_52_high }
    }
    return init
  })
  const [refreshingAll, setRefreshingAll] = useState(false)
  const [regeneratingAll, setRegeneratingAll] = useState(false)
  const [actionError, setActionError] = useState('')
  const [showYieldSheet, setShowYieldSheet] = useState(false)
  const [riskFree, setRiskFree] = useState('0.07')
  const [savingRiskFree, setSavingRiskFree] = useState(false)
  const [riskFreeError, setRiskFreeError] = useState('')

  // Fetches CMP + 52W for the given symbols and persists to stock_prices + buy_bands + local state.
  async function fetchAndSaveCmp(symbols: string[]) {
    if (symbols.length === 0) return
    // Server action: fetches the prices and saves them to stock_prices (shared with Portfolio, #151).
    const data = await refreshStockPrices(symbols)
    if (!data) return
    const sb = getSupabaseBrowser()

    if (data.prices) {
      const fetchedAt = new Date().toISOString()
      setPrices(prev => ({
        ...prev,
        ...Object.fromEntries(Object.entries(data.prices as Record<string, number>).map(([sym, cmp]) => [sym, { cmp, prevClose: null, fetchedAt }])),
      }))
      setBands(prev => prev.map(b => {
        const price = (data.prices as Record<string, number>)[b.symbol]
        return price != null ? { ...b, cmp: price } : b
      }))
    }
    if (data.week52) {
      setWeek52(prev => ({ ...prev, ...data.week52 }))
    }

    // One DB update per symbol combining both price and week52 fields
    const prices = data.prices as Record<string, number> | undefined
    const week52 = data.week52 as Record<string, { low: number | null; high: number | null }> | undefined
    const allSymbols = new Set([...Object.keys(prices ?? {}), ...Object.keys(week52 ?? {})])
    await Promise.all(
      Array.from(allSymbols).map(sym => {
        const patch: Record<string, unknown> = {}
        if (prices?.[sym] != null)                                  { patch.cmp = prices[sym] }
        if (week52?.[sym]?.low != null || week52?.[sym]?.high != null) { patch.week_52_low = week52![sym].low; patch.week_52_high = week52![sym].high }
        if (Object.keys(patch).length === 0) return Promise.resolve()
        return sb.from('buy_bands').update(patch).eq('symbol', sym)
      })
    )
    await revalidateBuyBands()
  }

  async function refreshAllCMP() {
    setRefreshingAll(true)
    setActionError('')
    try {
      // Every symbol's price is saved. Index bands (a stored index_pe) are then regenerated
      // too: their CMP and PE must move together, never fresh CMP against a stale PE.
      const indexSet = new Set(bands.filter(b => b.index_pe != null).map(b => b.symbol))
      const indexSyms = rows.map(r => r.symbol).filter(s => indexSet.has(s))

      await fetchAndSaveCmp(rows.map(r => r.symbol))

      for (const symbol of indexSyms) {
        const res = await fetch(`/api/bands/generate/${encodeURIComponent(symbol)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fyId, action: 'bands' }),
        })
        const json = await res.json()
        if (res.ok && json.band) {
          setBands(prev => prev.map(b => b.symbol === symbol ? json.band as BuyBand : b))
        }
      }
      if (indexSyms.length > 0) {
        await revalidateBuyBands()
        router.refresh()
      }
    } catch {
      setActionError('Failed to refresh CMP for all stocks')
    } finally {
      setRefreshingAll(false)
    }
  }

  async function regenAllBands() {
    setRegeneratingAll(true)
    setActionError('')

    const nextBands = new Map(bands.map(b => [b.symbol, b]))
    const failed: string[] = []

    for (const { symbol } of rows) {
      try {
        const res = await fetch(`/api/bands/generate/${encodeURIComponent(symbol)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fyId, action: 'bands' }),
        })
        const json = await res.json()
        if (!res.ok || !json.band) {
          failed.push(symbol)
          continue
        }
        nextBands.set(symbol, json.band as BuyBand)
      } catch {
        failed.push(symbol)
      }
    }

    setBands(prev => {
      const merged = prev.map(b => nextBands.get(b.symbol) ?? b)
      const knownSymbols = new Set(merged.map(b => b.symbol))
      for (const { symbol } of rows) {
        const nextBand = nextBands.get(symbol)
        if (nextBand && !knownSymbols.has(symbol)) merged.push(nextBand)
      }
      return merged
    })
    await revalidateBuyBands()
    router.refresh()

    if (failed.length > 0) {
      setActionError(
        failed.length === 1
          ? `Failed to regen bands for ${failed[0]}`
          : `Failed to regen bands for ${failed.length} stocks`
      )
    }

    setRegeneratingAll(false)
  }

  async function openYieldSheet() {
    setShowYieldSheet(true)
    setRiskFreeError('')
    try {
      const res = await fetch('/api/settings/gemini-key')
      const json = await res.json()
      if (json.riskFree != null) setRiskFree(String(json.riskFree))
    } catch {
      // keep current value
    }
  }

  async function saveRiskFree() {
    setSavingRiskFree(true)
    setRiskFreeError('')
    try {
      const res = await fetch('/api/settings/gemini-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ riskFree: riskFree.trim() }),
      })
      const json = await res.json()
      if (!res.ok) {
        setRiskFreeError(json.error ?? 'Failed to save')
      } else {
        if (json.riskFree != null) setRiskFree(String(json.riskFree))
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
              selectedFY={selectedFY}
              onSelect={fy => router.push(`/bands?fy=${encodeURIComponent(fy.label)}`)}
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
            {regeneratingAll ? 'Regenerating…' : 'Regen Bands'}
          </button>
        </div>
        {actionError && (
          <p className="pb-3 text-subheadline text-negative text-right">{actionError}</p>
        )}
      </div>

      {/* Stock rows */}
      <div>
        {sortedRows.map((row) => {
          const band      = bands.find(b => b.symbol === row.symbol)
          const isDone    = row.remaining <= 0
          // effectiveBands applies the risk overlay so the list bar matches
          // detail/tranches — never read raw buy_low/buy_high here.
          const { buyLow, buyHigh, midHigh, trimPrice } = effectiveBands(band ?? null)
          const cmp       = resolveCmp(row.symbol, prices, band?.cmp)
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
                  <p className="text-subheadline flex-shrink-0" style={{ color: 'var(--text-faint)' }}>No CMP</p>
                )}

                <ChevronRightIcon className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--text-faint)' }} />
              </div>
            </RowShell>
          )
        })}
      </div>

      {showYieldSheet && (
        <BottomSheet onClose={() => setShowYieldSheet(false)}>
          <SheetHeader
            title="Set 10Y Yield"
            left={<button onClick={() => setShowYieldSheet(false)} className="text-accent text-headline" style={{ minHeight: 44 }}>Cancel</button>}
            right={
              <button onClick={saveRiskFree} disabled={savingRiskFree || !riskFree.trim()}
                className="text-accent text-headline font-semibold disabled:opacity-40" style={{ minHeight: 44 }}>
                {savingRiskFree ? 'Saving…' : 'Save'}
              </button>
            }
          />
          <div className="px-5 pt-4">
            <p className="label-field mb-2">
              India 10Y yield
            </p>
            <input
              type="number"
              step="0.0001"
              inputMode="decimal"
              value={riskFree}
              onChange={e => setRiskFree(e.target.value)}
              className="w-full px-4 py-3.5 rounded-2xl text-headline outline-none"
              style={{ background: 'var(--bg-tertiary)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}
              autoFocus
            />
            <p className="text-subheadline mt-2" style={{ color: 'var(--text-muted)' }}>
              Enter as a decimal, for example `0.07` for 7%.
            </p>
            {riskFreeError && <p className="text-subheadline text-negative mt-2">{riskFreeError}</p>}
          </div>
        </BottomSheet>
      )}
    </div>
  )
}
