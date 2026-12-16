import { NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { createSupabaseServiceClient } from '@/lib/supabase-service'
import { getStockPrices } from '@/lib/data'
import { syncMfNav } from '@/lib/mf-nav-sync'
import { ensureStocks } from '@/lib/stock-master'
import { fetchCmpBatch, fetchGoldPrice, fetchUsdInrRecent } from '@/lib/market-data'
import { USDINR_PRICE_KEY } from '@/lib/fx'
import { selectAll } from '@/lib/select-all'
import { heldSymbols, buildPriceUpdate, GOLD_PRICE_KEY } from '@/lib/stock-prices'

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
  const symbols = heldStocks
  // Resolves through the master, creating a confirmed NSE listing that is missing (self-heals a write
  // whose Yahoo check failed). An unconfirmed symbol stays absent and is reported failed below.
  const instruments = (await ensureStocks(symbols, {}, user.id)) ?? {}
  const targets = symbols.flatMap(s => instruments[s] ? [{ symbol: s, yahooSymbol: instruments[s].yahooSymbol }] : [])
  const usSymbols = symbols.filter(s => instruments[s]?.currency === 'USD')
  const holdsUs = usSymbols.length > 0
  const usSet = new Set(usSymbols)

  // The AMFI sync runs alongside the Yahoo fetches so it adds no serial latency, and is awaited
  // here so the client's router.refresh() after this response reads the new NAVs.
  const [previous, batch, goldQuote, fxHistory] = await Promise.all([
    getStockPrices(symbols),
    targets.length > 0 ? fetchCmpBatch(targets) : Promise.resolve({ prices: {}, prevClose: {} }),
    holdsGold ? fetchGoldPrice() : Promise.resolve(null),
    holdsUs ? fetchUsdInrRecent() : Promise.resolve([]),
    holdsMf ? syncMfNav(service).catch(err => console.error('MF NAV sync failed', err)) : Promise.resolve(),
  ])

  const fetchedAt = new Date().toISOString()
  const { rows, moved, failed } = buildPriceUpdate(symbols, batch, previous, fetchedAt)
  const isStock = (symbol: string) => !usSet.has(symbol)

  // Like a failed stock symbol, a failed gold fetch gets no row — the saved price stays.
  const gold: 'skipped' | 'updated' | 'failed' = !holdsGold ? 'skipped' : goldQuote ? 'updated' : 'failed'
  const upserts: { symbol: string; cmp: number; prev_close: number | null; fetched_at: string }[] = goldQuote
    ? [...rows, { symbol: GOLD_PRICE_KEY, cmp: goldQuote.pricePerGram, prev_close: goldQuote.prevPricePerGram, fetched_at: fetchedAt }]
    : [...rows]

  // A failed FX fetch gets no row, like stocks and gold — the saved value stays.
  const usQuotesUpdated = rows.filter(r => usSet.has(r.symbol)).length
  const latestFx = fxHistory[fxHistory.length - 1]
  const prevFx = fxHistory[fxHistory.length - 2]
  const fx: 'skipped' | 'updated' | 'failed' = !holdsUs ? 'skipped' : latestFx ? 'updated' : 'failed'
  if (latestFx) {
    upserts.push({ symbol: USDINR_PRICE_KEY, cmp: latestFx.rate, prev_close: prevFx?.rate ?? null, fetched_at: fetchedAt })
  }
  if (upserts.length > 0) {
    const { error } = await service.from('stock_prices').upsert(upserts, { onConflict: 'symbol' })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({
    fetchedAt,
    stocks: {
      requested: heldStocks.length - usSymbols.length,
      updated: rows.filter(r => isStock(r.symbol)).length,
      moved: moved.filter(isStock).length,
      failed: failed.filter(isStock),
    },
    gold,
    us: { requested: usSymbols.length, updated: usQuotesUpdated, fx },
  })
}
