import { getTransactions, getGoldEtfTransactions, getFiscalYears, getCurrentFY } from '@/lib/data'
import { mergeByRecency } from '@/lib/compute'
import TransactionsClient from './TransactionsClient'

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{ symbol?: string; fund?: string; asset?: string }>
}) {
  const { symbol, fund, asset } = await searchParams

  const fiscalYears = await getFiscalYears()
  const currentFY = getCurrentFY(fiscalYears) ?? null

  // ?symbol=/?fund= views load all-time transactions for that holding.
  // Main view loads only the current FY; older history is lazy-loaded client-side.
  const fyId = symbol ? undefined : currentFY?.id
  const transactions = mergeByRecency(await getTransactions(fyId), await getGoldEtfTransactions(fyId))

  return (
    <>
      <TransactionsClient
        transactions={transactions}
        fiscalYears={fiscalYears}
        currentFY={currentFY}
        filterSymbol={symbol?.toUpperCase()}
        filterFundId={fund}
        initialAssetFilter={asset === 'ppf' || asset === 'epf' ? asset : undefined}
        initialFyId={(symbol || fund) ? undefined : currentFY?.id}
      />
    </>
  )
}
