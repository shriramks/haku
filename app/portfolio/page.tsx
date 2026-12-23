import { redirect } from 'next/navigation'
import { loadPortfolio } from '@/lib/load-portfolio'
import { buildPortfolio } from '@/lib/portfolio-compute'
import PortfolioClient from './PortfolioClient'

export default async function PortfolioPage() {
  const loaded = await loadPortfolio()
  if (!loaded) redirect('/login')

  // Holdings, totals and XIRR are computed here, not on the phone — the client gets finished rows.
  const data = buildPortfolio(loaded.input)

  // Drives the amber dot on the Prices button: the screen is not on the previous session, or nothing
  // has been saved yet. Computed here so the clock read never differs between server and hydration.
  const pricesStale = loaded.hasPriced && (!loaded.input.day || loaded.input.day.behind !== null)

  return (
    <>
      <PortfolioClient
        data={data}
        pricesStale={pricesStale}
        ppfTransactions={loaded.ppfTransactions}
        epfTransactions={loaded.epfTransactions}
      />
    </>
  )
}
