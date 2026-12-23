# Architecture

## Stack

- **Next.js 16** — App Router, Server + Client Components
- **TypeScript**, **Tailwind CSS 3**
- **Supabase** — auth + PostgreSQL with Row Level Security per user
- **Yahoo Finance** — live CMP + 52-week range
- **NSE end-of-day file, CNBC** — daily closes for NSE and for US / London holdings (`lib/close-sources.ts`)
- **Screener.in** — HTML parsing for financial inputs (EPS, PAT, ROCE, op margin, revenue, mcap) via `lib/screener.ts`
- **NSE API** — index level and PE for Nifty ETF bands via `lib/nse.ts`
- **DQYDJ** — S&P 500 trailing earnings for the S&P 500 band (SPYL) via `lib/dqydj.ts`; the index level is Yahoo `^GSPC`
- **Gemini** — optional user-provided AI key for investability scoring only

---

## Core Tables

| Table | Purpose |
|---|---|
| `fiscal_years` | FY plans and budgets; `equity_pct` / `debt_pct` / `gold_pct` split the pool into sleeves (default 100 / 0 / 0, #180) |
| `stock_allocations` | FY-scoped plan rows: `kind` is `stock` (every Equity row), `ppf` (the PPF row, symbol `PPF`) `mf` (#181) or `gold` (#182, symbol `SGB` / `GOLDCASE`); `allocation_pct` is % of the row's sleeve; stock features start from `stockPlanRows` (`lib/plan-rows.ts`: stock rows plus the GOLDCASE row; used by `getAllocations`, `getTradeSymbols` and the price refresh), so a PPF, fund or SGB row can never reach them; `getPlanRows` / `getPlanAllocations` return every row (Plan, Allocation, Portfolio scope) |
| `transactions` | Real buy/sell log for every instrument, NSE or USD; source of truth for deployment. `price` is in the instrument's own currency (`stocks.currency`), `fx_rate` is INR per unit of it on `trade_date` (1 for INR; the server forces 1 for INR instruments and rejects a USD trade without a rate), generated `amount` = `quantity × price × fx_rate` is always INR, so FY Left, carryover, cost basis and XIRR need no per-currency branch (#153). `quantity` is `numeric(16,6)` for fractional units |
| `buy_bands` | Stored valuation inputs (eps, pat_now, pat_3yr_ago, roce_3yr_avg, mcap, op_profit_cr, revenue_cr, index_level, index_pe), generated bands, CMP, 52-week range, risk multiplier. A gold ETF row (GOLDCASE, #199, playbook Part E) uses the band columns (`mid_low` = buyHigh, `mid_high` = trim) plus `index_level` (Nifty) and four nullable inputs: `trend_cmp` (GOLDBEES CMP), `trend_ma200w`, `trend_high_52w` (highest of the last 51 weekly closes and the CMP), `gold_per_gram`. Zone, signal and the MID buy path are derived from them in `lib/gold-bands.ts`, not stored |
| `buy_tranches` | FY-scoped planned buy levels |
| `buy_band_snapshots` | Time-series of financial inputs (EPS, g, op margin) per symbol — used for Snowball trend conditions |
| `user_settings` | Gemini API key plus `risk_free` |
| `investability` | 10-gate qualitative scorecard |
| `dividend_transactions` | Per-stock dividend income records (ex_date, per_share, shares, generated amount) |
| `stocks` | Instrument master (#152): `symbol` pk, `exchange`, `currency`, `yahoo_symbol`, explicit `region` (`india` / `us`, exposure not domicile — SPYL is `us`), `name`, plus a registration trail (#164): `registered_by` (the user whose action created the row; null for rows that predate the trail) and `registered_at`. Retiring or correcting a row stays manual SQL. Shared reference data, service-role only (RLS on, no client policy); written only server-side by `ensureStocks` (`lib/stock-master.ts`) — on every stock transaction write, on a US holding's first buy, and before a plan-only symbol is priced or its bands generated. A row is created only when Yahoo confirms the `SYMBOL.NS` listing (the master is shared, so a typo must not become a permanent mapping); an unconfirmed symbol is skipped and reported `failed`, never guessed. Uncached, like `stock_prices` |
| `stock_prices` | Last-fetched CMP + previous close per instrument, and `closes` (jsonb `{on, bars: [[date, close]]}`, about a month, what Portfolio reads), keyed by plain symbol (Yahoo symbol comes from `stocks`), plus gold (INR/gram) under the reserved key `_GOLD_INR_PER_GRAM` and today's USD->INR under `_USDINR` (`isValidStockSymbol` rejects a leading underscore, so no symbol can collide). A trade's own rate is fetched when it is saved and stored on the trade (public market data, not user-scoped; written only by the Portfolio Prices button's refresh route) — see "Price Fetch Flow" |
| `mf_navs` | Latest + previous AMFI NAV per scheme code (`nav`, `prev_nav`, `nav_date`), and `recent` (jsonb `[[date, nav]]`, up to 15, what Portfolio reads); public market data, not user-scoped; written only by `syncMfNav` from the Portfolio Prices button's refresh route) — see "MF NAV Fetch Flow" |
| `mf_schemes` | AMFI scheme master (#177): `scheme_code` pk, `scheme_name` (composed `<name> - <plan> - <option>`, e.g. `Example Liquid Fund - Direct Plan - Growth`), `scheme_type` (AMFI's category header, e.g. `Debt Scheme - Liquid Fund`), `synced_at`. Shared reference data, service-role only (RLS on, no client policy); written and searched only server-side by `lib/mf-schemes.ts`. Uncached. Unlike `mf_navs` it holds every AMFI scheme (~14.5 k rows), not just held ones — see "MF Scheme Search" |

`buy_bands` is no longer versioned by inserting new rows. There is one row per `(user_id, symbol)`, updated in place.

---

## Data Caching & Writes

Server pages fetch through `lib/data.ts`. Fetchers wrapped in `unstable_cache` persist across requests and are invalidated by `expireTag` from server actions:

| Fetcher | Tag | Fallback TTL | Invalidated by |
|---|---|---|---|
| `getFiscalYears` | `fiscal_years` | 1 h | plan create/edit. Carryover is added per request from the cached transaction reads (`withCarryover`) |
| `getBuyBands` | `buy_bands` | 5 min | band generate, `saveBandFinancials` (Financials sheet Save), CMP upsert, risk overlay save |
| `getBuyTranches` | `buy_tranches` | 2 min | tranche generate, buy level actions |
| `getTransactions`, `getGoldEtfTransactions`, `getTransactionsBySymbol` | `transactions` | 1 h | stock txn add/edit/delete/import. `getTransactions` leaves out the listed gold ETFs (`GOLD_ETF_SYMBOLS` in `lib/sleeves.ts`: GOLDCASE, GOLDBEES, #197) so Stocks, Dividends, the Equity pie and a FY's stock spend never count them; `getGoldEtfTransactions` reads only those, and `getFYGoldActivity` takes their buys and sells per symbol. `getTransactionsBySymbol` is unfiltered |
| `getAllDividends` | `dividend_transactions` | 5 min | dividend save |
| `getLatestSnapshot(s)` | `buy_band_snapshots` | 5 min | snapshot save |
| `getMFFunds` | `mf_funds` | 1 h | fund upsert |
| `getMFTransactions` | `mf_transactions` | 1 h | txn add, edit, delete (`app/portfolio/actions.ts`) |
| `getSGBTransactions` | `sgb_transactions` | 1 h | txn add, edit, delete (`app/portfolio/actions.ts`) |
| `getPPFTransactions` | `ppf_transactions` | 1 h | txn add, edit, delete (`app/portfolio/actions.ts`) |
| `getEPFTransactions` | `epf_transactions` | 1 h | txn add, edit, delete (`app/portfolio/actions.ts`) |

Among the portfolio/allocation tables, `getAllocations` and `getPlanRows` (`stock_allocations`), `getMFNavs` (`mf_navs`) and `getStockPrices` (`stock_prices`) are left on genuinely per-request reads — see "MF NAV Fetch Flow" and "Price Fetch Flow" for why the two market-data tables deliberately skip `unstable_cache` (a refresh must show on the very next render). (`user_settings` and `investability` fetchers are also per-request-only, but aren't part of this write-revalidation concern — no browser writes to those tables.)

**Who is signed in:** server code takes the user id only from `getUserId` / `verifiedUserId` (`lib/verified-user.ts`), which verifies the access token's signature with `getClaims()`; `proxy.ts` uses the same check. Never use `getSession()` on the server for identity or gating: it returns whatever the cookie says, and the cached reads use the service role, which row security does not check. With an asymmetric signing key (the project's, ES256) the check is local; with a shared secret it would cost an Auth call each time. A token stays valid until it expires, even if its account is deleted in the meantime.

**Only what is shown:** a page reads what its screen draws, and nothing for the sheets that may open over it — the Add transaction sheet reads its own options when opened (`loadAddOptions` in `app/portfolio/actions.ts`), and the root layout reads nothing. `computeStockRows` returns a row's plan, trades, Left and cost, with no prices or all-time holdings.

**Failed reads:** a reader never turns a Supabase error into an empty result; it passes the response through `must` (`lib/must.ts`), which throws. `unstable_cache` keeps nothing from a rejected call, so a passing failure is not served for the rest of the TTL. `app/error.tsx` shows "Could not load" with Retry; client-side loads and saves catch the rejection and say so.

**Outside calls** (Yahoo, NSE, Screener, AMFI, DQYDJ) all carry an `AbortSignal.timeout`, so a stalled source reads as a failed one.

**Row limit:** Supabase returns at most its row limit (1000 by default) per request, silently. A read of a table that grows with use (trades of every kind, dividends) goes through `selectAll` (`lib/select-all.ts`), page by page, ordered by `id` last.

**Write paths:** every write to a cached table must revalidate the matching tag — an unrevalidated browser write serves stale data for up to the TTL. Invalidate with `expireTag` (`lib/expire-tag.ts`) only, so the next read waits for fresh data instead of serving the old value once more. Preferred: server actions that write and revalidate together — `app/actions.ts` for stock/dividend/snapshot tables (or API routes for bands/tranche generation), `app/portfolio/actions.ts` for MF/gold/PPF/EPF tables. Stock transaction writes (`addStockTransaction`, `updateStockTransaction`, `deleteStockTransaction`, `importStockTransactions`) follow this for every instrument, USD included; `importStockTransactions` first reads the stored trades of the file's symbols and date span (every page, `lib/select-all.ts`), drops those already there (`lib/import-dedupe.ts`) and inserts the rest in one statement; a trade's FY is read from `trade_date` (never stored), and `fx_rate` and `exchange` from the `stocks` master (`tradeFxRate` in `lib/trade-fx.ts`). Every Plan save (#194, #202: the Plan sheet's Save, a row sheet's Save, Add) is one server action, `savePlan` (`app/actions.ts`), which validates (`lib/plan-save.ts` `validateChanges`; the browser builds the payload with `planChanges`), then calls the `save_plan` Postgres function with the service role: the FY's budget and split plus any changed `stock_allocations` share or added row are written in one transaction (all or none), then both caches are refreshed (`fiscal_years` tag + `revalidatePath`). `save_plan` is callable only by the service role (EXECUTE is revoked from `anon` / `authenticated`); the user id comes from the verified session. The other plan writes are server actions too, each reporting a failure: a row's Category and Remove, Clear All, New Plan (`createPlan`) and Copy plan (`copyAllocations`, which writes rows and split through `save_plan`), and Rename Ticker (`renameSymbol`, which calls the `rename_symbol` Postgres function: every per-user table keyed by symbol, in one transaction, service role only). Delete Plan (`deletePlan`) refuses a year with trades (`lib/fy-trades.ts`, the same check that hides the button) and otherwise deletes the one `fiscal_years` row; its plan rows, buy levels and advance tax paid go with it by cascade, and the `fiscal_years` and `buy_tranches` tags are expired. Plan has no browser writes.

**Screens read the server render:** a screen draws from its props and never copies server data into `useState` (local state is for drafts, selection and open sheets). A server action that expires a tag or calls `revalidatePath` sends the new render back with its result; after an API route or a browser write, the client calls `router.refresh()`. Switching year on Allocation and Plan changes `?fy=`. The one exception is `/transactions`, whose lazy-loaded rows live on the client and are loaded again on each new server render.

**`/transactions` lazy-load pattern:** The RSC ships only current-FY stock transactions (`getTransactions(currentFY.id)`). Portfolio tables (MF/Gold/PPF/EPF + mf_funds) are excluded from the RSC payload and fetched client-side via the browser Supabase client on mount. Older stock history is fetched on demand via the `loadAllStockTransactions()` server action when the date filter extends beyond the current FY. The `?symbol=` view always loads all-time transactions for that stock (no slice).

**`/portfolio` computes on the server** (progress log #125). `lib/load-portfolio.ts` reads the cached tables plus the saved prices/NAVs and prices them as of one day (`atPriceDay`, `lib/portfolio-day.ts`); `app/portfolio/page.tsx` then calls `buildPortfolio` (`lib/portfolio-compute.ts`, pure) and hands `PortfolioClient` finished data (#249): one `ScopeData` per scope the portfolio has something in (All, Equity, India, US, Debt, Gold — `lib/portfolio-scope.ts`: summary totals / gain / 1D / XIRR, the composition bar, and the header of each section that holds something), and the Stocks / MF / Gold `HoldingRowData[]` once, each row tagged with its class and region (value, P&L, XIRR, 1D and any date tag already worked out). PPF / EPF have header figures per scope only, and an interest estimate each (`PortfolioData.estimates`, #253); their ledgers are the raw lists below. No raw stock, MF or gold transactions, price maps or NAV maps reach the phone, and every XIRR runs once on the server instead of on the server render *and* again at hydration. The client keeps only interactive state — the scope, sort, open sections, the Prices button — plus the raw PPF/EPF lists, which it patches in place on an inline edit. Because those header figures are now server-computed, `revalidatePPFTransactions()` / `revalidateEPFTransactions()` also call `revalidatePath('/portfolio')` so the page re-renders after an edit, as the add/import actions already do.

---

## PWA / Service Worker Caching

`public/sw.js` is registered by `components/ServiceWorkerRegistrar.tsx` on production only (skipped on `localhost`).

Two caches: `haku-v4` (assets and the offline page; old versions deleted on activate) and `haku-pages` (saved signed-in pages, deleted by Sign Out in `components/UserMenu.tsx`).

| Request type | Strategy |
|---|---|
| `/_next/static/*` | Cache-first — content-hashed filenames, safe forever |
| Icons, manifest, favicons | Stale-while-revalidate — serve cached copy instantly, update in background |
| Navigations to the main list screens (`NAV_ROUTES`) | Saved in `haku-pages`; a copy under 60 s old is served while it refreshes, otherwise network → saved copy → `/offline` |
| Other navigations | Network-first → `/offline` fallback |
| Non-GET, cross-origin, `/_next/` non-static, `?_rsc=` | Pass-through (no SW involvement) |
| Everything else | Pass-through |

Dynamic data (Supabase, RSC fetches, API routes) is never intercepted — no risk of stale financial numbers.

---

## Snowball Model

`lib/snowball.ts` combines price zone with three fundamental conditions to produce an entry signal.

**Inputs:** CMP, all five band prices (buyLow/buyHigh/midLow/midHigh/trim), current and prior snapshot values (g, op margin).

**Conditions:**
- `cond1` — earnings growth g > 12% CAGR
- `cond2` — op margin improving (now > prior snapshot)
- `cond3` — growth momentum holding (g > gPrior)

**Signals:**

| Signal | When |
|--------|------|
| `ADD_AGGRESSIVELY` | BUY or DEEP_VALUE zone + all 3 conditions pass |
| `ADD_SLOWLY` | BUY or DEEP_VALUE zone + 1–2 conditions pass |
| `WAIT` | MID or WATCH zone, or 0/3 conditions in buy zone |
| `TRIM` | CMP above trim price |
| `INSUFFICIENT_DATA` | Any condition lacks prior snapshot data |

Signal display uses shared helpers `signalLabel()`, `signalColor()`, `signalStrategyWord()` from `lib/snowball.ts` — never duplicated in components.

---

## Valuation Model

`lib/band-calculator.ts` implements the v9 playbook. Per-category data (multiples, index source, ROCE threshold, midpoint PE, Hospitals growth floor and PE guard) lives in one `CATEGORY_SPEC` registry; use `isIndexCategory` / `getIndexSource` / `hasGrowthFloor` / `getPeGuardMax` / `computeCategoryGrowth` instead of comparing category names.

Supported categories:

- `Cap-Light Infra`
- `Hospitals`
- `Branded Pharma`
- `Tobacco Corp`
- `Nifty 50 Index`
- `Nifty Next 50 Index`
- `S&P 500 Index`

Stock bands are PE-based with a factor computed from:

- `g` from 3-year PAT CAGR
- `Ke = risk_free + 5%`
- Path A intrinsic PE clamp, or Path B size modifier
- optional ROCE premium

Index ETF bands are also PE-based, but `factor = 1.00` and `eps` is derived from:

- `cmp / index_pe` (the rupee value of one PE point, read off the live ETF price)

---

## Financial Refresh Flow

`app/api/bands/generate/[symbol]/route.ts` serves two actions (`runFinancials` / `runBands`, with payload builders and index-input resolution in `lib/band-generate.ts`). Growth, margin, snapshot and the readiness/PE-guard checks come from `deriveBandInputs` / `checkBandReadiness` in `lib/band-calculator.ts`, shared with the Financials sheet's Save (`saveBandFinancials` server action):

1. `financials`
2. `bands`

### `financials`

- Reads allocation category
- Fetches raw inputs from Screener.in (`lib/screener.ts`) for stocks, NSE API (`lib/nse.ts`) for index ETFs
- Stores raw inputs in `buy_bands` and a new snapshot row in `buy_band_snapshots`
- Leaves existing band prices untouched
- Updates `last_updated_at`, which marks the row as stale until regeneration

Stored inputs:

- Stocks: `eps`, `pat_now`, `pat_3yr_ago`, `roce_3yr_avg`, `mcap`, `op_profit_cr`, `revenue_cr`
- Index ETFs: `index_level`, `index_pe`, derived `eps`. For the S&P 500 band `index_pe` is `index_level` / DQYDJ earnings per share

### `bands`

- Reads the stored financial inputs from `buy_bands`
- Recomputes `buy_low`, `buy_high`, `mid_low`, `mid_high`, `trim_price`
- Updates `generated_at`
- Leaves buy levels alone: only `/api/tranches/generate/[symbol]` builds them (`lib/tranche-pipeline.ts`: new rows saved, then the old removed). Hand edits are server actions in `app/actions.ts`

Band signals and tranche generation use the stored generated values, not a fresh in-memory recomputation from allocations.

### Gold ETF (GOLDCASE, #199)

A gold plan row (`kind='gold'`, symbol `GOLDCASE`) takes a third path through the same route, banded by playbook Part E (`lib/gold-bands.ts`, pure). It has no `financials` action and needs no stock category.

- `bands`: `fetchGoldInputs` (`lib/band-generate.ts`) reads, in one moment, GOLDBEES' weekly closes (`GOLDBEES.NS`, fixed in code so the shared `stocks` master gets no row for it), GOLDCASE's weekly closes and price, Nifty (`fetchNiftyLevel`, Yahoo `^NSEI`) and gold per gram (`fetchGoldPrice`, the same futures-basis series the Portfolio saves). `computeGoldBands` applies the guards; a failed guard (or a failed feed) writes nothing, so the last good bands stay. Otherwise `buildGoldBandsPayload` upserts one `buy_bands` row.
- Nothing about Part E is saved in `stock_prices` or a new table: weekly closes are fetched live at generate time and only their results (MA200w, 52-week high) are kept, in four nullable `buy_bands` columns.
- The pipeline (`lib/tranche-pipeline.ts`) branches inside itself, never at a call site: the budget is the row's Left (sized from the Gold sleeve; the route works it out with `rowLeftFor`, `lib/row-left.ts`, and takes no amount from the browser), the zone is the live GOLDCASE price against the stored bands, signal and the MID buy path come from the stored inputs (`goldStoredState`), counts and weights are Part E's (`goldConviction`), and prices snap to a 0.01 tick (`tick` on `computeTranchePrices` / `snapPrice`; stocks keep the 5 / 10 snap).
- Reads: `getAllocations` returns stock rows plus the GOLDCASE row (the stock features it feeds are Bands and Stock Detail), `computeStockRows` takes a budget per row (`allocSleeve`), and Bands / Stock Detail add `getGoldEtfTransactions` to the FY's transactions so the row's spend counts (`getTransactions` leaves them out, #197). `refreshStockPrices` treats the GOLDCASE plan row as priceable.

---

## Stale-State Rules

Bands are considered stale when:

- financial inputs were edited manually
- financials were refreshed from AI
- global `risk_free` changed for non-index stocks

The stale UI is intentionally light:

- the stock detail row shows `Bands need regen`
- the financials sheet shows a single warning until `Regen Bands` is run

Changing `risk_free` marks non-index `buy_bands.last_updated_at` forward so the user is prompted to regenerate without silently changing stored bands.

---

## MF NAV Fetch Flow

One source end to end: our own `mf_navs` table (`scheme_code` pk, `nav`, `prev_nav`, `nav_date`), one row per scheme, kept in sync with AMFI's official feed — the same model as `stock_prices`. No per-scheme third-party API, no cross-source reconciliation (progress log #116, #117, #118, #119, #120.c — a two-source design with `mfapi.in` was tried and retired, and #117–#119's dated `mf_nav_history` table was replaced by this one; see git history on this section if you need the old rationale).

- **Sync** (`syncMfNav(service)` in `lib/mf-nav-sync.ts`, `lib/amfi.ts` `fetchAmfiLatestNavs()` / `fetchAmfiNavHistory()`): upserts one `mf_navs` row per scheme, filtered to scheme codes in `mf_funds` (all users, not just currently-held funds — the Tax screen needs sold funds' NAVs too). A scheme absent from AMFI's response keeps its saved row. **Only the Portfolio Prices button triggers it**: `POST /api/portfolio/prices/refresh` calls it in-process, in parallel with the Yahoo fetches, and only when the caller has any `mf_funds` rows. There is no watermark, no mount-time sync and no separate route — the button is the manual "fetch latest, upsert into DB" trigger. A failed sync is logged and never fails the stock/gold save; the refresh response carries no NAV figures. Tapping before AMFI publishes (~9–11 pm IST) legitimately brings no new NAV. Two paths (progress log #128):
  - **Fast path** — AMFI's latest-only feed `spages/NAVAll.txt` (~1.5 MB, ~0.3 s), fetched alongside the known schemes' saved `mf_navs` rows. A row saved without `recent` always takes the window. `planNavUpdates` compares each scheme's **NAV date** with its saved date (never tap time, so next-morning publishers like PPFAS Flexi Cap are fine): equal or older → skip; the next trading day after the saved date (1 calendar day, or Fri → Mon) → roll forward (`nav` = feed, `prev_nav` = saved nav, `nav_date` = feed); anything else → fallback. Blind roll-forward is not safe: saved Tue, feed Thu would label a 2-day move "1D" and can flip its sign. Accepted edge: a fund that publishes on weekends (overnight/liquid) can get a Fri → Mon `prev_nav`.
  - **Fallback** — only for schemes with no saved row or a gap the fast path can't prove is one trading day (a skipped tap day, an exchange holiday): the dated history report (`DownloadNAVHistoryReport_Po.aspx`, fixed 10-day window, ~9 MB / 2–5 s), reduced by `latestNavRows` to each such scheme's newest NAV plus the one before it. Exact, slower, rare. If it fails, the fast path's rolled-forward rows are still saved and the failure is then thrown (and logged by the route).
  - Either fetch throws on an HTTP 200 that parses to zero rows: AMFI sometimes answers with a ~13 KB HTML form page instead of a report, which must not pass for "nothing new".
- **Read** (`getMFNavs(schemeCodes)` in `lib/data.ts`): filters `mf_navs` by scheme code and maps the columns. Deliberately uncached (no `unstable_cache`) so a refresh is visible on the very next render. Returns `{ nav, prevNav, navDate, recent }` per scheme; schemes with no saved row are absent. `prev_nav` is already null-guarded at write time: `latestNavRows` nulls it when the two newest rows are more than `isNavStale`'s 4-day threshold apart (a genuine 1-day move, not a stuck feed — keeps stale-feed gaps out of the portfolio 1D gain / 1D %; this guard is what stopped #112's 202% XIRR bug from recurring), or when only one row exists.

**Call sites**, all server-side props, no client fetch: `lib/load-portfolio.ts` (history, for Portfolio and the fund detail's NAV, 1D and "as of" date), `app/tax/page.tsx` (current NAV only, for Harvesting's unrealised-loss figure — no 1D gain shown there).

---
## MF Scheme Search

How a fund you have never held gets into `mf_funds` (progress log #177). The Add Transaction sheet's MF tab searches AMFI's scheme list instead of only your current holdings; picking a result calls the existing `upsertMFund`, so a first buy needs no other write path.

- **Master** (`mf_schemes`, `lib/mf-schemes.ts`): one row per AMFI scheme code, parsed from the same `NAVAll.txt` feed as the NAV sync by `parseAmfiSchemes` (`lib/amfi.ts`). Unlike `parseAmfiNavHistory` it keeps the scheme name and the category header lines above each block, which give each row its `scheme_type`. NAVAll's name field carries neither plan nor option, so the stored name is composed (`name - plan - option`, a trailing "Option" dropped). One entry per code, first wins.
- **Sync** (`syncMfSchemes`): upserts the whole list in chunks of 1 000. No button and no schedule. A search of an empty table syncs first, and a failure throws, since there is nothing to search. When the newest `synced_at` is over 7 days old (`needsSchemeSync`) the stale list is searched at once and refreshed after the response (`after`), one refresh at a time per server instance; a failure is logged. The fetch shares the NAV sync's guard: an HTTP 200 that parses to zero rows (AMFI's HTML form page) throws.
- **Search** (`searchMfSchemes`, server action `searchAmfiSchemes` in `app/portfolio/actions.ts`): signed-in users only. The query is split into at most 5 lowercase terms with LIKE wildcards and PostgREST filter characters stripped; every term must appear in the name (`ilike`, backed by a `pg_trgm` index); top 20 by name. Under 3 characters returns nothing without touching AMFI or the table.
- **UI** (`components/AddTxnModal.tsx`): 250 ms debounce, 3-character minimum, a stale-response guard so a slow earlier search cannot overwrite a newer one. Nothing is listed until something is typed; then held funds come first, followed by AMFI matches not already held. Each result shows the name and a type line from `schemeTypeLine` — `Debt · Liquid Fund` — whose class comes from `mfAssetClass`, so the Add list and the Portfolio always agree (arbitrage, liquid, overnight and the other debt keywords file under Debt).
- **Saved vs shown name** (`fundDisplayName`, `lib/fund-name.ts`): a pick is saved under AMFI's full composed name; every screen shows it through `fundDisplayName` — Portfolio rows and their sort, the US-funds list, the fund page, Transactions (rows and the `?fund=` title) and the Add sheet's chosen-fund chip. It drops a trailing "Fund" (not the last word of "Fund of Fund"), "Direct Plan" and "Growth", shows a Regular plan as "Regular", keeps any other option ("IDCW Payout"), and turns hyphens into spaces, so `Example Liquid Fund - Direct Plan - Growth` reads `Example Liquid`. Names saved short by hand have nothing to drop and display unchanged. The picker list itself shows the full name so Direct / Regular / IDCW variants stay distinguishable.
- **Not covered:** a fund AMFI no longer lists. Its existing `mf_funds` row keeps working; it just cannot be picked from search.

---
## Price Fetch Flow

Stock and gold prices change **only when the Portfolio Prices button or a Bands Refresh CMP is tapped** (progress log #120, #151). Everything else reads the last saved price from the `stock_prices` table (`symbol` pk, `cmp`, `prev_close`, `fetched_at`, `closes`), so every screen and device agrees. MF NAVs ride the same tap into their own table, `mf_navs` — see "MF NAV Fetch Flow".

- **Refresh** (`POST /api/portfolio/prices/refresh`): auth-checked, takes no body. Derives the symbols to fetch server-side from the caller's own transactions (`heldSymbols` — net qty > 0, USD ones included), resolves each through the `stocks` master to its Yahoo symbol, fetches them with `fetchCmpBatch` (one chart request per symbol, in parallel), diffs against the saved rows and upserts. Only symbols that returned a price are written — a Yahoo failure never overwrites a good saved price. Returns `{ fetchedAt, stocks: { requested, updated, moved, failed[] }, gold: 'skipped' | 'updated' | 'failed' }`. Prices are written server-side only: nothing client-supplied reaches a table every user reads.
- **Gold**: one more row in `stock_prices` under `GOLD_PRICE_KEY` (`_GOLD_INR_PER_GRAM`, `lib/stock-prices.ts`) — `cmp` is INR per gram, `prev_close` the prior per-gram price; the leading underscore can't collide with a stock symbol. The refresh route fetches it (`fetchGoldPrice` in `lib/market-data.ts`: Yahoo `GC=F` × `USDINR=X`, uncached so a tap gets the live price) only when the caller has any `sgb_transactions`, in the same upsert as the stock rows. Same failure rule as stocks: a failed fetch writes no row, so the last saved gold price (and its returns) stays. Reads: `getGoldPrice()` in `lib/data.ts`, uncached. Until the first successful tap there is no row → gold values at cost and overall XIRR is unavailable.
- **Read** (`getStockPrices(symbols)` in `lib/data.ts`): uncached, filtered by symbol. Symbols with no saved row are absent — callers go through `resolveCmp` (`lib/stock-prices.ts`), which falls back to `buy_bands.cmp` (the price an index or gold band was computed from; ordinary stock bands no longer write it). The Portfolio list and the stock detail page both use it, so they can't show different prices.
- **Why not `buy_bands.cmp`:** it is user-scoped, only covers stocks that have bands, and it records what a band was computed from, not the latest price.
- **Bands Refresh CMP** (#151): the `refreshStockPrices(symbols)` server action (`lib/stock-price-refresh.ts`) resolves via `ensureStocks`, fetches with `fetchCmpBatch`, upserts `stock_prices` via `buildPriceUpdate` (same failure rule), and returns prices + 52W; `refreshBandPrices` writes only the 52W range to `buy_bands`. Bands and their inputs (`cmp` / `index_pe` included) change only on Regen Bands or a Financials edit, so a refresh calls no PE source. The Regen PE guard and Generate's no-quote fallback read the saved price. The client only names symbols; they are filtered to ones the caller has a transaction, band or plan row for. `/api/cmp/*` is removed. Bands, Allocation and stock-detail P&L read through `resolveCmp` (`computeStockRows` takes the saved prices), so they match Portfolio.
- **Daily closes** (#260): the refresh route also reads `fetchHoldingCloses` (`lib/close-sources.ts`, #262) for every priced symbol (`pricedSymbols`: held or traded in the last 30 days). A `.NS` symbol takes `CLOSE_PRICE` from NSE's `sec_bhavdata_full_DDMMYYYY.csv` (12 calendar days of files per tap, shared by all symbols; a 404, or a file whose `DATE1` is another day (NSE serves a copy of Friday's for some weekends), is a day with no file; any other failure fails every NSE symbol); a US or `.L` symbol takes CNBC's unadjusted daily bars, a day only once its session has closed there; any other exchange takes `fetchDailyCloses` (Yahoo hourly bars, last price per day; daily bars had holes). The Nifty (saved under `_NIFTY`, the list of trading days, plus any day an NSE holding has), gold and USD->INR where held also come from `fetchDailyCloses`. `cmp` stays the live price. A row whose closes failed is upserted apart, so its saved `closes` survive, and is reported failed; the response's `market` says whether the Nifty's came. Bands Refresh CMP never writes `closes`.
- **The price day** (`lib/price-day.ts`, `lib/portfolio-day.ts`): picked on every page load from the caller's own holdings, never stored (the price tables are shared). `lib/load-portfolio.ts` is the one read behind Portfolio and its stock, fund and gold pages. The Prices dot is on when that day is not the previous session, or nothing is saved.

**Call sites:** `app/bands/BandsClient.tsx` and `app/bands/[symbol]/BandDetailClient.tsx` (also `/stocks/[symbol]`), `app/portfolio/page.tsx` (list — stocks + gold), `app/portfolio/stock/[symbol]/page.tsx` (stock detail), `app/portfolio/gold/[key]/page.tsx` (gold detail), `app/tax/page.tsx` (Harvesting's unrealised-loss figure — open-position symbols only, via `resolveCmp` with the band snapshot as fallback; Tax has no Prices button, so its prices move only when Portfolio's is tapped).

---

## Route → Screen Map

| Route | Screen | Notes |
|---|---|---|
| `app/allocation/` | Allocation | Bottom nav tab 1 |
| `app/bands/` | Buy Bands | Bottom nav tab 2 |
| `app/portfolio/` | Portfolio | Bottom nav tab 3 |
| `app/transactions/` | Transactions | Bottom nav tab 4 |
| `app/plan/` | Plan | Reached from Allocation's Plan figure. The Plan line opens the Plan sheet (`PlanSheet`), a row opens its row sheet; every pool, share and Add save goes through `savePlan` (`lib/plan-save.ts`) |
| `app/dividends/` | Dividends | By Stock / Timeline view; accessed from the settings menu |
| `app/stocks/[symbol]/` | Stock Detail | Drill-down from Allocation or Buy Bands; URL e.g. `/stocks/ITC?fy=FY26` |
| `app/import/` | Zerodha Import | Zerodha transaction CSV import, launched from Transactions |
| `app/login/` | Login | Auth entry point |

---

## Key File Map

```text
proxy.ts                                auth guard — add new routes here if they need protection

app/
  actions.ts                            all server actions (DB writes + expireTag calls)
  api/
    bands/generate/[symbol]/route.ts    valuation + financial refresh
    tranches/generate/[symbol]/route.ts tranche regeneration from stored bands
    settings/gemini-key/route.ts        AI key + risk_free settings
    portfolio/prices/refresh/route.ts   Prices button: fetch + save stock/gold prices and sync MF NAVs — see "Price Fetch Flow"
  bands/
    BandsClient.tsx                     bands list
    [symbol]/BandDetailClient.tsx       stock detail orchestrator — computes snowball, wires all sheets
    [symbol]/FinancialsSheet.tsx        financial inputs editor + Regen Financials / Regen Bands buttons
    [symbol]/BandComputationSheet.tsx   band computation breakdown (factor, path, ROCE premium)
    [symbol]/InvestabilitySheet.tsx     10-gate scorecard sheet
    [symbol]/RiskOverlaySheet.tsx       risk multiplier configuration sheet
    [symbol]/SnowballSheet.tsx          Snowball conditions + signal detail sheet
    [symbol]/GoldInputsSheet.tsx        gold ETF only: read-only inputs behind its bands (replaces the stock-model rows)
    [symbol]/TranchesSheet.tsx          Buy Levels sheet (signal pill + descriptor + TrancheSection)
  portfolio/
    page.tsx                            server page — fetches, runs buildPortfolio, passes finished data
    PortfolioClient.tsx                 renders the summary + sections; sort/filter/open state, Prices button, PPF/EPF inline edit
  transactions/
    TransactionsClient.tsx              transaction list, filters, import entry point
  dividends/
    page.tsx                            server page — loads getAllDividends + getTransactions
    DividendsClient.tsx                 By Stock / Timeline segments, symbol filter, StockDividends sheet

lib/
  amfi.ts                                AMFI NAV history + scheme-master parsing, staleness guard — see "MF NAV Fetch Flow" and "MF Scheme Search"
  mf-nav-sync.ts                        syncMfNav + latestNavRows: AMFI window → mf_navs — see "MF NAV Fetch Flow"
  mf-schemes.ts                         AMFI scheme master: syncMfSchemes, searchMfSchemes, schemeTypeLine — see "MF Scheme Search"
  fund-name.ts                          fundDisplayName: how a stored MF name is shown (pure, client-safe) — see "MF Scheme Search"
  band-calculator.ts                    v9 band math
  snowball.ts                           Snowball signal model + shared display helpers (signalLabel, signalColor, signalStrategyWord)
  instrument.ts                         Pure instrument helpers: `isNseExchange` (IND vs overseas row), `isValidYahooSymbol` (#154). Overseas instruments are registered from Plan via `lookupInstrument` / `registerInstrument` in `app/actions.ts`, not a code list
  trade-fx.ts                           `tradeFxRate` (rate stored on a trade: 1 for INR, the supplied rate for USD, null = reject) `inrTransactions` (equity tax pipeline, harvesting and dividends take INR trades only; foreign trades feed the Foreign tax buckets, #161) (#153) and `inrPerUnit` (INR per unit of each instrument's quote currency, for currency-correct P&L) (#154)
  fx.ts                                 USD->INR helpers: parseYahooFxHistory, USDINR_PRICE_KEY
  stock-prices.ts                       saved-price helpers: heldSymbols, resolveCmp, buildPriceUpdate — see "Price Fetch Flow"
  price-day.ts                          resolvePriceDay, dayMove: which day Portfolio shows, and a day's move — "Price Fetch Flow"
  portfolio-day.ts                      atPriceDay: saved closes/NAVs → that day's prices for buildPortfolio
  load-portfolio.ts                     the server read behind Portfolio and its detail pages
  price-freshness.ts                    istDay, shortDate
  holdings-sort.ts                      Portfolio list sort (sortHoldings, nextSort) + returnMetric
  portfolio-compute.ts                  buildPortfolio: every Portfolio number (rows, per-scope totals, section headers, XIRR) from raw txns + saved prices
  portfolio-scope.ts                    The scope engine: tagged units → ScopeData for All / Equity / India / US / Debt / Gold (totals, bar, section headers); wholePercents
  interest-estimate.ts                  PPF/EPF interest earned since the latest interest row, plus the dated rate lists (#253); added to the ledger balance, never stored
  exposure.ts                           mfRegion: a fund is US when its name says so
  compute.ts                            dashboard row computation + band signals
  data.ts                               cached Supabase fetchers
  fetchStockDetailProps.ts              server-side stock detail loader
  formatter.ts                          formatPrice() and all number formatting
  fy-utils.ts                           FY date ranges and labels
  close-sources.ts                      Daily closes per holding: NSE end-of-day file, CNBC (US, London), else Yahoo (#262)
  market-data.ts                        Yahoo Finance CMP + 52-week range fetching; takes full Yahoo symbols, no exchange assumed
  stock-master.ts                       `stocks` instrument master: getStocks, ensureStocks, isValidStockSymbol
  types.ts                              DB and UI types

components/
  AddTxnModal.tsx                       add transaction bottom sheet (all asset types)
  BandBar.tsx                           band bar visualisation with CMP pin
  BottomNav.tsx                         fixed bottom navigation
  detail-rows.tsx                       DetailRow, CompRow, SectionLabel — shared label:value layout primitives
  FYPicker.tsx                          fiscal year selector
  TrancheSection.tsx                    tranche list + add/generate actions
  StockDividends.tsx                    dividend list + refresh/confirm sheet for a single symbol
  UserMenu.tsx                          settings menu, Gemini key, plan entry, screen-scoped settings actions
  icons.tsx                             all SVG icons — check here before adding inline SVGs

supabase/
  schema.sql                            canonical schema
  migrations/                           incremental DB changes
  seed.sql                              sample FY/allocations
  seed-bands.sql                        optional sample PE-only buy bands
```

---

## Local Development

`npm run dev` is risky on this 8 GB machine. A `next dev` left running unattended was observed (macOS resource-monitor diagnostics, 2026-09-18) escalating from ~120 KB/s to 160+ MB/s of disk writes over ~21 hours before the machine became unresponsive, consistent with unbounded cache growth or swap thrashing on this hardware. Confirm it is killed before ending a session (`lsof -ti:3000`, not just closing the terminal tab).

`next.config.ts` pins `turbopack.root` to this repo because Turbopack's auto-detection otherwise walks up to a stray `~/Projects/package-lock.json` and scopes its file watcher to all 15+ sibling repos under `~/Projects` instead of just `haku/`. A real bug worth keeping fixed, but unconfirmed as the sole cause of the above; treat both as live risk factors.
