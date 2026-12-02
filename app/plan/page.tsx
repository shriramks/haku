import { getFiscalYears, getPlanAllocations, getFYActivity, getCurrentFY } from '@/lib/data'
import PlanClient from './PlanClient'

export default async function PlanPage({
  searchParams,
}: {
  searchParams: Promise<{ fy?: string }>
}) {
  const fiscalYears = await getFiscalYears()
  const { fy: fyParam } = await searchParams

  const currentFY = getCurrentFY(fiscalYears, fyParam)

  const [allocations, activity] = currentFY
    ? await Promise.all([getPlanAllocations(currentFY.id), getFYActivity(currentFY.id)])
    : [[], {}]

  return (
    <>
      <PlanClient
        fiscalYears={fiscalYears}
        initialFY={currentFY}
        initialAllocations={allocations}
        initialActivity={activity}
      />
    </>
  )
}
