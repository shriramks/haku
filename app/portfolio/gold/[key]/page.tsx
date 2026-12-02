import { redirect } from 'next/navigation'
import { getUserId, getSGBTransactions, getGoldPrice } from '@/lib/data'
import { allocateSGBBatches } from '@/lib/sgb-compute'
import GoldDetailClient from './GoldDetailClient'

export default async function GoldDetailPage({
  params,
}: {
  params: Promise<{ key: string }>
}) {
  const { key } = await params

  if (!(await getUserId())) redirect('/login')

  const [sgbTransactions, goldPrice] = await Promise.all([getSGBTransactions(), getGoldPrice()])
  if (!allocateSGBBatches(sgbTransactions, null).some(b => b.key === key)) redirect('/portfolio')

  return (
    <>
      <GoldDetailClient
        batchKey={key}
        transactions={sgbTransactions}
        goldPrice={goldPrice?.cmp ?? null}
      />
    </>
  )
}
