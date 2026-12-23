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
  if (!allocateSGBBatches(sgbTransactions, null).some(b => b.key === key)) redirect('/portfolio')

  return (
    <>
      <GoldDetailClient
        batchKey={key}
        transactions={sgbTransactions}
        goldPrice={loaded?.input.goldPrice ?? null}
      />
    </>
  )
}
