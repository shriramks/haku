import { NextRequest, NextResponse } from 'next/server'
import { expireTag } from '@/lib/expire-tag'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { calculateBands, checkBandReadiness, deriveBandInputs, getCostOfEquity, isIndexCategory } from '@/lib/band-calculator'
import { fetchScreenerData } from '@/lib/screener'
import { fiscalQuarterLabel } from '@/lib/fy-utils'
import { buildBandsPayload, buildFinancialsPayload, buildGoldBandsPayload, fetchGoldInputs, resolveIndexState, type StoredBand } from '@/lib/band-generate'
import { computeGoldBands, GOLD_BAND_SYMBOL } from '@/lib/gold-bands'
import { saveSnapshotIfChanged } from '@/app/actions'
import { getStockPrices } from '@/lib/data'
import { resolveCmp } from '@/lib/resolve-cmp'
import type { StockCategory } from '@/lib/types'

type GenerateAction = 'bands' | 'financials'
type Supabase = Awaited<ReturnType<typeof createSupabaseServerClient>>

interface Ctx {
  supabase: Supabase
  userId: string
  symbol: string
  category: StockCategory
  isIndex: boolean
  ke: number
  existingBand: (StoredBand & { id: string }) | null
}

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

// ── `financials`: fetch raw inputs from Screener, store them, snapshot ───────────────────────

async function runFinancials(c: Ctx) {
  // Index ETFs have no separate financials fetch — their CMP+PE are pulled fresh
  // by the 'bands' action, and manual edits recompute via FinancialsSheet save.
  if (c.isIndex) return fail('Index ETFs have no separate financials step — use Regen Bands.', 400)

  let data: Awaited<ReturnType<typeof fetchScreenerData>>
  try {
    data = await fetchScreenerData(c.symbol)
  } catch (e: unknown) {
    return fail(`Failed to fetch financials: ${e instanceof Error ? e.message : String(e)}`, 502)
  }

  if (!data.eps) {
    return fail(`Not enough data to save financials for ${c.symbol}. Got: EPS=${data.eps}`, 422)
  }

  const payload = buildFinancialsPayload(c.userId, c.symbol, { ...data, eps: data.eps }, c.existingBand, new Date().toISOString())
  const { data: savedBand, error } = await c.supabase
    .from('buy_bands')
    .upsert(payload, { onConflict: 'user_id,symbol' })
    .select()
    .single()
  if (error) return fail(error.message, 500)

  expireTag('buy_bands')

  const { g, snapshot } = deriveBandInputs(c.category, data)
  if (snapshot) await saveSnapshotIfChanged(c.symbol, snapshot, fiscalQuarterLabel(new Date()))

  return NextResponse.json({
    symbol: c.symbol,
    category: c.category,
    mode: 'financials' as const,
    financials: { eps: data.eps, patNow: data.patNow, pat3yrAgo: data.pat3yrAgo, roce3yrAvg: data.roce3yrAvg, mcap: data.mcap, g, ke: c.ke, asOf: data.asOf },
    band: savedBand,
  })
}

// ── `bands`: compute prices from the stored inputs, store (buy levels are left alone) ───────────────

async function runBands(c: Ctx, refetch: boolean) {
  const { existingBand } = c

  // Index bands fetch fresh CMP+PE by default; manual recompute (FinancialsSheet
  // save) passes refetch:false to recompute from the stored/edited values instead.
  let index
  try {
    index = await resolveIndexState(c.category, c.symbol, existingBand, c.isIndex && refetch, c.userId)
  } catch (e: unknown) {
    return fail(`Failed to fetch index data: ${e instanceof Error ? e.message : String(e)}`, 502)
  }

  const stored = {
    pat_now: existingBand?.pat_now ?? null,
    pat_3yr_ago: existingBand?.pat_3yr_ago ?? null,
    roce_3yr_avg: existingBand?.roce_3yr_avg ?? null,
    mcap: existingBand?.mcap ?? null,
    notes: existingBand?.notes ?? null,
  }
  const eps = c.isIndex ? index.indexEps : (existingBand?.eps ?? null)

  // The PE guard judges the latest price, which Refresh CMP saves in stock_prices.
  const cmp = resolveCmp(c.symbol, await getStockPrices([c.symbol]), existingBand?.cmp)
  const notReady = checkBandReadiness(c.symbol, c.category, {
    eps, patNow: stored.pat_now, pat3yrAgo: stored.pat_3yr_ago, roce3yrAvg: stored.roce_3yr_avg, mcap: stored.mcap, cmp,
  })
  if (notReady || !eps) return fail(notReady ?? `Not enough saved data to compute bands for ${c.symbol}.`, 422)

  const { g, growthSource } = deriveBandInputs(c.category, {
    patNow: stored.pat_now, pat3yrAgo: stored.pat_3yr_ago, roce3yrAvg: stored.roce_3yr_avg, opProfitCr: null, revenueCr: null,
  })
  const result = calculateBands({ category: c.category, eps, g, ke: c.ke, mcap: stored.mcap, roce3yrAvg: stored.roce_3yr_avg })
  if (!result) return fail(`Not enough saved data to compute bands for ${c.symbol}.`, 422)

  const payload = buildBandsPayload({ userId: c.userId, symbol: c.symbol, isIndex: c.isIndex, eps, stored, index, result, now: new Date().toISOString() })
  const { data: newBand, error: upsertError } = await c.supabase
    .from('buy_bands')
    .upsert(payload, { onConflict: 'user_id,symbol' })
    .select()
    .single()
  if (upsertError) return fail(upsertError.message, 500)

  expireTag('buy_bands')

  const asOf = existingBand?.notes ?? ''
  return NextResponse.json({
    symbol: c.symbol,
    category: c.category,
    mode: 'bands' as const,
    financials: c.isIndex
      ? { eps, indexLevel: index.indexLevel, indexPE: index.indexPE, asOf }
      : { eps, patNow: stored.pat_now, pat3yrAgo: stored.pat_3yr_ago, roce3yrAvg: stored.roce_3yr_avg, mcap: stored.mcap, g, growthSource, ke: c.ke, asOf },
    band: newBand,
    result,
  })
}

// ── Gold ETF: playbook Part E, fetched live and stored as one snapshot ──────────────────────

async function runGoldBands(c: Pick<Ctx, 'supabase' | 'userId' | 'symbol'>) {
  let inputs
  try {
    inputs = await fetchGoldInputs(c.symbol, c.userId)
  } catch (e: unknown) {
    return fail(`Failed to fetch gold data: ${e instanceof Error ? e.message : String(e)}`, 502)
  }
  // A failed guard writes nothing, so the last good bands stay.
  const computed = computeGoldBands(inputs)
  if (!computed.ok) return fail(computed.error, 422)

  const payload = buildGoldBandsPayload({
    userId: c.userId, symbol: c.symbol, bands: computed.bands, cmp: inputs.fund.price,
    nifty: inputs.nifty, goldPerGram: inputs.goldPerGram, now: new Date().toISOString(),
  })
  const { data: newBand, error } = await c.supabase
    .from('buy_bands')
    .upsert(payload, { onConflict: 'user_id,symbol' })
    .select()
    .single()
  if (error) return fail(error.message, 500)

  expireTag('buy_bands')
  return NextResponse.json({ symbol: c.symbol, mode: 'bands' as const, band: newBand, result: computed.bands })
}

// ── Route handler ─────────────────────────────────────────────────────────────

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ symbol: string }> }
) {
  const { symbol } = await params
  const upperSymbol = symbol.toUpperCase()
  const body = await req.json().catch(() => ({})) as { action?: GenerateAction; refetch?: boolean }
  const action: GenerateAction = body.action === 'financials' ? 'financials' : 'bands'

  const supabase = await createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return fail('Unauthorized', 401)

  const [{ data: userSettings }, { data: alloc }, { data: existingBand }] = await Promise.all([
    supabase.from('user_settings').select('risk_free').eq('user_id', user.id).maybeSingle(),
    supabase.from('stock_allocations').select('category, kind').eq('user_id', user.id).eq('symbol', upperSymbol).limit(1).single(),
    supabase
      .from('buy_bands')
      .select('id, eps, pat_now, pat_3yr_ago, op_profit_cr, revenue_cr, roce_3yr_avg, mcap, index_level, index_pe, cmp, notes, generated_at')
      .eq('user_id', user.id)
      .eq('symbol', upperSymbol)
      .maybeSingle(),
  ])

  if (alloc?.kind === 'gold' && upperSymbol === GOLD_BAND_SYMBOL) {
    if (action === 'financials') return fail('A gold ETF has no financials step — use Regen Bands.', 400)
    return runGoldBands({ supabase, userId: user.id, symbol: upperSymbol })
  }

  if (!alloc?.category) return fail(`${upperSymbol} not found in your allocations. Add it to a plan first.`, 422)

  const category = alloc.category as StockCategory
  const ctx: Ctx = {
    supabase,
    userId: user.id,
    symbol: upperSymbol,
    category,
    isIndex: isIndexCategory(category),
    ke: getCostOfEquity(userSettings?.risk_free ?? 0.07),
    existingBand,
  }

  return action === 'financials' ? runFinancials(ctx) : runBands(ctx, body.refetch !== false)
}
