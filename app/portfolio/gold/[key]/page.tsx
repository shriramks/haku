import { redirect } from 'next/navigation'
import { getUserId, getSGBTransactions, getGoldPrice } from '@/lib/data'
import { keyForSGBTransaction } from '@/lib/sgb-compute'
import GoldDetailClient from './GoldDetailClient'

export default async function GoldDetailPage({
  params,
}: {
  params: Promise<{ key: string }>
}) {
  const { key } = await params

  if (!(await getUserId())) redirect('/login')

  const [sgbTransactions, goldPrice] = await Promise.all([getSGBTransactions(), getGoldPrice()])
  const transactions = sgbTransactions.filter(t => keyForSGBTransaction(t) === key)
  if (transactions.length === 0) redirect('/portfolio')

  return (
    <>
      <GoldDetailClient
        batchKey={key}
        transactions={transactions}
        goldPrice={goldPrice?.cmp ?? null}
      />
    </>
  )
}
