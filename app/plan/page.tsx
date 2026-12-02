import { getFiscalYears, getPlanAllocations, getFYActivity, getCurrentFY, getTransactions, getGoldEtfTransactions } from '@/lib/data'
import PlanClient from './PlanClient'

export default async function PlanPage({
  searchParams,
}: {
  searchParams: Promise<{ fy?: string }>
}) {
  const fiscalYears = await getFiscalYears()
  const { fy: fyParam } = await searchParams

  const currentFY = getCurrentFY(fiscalYears, fyParam)

  const [allocations, activity, stockTxns, etfTxns] = currentFY
    ? await Promise.all([getPlanAllocations(currentFY.id), getFYActivity(currentFY.id), getTransactions(currentFY.id), getGoldEtfTransactions(currentFY.id)])
    : [[], {}, [], []]

  return (
    <>
      <PlanClient
        fiscalYears={fiscalYears}
        fy={currentFY}
        allocations={allocations}
        activity={activity}
        fyHasTxns={stockTxns.length + etfTxns.length > 0}
      />
    </>
  )
}
