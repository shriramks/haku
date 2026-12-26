'use client'

import { useState, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { formatINRFull, formatPriceNum, formatPnLFull, trimPct, getGainColor } from '@/lib/formatter'
import UserMenu from '@/components/UserMenu'
import EmptyState from '@/components/EmptyState'
import { allocateSGBBatches, goldDisplayName, goldMeta } from '@/lib/sgb-compute'
import { TxnRow, sgbToDisplayTxn } from '@/components/EditableTxnRow'
import type { SGBTransaction } from '@/lib/portfolio-types'

interface Props {
  batchKey: string
  /** Names the header and outlives the batch: its last purchase can be deleted while the page is open. */
  goldType: SGBTransaction['gold_type']
  /** Every gold transaction, not just this batch's: a sale can draw from several batches. */
  transactions: SGBTransaction[]
  goldPrice: number | null   // INR per gram, from stock_prices (null until the first Prices tap on Portfolio)
}

function groupByMonth(txns: SGBTransaction[]) {
  const map = new Map<string, SGBTransaction[]>()
  for (const t of txns) {
    const key = new Date(t.trade_date + 'T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
    ;(map.get(key) ?? map.set(key, []).get(key)!).push(t)
  }
  return Array.from(map.entries()).map(([month, items]) => ({ month, items }))
}

export default function GoldDetailClient({ batchKey, goldType, transactions, goldPrice }: Props) {
  const router = useRouter()

  // Gone once its last purchase is deleted or moved to another month: shown empty until the user leaves.
  const batch = useMemo(
    () => allocateSGBBatches(transactions, goldPrice).find(b => b.key === batchKey) ?? {
      key: batchKey, transactions: [], trades: [], grams: 0, invested: 0, maturityDate: null,
      currentValue: null, gain: null, xirr: null, goldType, name: null,
    },
    [batchKey, goldType, transactions, goldPrice]
  )

  const sortedTxns = useMemo(
    () => [...batch.transactions].sort((a, b) => b.trade_date.localeCompare(a.trade_date)),
    [batch]
  )
  const grouped = useMemo(() => groupByMonth(sortedTxns), [sortedTxns])

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg-primary)', paddingBottom: 'calc(env(safe-area-inset-bottom,0px) + 88px)' }}>
      {/* Header */}
      <div className="sticky top-0 z-10 backdrop-blur-xl"
           style={{ background: 'var(--bg-nav)', paddingTop: 'max(env(safe-area-inset-top,0px), 16px)' }}>
        <div className="flex items-center justify-between px-4 pb-3">
          <button onClick={() => router.push('/portfolio')}
                  className="flex items-center gap-1 text-body flex-shrink-0"
                  style={{ color: 'var(--accent)', minWidth: 60, minHeight: 44 }}>
            <svg width="9" height="14" viewBox="0 0 9 14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M7 1L1 7l6 6" /></svg>
            Portfolio
          </button>
          <span className="text-headline font-semibold">{goldType === 'sgb' ? 'SGB' : 'Physical'}</span>
          <div style={{ minWidth: 60 }} className="flex justify-end">
            <UserMenu />
          </div>
        </div>
      </div>

      {/* Batch title */}
      <div className="px-4" style={{ paddingTop: 18, paddingBottom: 4 }}>
        <p className="text-title-1 font-bold leading-tight" style={{ color: 'var(--text-primary)' }}>
          {goldDisplayName(batch)}
        </p>
        <p className="text-subheadline tabnum mt-1" style={{ color: 'var(--text-muted)' }}>
          {goldMeta(batch)}
        </p>
      </div>

      {/* Summary */}
      <div className="px-4" style={{ paddingTop: 8 }}>
        <DetailRow label="Current Value" value={batch.currentValue != null ? formatINRFull(batch.currentValue) : '—'} />
        <DetailRow label="Invested Value" value={formatINRFull(batch.invested)} />
        <DetailRow
          label="Current Return"
          value={formatPnLFull(batch.gain)}
          valueColor={getGainColor(batch.gain)}
        />
        <DetailRow
          label="XIRR p.a."
          value={batch.xirr != null ? `${trimPct(Math.abs(batch.xirr * 100))}%` : '—'}
          valueColor={getGainColor(batch.xirr)}
        />
        <DetailRow label="Gold Price / g" value={goldPrice != null ? formatPriceNum(goldPrice) : '—'} last />
      </div>

      {/* Transactions */}
      <div className="flex items-baseline justify-between px-4" style={{ paddingTop: 24, paddingBottom: 6 }}>
        <span className="label-section">Transactions</span>
        <span className="text-subheadline tabnum" style={{ color: 'var(--text-2)' }}>{sortedTxns.length}</span>
      </div>

      {sortedTxns.length === 0 ? (
        <EmptyState>No transactions yet.</EmptyState>
      ) : (
        grouped.map(({ month, items }) => (
          <div key={month}>
            <div className="px-4 py-1.5" style={{ background: 'var(--section-tint)' }}>
              <span className="label-section">{month}</span>
            </div>
            {items.map(t => (
              <TxnRow key={t.id}
                txn={sgbToDisplayTxn(t)}
                showAssetTag={false}
              />
            ))}
          </div>
        ))
      )}
    </div>
  )
}

function DetailRow({ label, value, valueColor, last: _last }: {
  label: string; value: string; valueColor?: string; last?: boolean
}) {
  return (
    <div className="flex items-center justify-between py-3" style={{ minHeight: 52 }}>
      <p className="text-body" style={{ color: 'var(--text-2)' }}>{label}</p>
      <p className="text-headline font-semibold tabnum text-right" style={{ color: valueColor ?? 'var(--text-primary)' }}>
        {value}
      </p>
    </div>
  )
}
