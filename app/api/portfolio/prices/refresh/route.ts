import { NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { createSupabaseServiceClient } from '@/lib/supabase-service'
import { getStockPrices } from '@/lib/data'
import { syncMfNav } from '@/lib/mf-nav-sync'
import { ensureStocks } from '@/lib/stock-master'
import { fetchCmpBatch, fetchDailyCloses, fetchGoldPrice, fetchUsdInrRecent, goldCloses } from '@/lib/market-data'
import type { DayCloses } from '@/lib/price-day'
import { istDay } from '@/lib/price-freshness'
import { USDINR_PRICE_KEY } from '@/lib/fx'
import { selectAll } from '@/lib/select-all'
import { heldSymbols, pricedSymbols, buildPriceUpdate, GOLD_PRICE_KEY, MARKET_KEY } from '@/lib/stock-prices'

// The Portfolio "Prices" button's server half (progress log #120): fetch the latest
// prices, compare against what's saved, upsert into stock_prices, and report what moved.
// This is the only writer of stock_prices. It takes no body — symbols come from the
// caller's own holdings and prices come from Yahoo, so nothing client-supplied ever
// reaches a table every user reads. Gold rides along as one more row under GOLD_PRICE_KEY,
// fetched only when the caller has gold transactions. MF NAVs (mf_navs) are synced from AMFI
// in the same call, only when the caller has any mf_funds; a failed AMFI sync is logged and
// never fails the price save, and the response carries no NAV figures (progress log #120.c).
// One price path (#152, #153): every held symbol, whatever its currency, is looked up in the `stocks`
// master, which supplies its Yahoo symbol, and is saved under its plain symbol. A symbol with no master
// row (and no confirmed NSE listing to create one from) is reported as failed, never guessed. When any
// held symbol is quoted in USD, today's USD->INR goes under USDINR_PRICE_KEY. A trade's own rate is fetched
// when it is saved (app/actions.ts).
// Each row also gets `closes`, the recent daily closes the Portfolio is valued from (#260); the Nifty's go
// under MARKET_KEY as the list of trading days. A row whose closes failed keeps the saved ones and is
// reported failed. Bands' Refresh CMP writes only the live price, so it leaves `closes` alone.
export async function POST() {
  const supabase = await createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = createSupabaseServiceClient()

  const [
    { data: txns, error: txnError },
    { data: goldTxns, error: goldTxnError },
    { data: mfFundRows, error: mfFundError },
  ] = await Promise.all([
    selectAll((from, to) => service
      .from('transactions')
      .select('symbol, trade_date, trade_type, quantity, amount')
      .eq('user_id', user.id)
      .order('id')
      .range(from, to)),
    service
      .from('sgb_transactions')
      .select('id')
      .eq('user_id', user.id)
      .limit(1),
    service
      .from('mf_funds')
      .select('id')
      .eq('user_id', user.id)
      .limit(1),
  ])
  if (txnError) return NextResponse.json({ error: txnError.message }, { status: 500 })
  if (goldTxnError) return NextResponse.json({ error: goldTxnError.message }, { status: 500 })
  if (mfFundError) return NextResponse.json({ error: mfFundError.message }, { status: 500 })

  const heldStocks = heldSymbols(txns ?? [])
  const holdsGold = (goldTxns ?? []).length > 0
  const holdsMf = (mfFundRows ?? []).length > 0
  // Also what was traded lately, so a position sold on the shown day still has its closes.
  const symbols = pricedSymbols(txns ?? [], istDay(new Date().toISOString())!)
  // Resolves through the master, creating a confirmed NSE listing that is missing (self-heals a write
  // whose Yahoo check failed). An unconfirmed symbol stays absent and is reported failed below.
  const instruments = (await ensureStocks(symbols, {}, user.id)) ?? {}
  const targets = symbols.flatMap(s => instruments[s] ? [{ symbol: s, yahooSymbol: instruments[s].yahooSymbol }] : [])
  const usSymbols = symbols.filter(s => instruments[s]?.currency === 'USD')
  const holdsUs = usSymbols.length > 0
  const usSet = new Set(usSymbols)

  // The AMFI sync runs alongside the Yahoo fetches so it adds no serial latency, and is awaited
  // here so the client's router.refresh() after this response reads the new NAVs.
  const anything = symbols.length > 0 || holdsGold || holdsMf
  const [previous, batch, goldQuote, fxHistory, , symbolCloses, marketCloses, gcCloses, fxCloses] = await Promise.all([
    getStockPrices(symbols),
    targets.length > 0 ? fetchCmpBatch(targets) : Promise.resolve({ prices: {}, prevClose: {} }),
    holdsGold ? fetchGoldPrice() : Promise.resolve(null),
    holdsUs ? fetchUsdInrRecent() : Promise.resolve([]),
    holdsMf ? syncMfNav(service).catch(err => console.error('MF NAV sync failed', err)) : Promise.resolve(),
    Promise.all(targets.map(t => fetchDailyCloses(t.yahooSymbol).then(c => [t.symbol, c] as const))),
    anything ? fetchDailyCloses('^NSEI') : Promise.resolve(null),
    holdsGold ? fetchDailyCloses('GC=F') : Promise.resolve(null),
    holdsUs || holdsGold ? fetchDailyCloses('USDINR=X') : Promise.resolve(null),
  ])

  const fetchedAt = new Date().toISOString()
  const { rows, moved, failed } = buildPriceUpdate(symbols, batch, previous, fetchedAt)
  const isStock = (symbol: string) => !usSet.has(symbol)
  const closesOf = new Map<string, DayCloses | null>(symbolCloses)

  // Like a failed stock symbol, a failed gold fetch gets no row — the saved price stays.
  const goldDays = gcCloses && fxCloses ? goldCloses(gcCloses, fxCloses) : null
  const gold: 'skipped' | 'updated' | 'failed' = !holdsGold ? 'skipped' : goldQuote && goldDays ? 'updated' : 'failed'
  type Upsert = { symbol: string; cmp: number; prev_close: number | null; fetched_at: string; closes?: DayCloses }
  const withCloses = (row: Upsert, closes: DayCloses | null | undefined): Upsert => closes ? { ...row, closes } : row
  const upserts: Upsert[] = rows.map(r => withCloses(r, closesOf.get(r.symbol)))
  if (goldQuote) {
    upserts.push(withCloses({ symbol: GOLD_PRICE_KEY, cmp: goldQuote.pricePerGram, prev_close: goldQuote.prevPricePerGram, fetched_at: fetchedAt }, goldDays))
  }

  // A failed FX fetch gets no row, like stocks and gold — the saved value stays.
  const latestFx = fxHistory[fxHistory.length - 1]
  const prevFx = fxHistory[fxHistory.length - 2]
  const fx: 'skipped' | 'updated' | 'failed' = !holdsUs ? 'skipped' : latestFx && fxCloses ? 'updated' : 'failed'
  if (latestFx) {
    upserts.push(withCloses({ symbol: USDINR_PRICE_KEY, cmp: latestFx.rate, prev_close: prevFx?.rate ?? null, fetched_at: fetchedAt }, fxCloses))
  }

  const market: 'skipped' | 'updated' | 'failed' = !anything ? 'skipped' : marketCloses ? 'updated' : 'failed'
  if (marketCloses) {
    const bars = marketCloses.bars
    upserts.push({ symbol: MARKET_KEY, cmp: bars[bars.length - 1][1], prev_close: bars[bars.length - 2]?.[1] ?? null, fetched_at: fetchedAt, closes: marketCloses })
  }

  // Two writes: PostgREST fills a column missing from some rows of one batch with null, which would
  // wipe the saved closes of a symbol whose closes fetch failed.
  for (const batchRows of [upserts.filter(u => u.closes), upserts.filter(u => !u.closes)]) {
    if (batchRows.length === 0) continue
    const { error } = await service.from('stock_prices').upsert(batchRows, { onConflict: 'symbol' })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const complete = rows.filter(r => closesOf.get(r.symbol))
  const noCloses = rows.filter(r => !closesOf.get(r.symbol)).map(r => r.symbol)
  const allFailed = [...failed, ...noCloses]
  const usQuotesUpdated = complete.filter(r => usSet.has(r.symbol)).length
  const held = new Set(heldStocks)

  return NextResponse.json({
    fetchedAt,
    stocks: {
      requested: symbols.length - usSymbols.length,
      updated: complete.filter(r => isStock(r.symbol)).length,
      moved: moved.filter(isStock).length,
      // A symbol no longer held that cannot be priced is nothing to retry.
      failed: allFailed.filter(s => isStock(s) && held.has(s)),
    },
    gold,
    market,
    us: { requested: usSymbols.length, updated: usQuotesUpdated, fx },
  })
}
