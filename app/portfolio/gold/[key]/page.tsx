import { redirect } from 'next/navigation'
import { getUserId, getSGBTransactions } from '@/lib/data'
import { loadPortfolio } from '@/lib/load-portfolio'
import { allocateSGBBatches } from '@/lib/sgb-compute'
import GoldDetailClient from './GoldDetailClient'

export default async function GoldDetailPage({
  params,
}: {
  params: Promise<{ key: string }>
}) {
  const { key } = await params

  if (!(await getUserId())) redirect('/login')

  const [sgbTransactions, loaded] = await Promise.all([getSGBTransactions(), loadPortfolio()])
  const batch = allocateSGBBatches(sgbTransactions, null).find(b => b.key === key)
  if (!batch) redirect('/portfolio')

  return (
    <>
      <GoldDetailClient
        batchKey={key}
        goldType={batch.goldType}
        transactions={sgbTransactions}
        goldPrice={loaded?.input.goldPrice ?? null}
      />
    </>
  )
}
