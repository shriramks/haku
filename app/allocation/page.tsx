import { getFiscalYears, getPlanAllocations, getTransactions, getCurrentFY, getFYPPFDeposits, getFYFundActivity, getFYGoldActivity, getFundIdsByScheme } from '@/lib/data'
import type { RowActivity } from '@/lib/compute'
import type { StockAllocation, Transaction } from '@/lib/types'
import DashboardClient from './DashboardClient'

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ fy?: string }>
}) {
  const [fiscalYears, { fy: fyParam }] = await Promise.all([getFiscalYears(), searchParams])

  const currentFY = getCurrentFY(fiscalYears, fyParam)

  const [[allocations, transactions, ppfInvested, fundActivity, goldActivity], fundIds] = await Promise.all([
    currentFY
      ? Promise.all([
          getPlanAllocations(currentFY.id),
          getTransactions(currentFY.id),
          getFYPPFDeposits(currentFY.id),
          getFYFundActivity(currentFY.id),
          getFYGoldActivity(currentFY.id),
        ])
      : Promise.resolve<[StockAllocation[], Transaction[], number, Record<string, RowActivity>, Record<string, RowActivity>]>([[], [], 0, {}, {}]),
    getFundIdsByScheme(),
  ])

  return (
    <>
      <DashboardClient
        fiscalYears={fiscalYears}
        fy={currentFY ?? null}
        allocations={allocations}
        transactions={transactions}
        ppfInvested={ppfInvested}
        fundActivity={fundActivity}
        goldActivity={goldActivity}
        fundIds={fundIds}
      />
    </>
  )
}
