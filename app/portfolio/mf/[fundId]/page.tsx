import { redirect } from 'next/navigation'
import { getUserId, getMFFunds, getMFTransactions, getMFNavs } from '@/lib/data'
import { loadPortfolio } from '@/lib/load-portfolio'
import { dayMove } from '@/lib/price-day'
import { shortDate } from '@/lib/price-freshness'
import MFFundDetailClient from './MFFundDetailClient'

export default async function MFFundDetailPage({
  params,
}: {
  params: Promise<{ fundId: string }>
}) {
  const { fundId } = await params

  if (!(await getUserId())) redirect('/login')

  // Both come from lib/data.ts's unstable_cache-wrapped getters — filtering in
  // memory here avoids a fresh, uncached DB round trip on every fund-detail visit.
  const [mfFunds, mfTransactions] = await Promise.all([
    getMFFunds(),
    getMFTransactions(),
  ])

  const fund = mfFunds.find(f => f.id === fundId)
  if (!fund) redirect('/portfolio')
  const transactions = mfTransactions.filter(t => t.fund_id === fundId)

  // The same day's NAV as the Portfolio row; a fund no longer held is not in that read.
  const loaded = await loadPortfolio()
  const navInfo = loaded?.input.mfNavs[fund.scheme_code] ?? (await getMFNavs([fund.scheme_code]))[fund.scheme_code]
  const day = loaded?.input.day ?? null
  const move = dayMove(transactions, day, navInfo?.nav ?? null, loaded?.input.mfNavs[fund.scheme_code]?.prevNav ?? null)
  const behind = day?.stuck[fund.scheme_code] ?? day?.behind

  return (
    <>
      <MFFundDetailClient
        fund={fund}
        transactions={transactions}
        nav={navInfo?.nav ?? null}
        move={move}
        dayLabel={behind ? shortDate(behind) : '1D'}
        navDate={navInfo?.navDate ?? null}
      />
    </>
  )
}
