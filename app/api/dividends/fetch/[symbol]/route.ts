import { NextRequest, NextResponse } from 'next/server'
import { fetchNseDividends } from '@/lib/nse'
import { getUserId } from '@/lib/data'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ symbol: string }> }
) {
  if (!(await getUserId())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { symbol } = await params
  try {
    const dividends = await fetchNseDividends(symbol)
    return NextResponse.json(dividends)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
