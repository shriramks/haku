import { redirect } from 'next/navigation'
import { getUserId, getTransactionsBySymbol, getStockPrices, getBuyBands, getUsdInrRate } from '@/lib/data'
import { loadPortfolio } from '@/lib/load-portfolio'
import { getStocks } from '@/lib/stock-master'
import { resolveCmp } from '@/lib/stock-prices'
import StockDetailClient from './StockDetailClient'

export default async function StockDetailPage({
  params,
}: {
  params: Promise<{ symbol: string }>
}) {
  const { symbol } = await params

  if (!(await getUserId())) redirect('/login')

  const [loaded, transactions, saved, bands, stocks] = await Promise.all([
    loadPortfolio(),
    getTransactionsBySymbol(symbol),
    getStockPrices([symbol]),
    getBuyBands(),
    getStocks([symbol]),
  ])
  if (transactions.length === 0) redirect('/portfolio')

  // The same day's price as the Portfolio row. A symbol no longer held is not in that read and shows the saved one.
  const stockPrices = { ...saved, ...loaded?.input.stockPrices }

  // The price is in the instrument's currency; a USD instrument is valued at that day's USD->INR.
  const currency = stocks[symbol]?.currency ?? 'INR'
  const usdInr = currency === 'USD' ? loaded?.input.usdInr?.rate ?? (await getUsdInrRate())?.cmp ?? null : null

  // Same resolution as the Portfolio list, so the two screens can't show different prices.
  const cmp = resolveCmp(symbol, stockPrices, bands.find(b => b.symbol === symbol)?.cmp)

  return (
    <>
      <StockDetailClient
        symbol={symbol}
        transactions={transactions}
        cmp={cmp}
        currency={currency}
        inrRate={currency === 'INR' ? 1 : usdInr}
      />
    </>
  )
}
