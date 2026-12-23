// TEMPORARY (progress log #262): can the deployed server reach the closing price sources? Reads public
// symbols only and writes nothing. Delete once the source is chosen.
import { NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase-server'

export const dynamic = 'force-dynamic'

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const DAY = '2026-12-22'
const BURST_DAYS = ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22']
const NSE_CLOSES = { RELIANCE: 1235.0, GOLDBEES: 101.27 }
const OVERSEAS_CLOSES = { AAPL: 341.54, 'VUAA-GB': 141.46 }

async function get(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: '*/*', 'Accept-Language': 'en-US' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

/** CLOSE_PRICE by symbol from NSE's end-of-day file for one day. */
async function nseFile(day: string): Promise<Record<string, number>> {
  const [y, m, d] = day.split('-')
  const text = await get(`https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${d}${m}${y}.csv`)
  const [head, ...lines] = text.split('\n').map(l => l.split(',').map(c => c.trim()))
  const close = head.indexOf('CLOSE_PRICE')
  if (close < 0) throw new Error('not the price file')
  return Object.fromEntries(lines.filter(l => l[1] === 'EQ').map(l => [l[0], Number(l[close])]))
}

async function screener(symbol: string): Promise<number | undefined> {
  const [company] = JSON.parse(await get(`https://www.screener.in/api/company/search/?q=${symbol}`)) as { id: number }[]
  const chart = JSON.parse(await get(`https://www.screener.in/api/company/${company.id}/chart/?q=Price&days=30`)) as
    { datasets: { values: [string, string][] }[] }
  const bar = chart.datasets[0].values.find(([day]) => day === DAY)
  return bar && Number(bar[1])
}

async function cnbc(symbol: string): Promise<number | undefined> {
  const stamp = (day: string) => `${day.replaceAll('-', '')}000000`
  const json = JSON.parse(await get(
    `https://ts-api.cnbc.com/harmony/app/bars/${symbol}/1D/${stamp(BURST_DAYS[0])}/${stamp('2026-12-23')}/adjusted/EST5EDT.json`,
  )) as { barData: { priceBars: { close: string; tradeTime: string }[] } }
  const bar = json.barData.priceBars.find(b => b.tradeTime === stamp(DAY))
  return bar && Number(bar.close)
}

/** Runs one check and reports it as a line: PASS or FAIL, what came back, and how long it took. */
async function check(name: string, run: () => Promise<string>): Promise<string> {
  const start = Date.now()
  let result: string
  try {
    result = `PASS  ${name}: ${await run()}`
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } }
    result = `FAIL  ${name}: ${err.cause?.code ?? err.message}`
  }
  return `${result}  (${Date.now() - start} ms)`
}

function match(got: (number | undefined)[], want: number[], label: string[]): string {
  const text = label.map((l, i) => `${l} ${got[i] ?? 'missing'}`).join(', ')
  if (want.some((w, i) => got[i] !== w)) throw new Error(`${text}; expected ${want.join(', ')}`)
  return text
}

export async function GET() {
  const supabase = await createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const now = new Date()
  const today = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const nse = Object.keys(NSE_CLOSES)
  const overseas = Object.keys(OVERSEAS_CLOSES)

  // One at a time, so each timing and failure is that source's own; the burst runs last.
  const lines = [
    await check(`NSE file ${DAY}`, async () => {
      const closes = await nseFile(DAY)
      return match(nse.map(s => closes[s]), Object.values(NSE_CLOSES), nse)
    }),
    await check(`NSE file ${today} (today)`, async () => {
      const closes = await nseFile(today)
      return nse.map(s => `${s} ${closes[s] ?? 'missing'}`).join(', ')
    }),
    await check(`Screener ${DAY}`, async () =>
      match(await Promise.all(nse.map(screener)), Object.values(NSE_CLOSES), nse)),
    await check(`CNBC ${DAY}`, async () =>
      match(await Promise.all(overseas.map(cnbc)), Object.values(OVERSEAS_CLOSES), overseas)),
    await check('NSE files, 5 at once', async () => {
      const files = await Promise.all(BURST_DAYS.map(nseFile))
      return `${files.length} files read`
    }),
  ]

  const at = now.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
  return new NextResponse([`Run at ${at} IST`, '', ...lines, ''].join('\n'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
