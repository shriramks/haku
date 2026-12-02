import { getFiscalYears, getPlanAllocations, getFYActivity, getCurrentFY, getFYHasTrades } from '@/lib/data'
import PlanClient from './PlanClient'

export default async function PlanPage({
  searchParams,
}: {
  searchParams: Promise<{ fy?: string }>
}) {
  const fiscalYears = await getFiscalYears()
  const { fy: fyParam } = await searchParams

  const currentFY = getCurrentFY(fiscalYears, fyParam)

  const [allocations, activity, fyHasTrades] = currentFY
    ? await Promise.all([getPlanAllocations(currentFY.id), getFYActivity(currentFY.id), getFYHasTrades(currentFY)])
    : [[], {}, false]

  return (
    <>
      <PlanClient
        fiscalYears={fiscalYears}
        fy={currentFY}
        allocations={allocations}
        activity={activity}
        fyHasTrades={fyHasTrades}
      />
    </>
  )
}
