import { redirect } from 'next/navigation'
import { getUserId, getMFFunds, getMFTransactions, getMFNavs } from '@/lib/data'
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

  const navInfo = (await getMFNavs([fund.scheme_code]))[fund.scheme_code]

  return (
    <>
      <MFFundDetailClient
        fund={fund}
        transactions={transactions}
        nav={navInfo?.nav ?? null}
        prevNav={navInfo?.prevNav ?? null}
        navDate={navInfo?.navDate ?? null}
      />
    </>
  )
}
