import { getTradeSymbols } from '@/lib/data'
import AddClient from './AddClient'

export default async function AddPage() {
  const tradeSymbols = await getTradeSymbols()

  return <AddClient tradeSymbols={tradeSymbols} />
}
