# Haku — Product

## Purpose

Haku answers two questions in daily use:
1. **How much have I allocated?** — total and per stock, FY and all-time
2. **Is any stock in its buy zone right now?**

It is not a portfolio tracker. P&L, unrealised gains, and market value are
secondary context — never the lead. Every screen's hierarchy follows from this.

---

## Vocabulary

Consistent terms across the entire app. Never mix these with synonyms.

| Term | Meaning | Never use |
|------|---------|-----------|
| **Planned** | A row's amount for the year (its share of its sleeve) | Budget, limit |
| **Invested** | Cost of what was bought and is still held (`currentCost`) | Spent, deployed |
| **Left** | Planned − bought + sold. Stock Detail calls it "Remaining Allocation" | Balance |
| **CMP** | Current Market Price | Price, LTP |
| **Signal** | Deep / Buy / Hold / Trim — derived from CMP vs bands | Zone, status |
| **Snowball Signal** | Add Aggressively / Add Slowly / Wait / Trim — derived from zone + 3 fundamental conditions | Conviction, score |
| **Tranche** | A planned buy order at a specific price and qty | Order, lot |
| **Bands** | The PE/PB/EV-derived price zones for a stock | Levels, targets |
| **Financials** | EPS, BVPS, EBITDA inputs that generate bands | Fundamentals, data |

---

## Investment Math

### Left and Invested

Two measures of a plan row, for different purposes. They must never be conflated.

#### Left — what the row can still take this FY

`Left = budget - FY bought + FY sold`, in whole rupees (`rowLeft` / `rowActivity` in `lib/compute.ts`)

- The same for stock, gold ETF, mutual fund and SGB rows. PPF has no sells: budget less the FY's deposits.
- **Sold is the money received**, profit included, whichever year the units were bought. Selling raises the holding's
  plan for the year, so Left can be above the budget (shown as e.g. 140%). It is never floored.
- Buy levels are sized from Left.
- Left can be negative (over-invested).
- Every row takes the FY from the transaction date.
- Every sale counts, including money that is then withdrawn. Lower the plan if it will not be reinvested.

#### `currentCost` — what you have deployed this FY (display only)

`currentCost` = the cost of shares bought this FY that you still hold,
computed using the **sequential average-cost method** on this FY's transactions only.

**Same scope as everything else on the allocation screen** — budget, remaining,
bar fill, donut — all FY-scoped. `currentCost` is no different.

**How it works — process this FY's transactions in date order, a day's buys before its sells:**

- **Buy:** add the buy amount to a running cost basis.
- **Sell:** retire `soldQty × currentAvg` from the cost basis.
  The remaining shares keep the same per-share cost.

**Why sequential, not just sum(buys) − sum(sells):**

If you bought ₹1L of ITC, harvested for ₹2.5L (full exit), then re-bought ₹75K:
- Wrong (net): buys − sells = 1.075L − 2.5L = −1.425L → clamped to 0. Re-entry invisible.
- Correct (sequential): after the full exit, cost basis drops to ₹0. Re-entry of ₹75K → `currentCost = 75K` ✓

A sell permanently retires shares and their cost. Subsequent buys start fresh.

**What about holdings from a prior FY?**

`currentCost = 0` if there were no transactions this FY — even if you hold
shares from last year. Those show up in `qty` / `avgCost` (all-time) which
drives unrealised P&L on the bands screen, not the allocation screen.

**`qty` and `avgCost` are all-time** (using all transactions, not FY-filtered).
They are only used for unrealised P&L calculations, not for the allocation screen.

#### FY names

A FY is named by the calendar year it starts in: April 2026 – March 2027 is **FY26** (`fyName` in `lib/fy-utils.ts`).
Yearly writes the same year as `FY 26-27`.

#### A trade's FY is its date

A transaction counts in the FY (Apr–Mar) that contains its trade date, for every
asset. Nothing is stored for it, so a trade entered before its plan existed counts
once the plan is created, and a date edit moves it.

#### Why the split matters

| This FY, on a budget of 3L | Left | `currentCost` |
|----------|---------|---------------|
| Buy 1L, hold | 2L | 1L |
| Buy 1L, sell all for 2.5L | 4.5L | 0 |
| Then buy 75K again | 3.75L | 75K |
| Sell older units for 1L, buy nothing | 4L | 0 |

---

### FY total and carryover

What a FY leaves unspent moves into the next year's **total**, which is then split by that year's sleeve and row %s.
Nothing is carried per holding.

`pool = budget + carryover`
`carryover = max(0, previous FY's pool - everything the previous FY deployed, net of sales)`

- Deployed = every stock and gold ETF buy less sell (in the plan or not, so selling an unplanned holding counts
  here), PPF deposits, and mutual fund and SGB buys less sells. Physical gold is left out.
- **Computed, never stored** (`withCarryover` in `lib/sleeves.ts`, applied by `getFiscalYears` in `lib/data.ts`):
  correcting an earlier year's transaction moves later totals.
- Applies only once the previous FY has ended. The first FY has none.
- Never negative. Investing over the pool is fine and carries nothing; it is not taken off any later year. "Over" is
  judged on the year's whole pool, not row by row.

---

---

## Navigation Structure

```
Bottom nav (always visible)
├── Allocation      — Overview of all stocks + FY allocation status
├── Buy Bands       — All stocks with band bars, tranche management
├── Portfolio       — Holdings across stocks / MF / gold / PPF / EPF
├── Transactions    — Full transaction history, filterable
└── + (FAB)         — Add transaction

Plan is not a tab: it is reached from Allocation's Plan figure ("Edit plan").
```

**Add transaction stock chips:** quick picks, not the whole list. Buy shows the stocks (and gold ETF) in the plan of the year the trade is dated in; Sell shows those currently held. A **More** chip shows every one ever planned or held. A picked stock always shows; when there is nothing to narrow to (no plan that year, nothing held) all show. A sale is not checked against the quantity held. The sheet reads its stocks, their currencies and the held funds when it opens (`loadAddOptions`); a failed read shows "Could not load" with Retry, and a stock cannot be saved before the read. On a stock screen (Stock Detail, Band Detail, Portfolio stock) + starts with that stock picked.

**Zerodha import:** a trade already saved is skipped, matching on symbol, date, buy/sell, quantity and price, counted (a file with three identical fills against one saved adds two). The file is saved whole or not at all; the result reads `N imported · M already there`. So an imported trade whose quantity, price or date was edited, or whose ticker was renamed, is added again by a re-import of the old file.

**Stock Detail** is a drill-down from both Allocation and Buy Bands.
It is not in the bottom nav — it is always reached via tap on a stock row.

**Financials Edit** is a sheet within Stock Detail — not a standalone screen.

**Adding a mutual fund** (FAB → Mutual Fund): the Fund field searches every AMFI scheme by name — type 3+ characters, all words must match — with funds you already hold listed first. Each result shows the plan and a type line (`Debt · Liquid Fund`); picking one creates the holding on its first buy. A new fund appears in Portfolio → Mutual Funds as soon as it has units, filed under Debt or Equity by the same rule the Portfolio uses (liquid, overnight, arbitrage, debt, gilt and similar categories are Debt). Its NAV arrives with the next Prices tap. Detail: `docs/architecture.md` "MF Scheme Search".

---

## Daily Flow

```
Open app
  └── Allocation screen
        ├── Scan: which stocks have remaining FY allocation?
        ├── Scan: overall FY deployed vs remaining
        └── Tap stock → Stock Detail
              ├── See: is it in buy zone? (band bar)
              ├── See: how much FY allocation remains?
              └── If in buy zone → go to Buy Bands tab
                    └── Add tranche or buy on trading platform
```

---

## Screen-by-Screen IA

### 1. Allocation Screen
**Purpose:** Daily overview — allocation status across the plan, by sleeve.

**Priority order:**
1. FY selector (which year am I viewing)
2. FY summary strip — **Plan** (the sum of the rows' budgets, not the FY pool), **Left**, **Invested**, with a bar. Tapping Plan opens the Plan screen on the year being viewed (Edit is on its Plan line).
3. One **section per sleeve that has rows** (Equity, Debt, Gold order; a sleeve with no rows has no section here). The section header is the strip one step down — the sleeve's own Left and Invested, summed over its rows — and collapses its rows; open/closed is remembered per device (`haku_alloc_<sleeve>`); with nothing remembered, Equity is open and Debt and Gold are closed.
4. **Rows** under their header (alphabetical): each shows
   - Primary: the name (stock symbol, PPF, or a fund's short name)
   - Left (muted): Remaining (FY) + its %
   - Invested (hero, bold): Invested (currentCost) + its % — matches the bar
   - Bar fill: currentCost as % of the row's budget (green)
   A row (or section) with no plan shows its amounts with no %, since there is nothing to take one of (sale money can sit in a 0% row). Rows have no caret; a stock row opens its Stock Detail, the PPF row opens Portfolio, a fund row opens that fund's Portfolio page (Portfolio itself while the fund has no holding yet), the SGB row opens Portfolio, and the GOLDCASE row opens its Buy Bands page (`/bands/GOLDCASE`), since it has bands and buy levels like a stock.
   **Finished rows** (nothing left, exactly used up or over — an overshoot is not shown here; Plan shows it as a negative Left): open rows come first, then one **Completed** line carrying the finished names (whole names as far as they fit, then `+N`) that unfolds them below it; it starts closed and is remembered per device (`haku_alloc_<sleeve>_done`). A finished row is faded and compact: name and Invested, nothing under Left, no %, no bar. A sleeve with every row finished has no Completed line: its header is greyed, reads **Completed** and the invested amount beside the caret (no %), keeps its place, and opens straight onto its rows.
   **Left on a section header and the strip is what the open rows can still take:** a finished or over row adds 0, so Left is the open rows' figures added up. A row's own Left, Plan and carryover are unchanged.

**Pinning:** the page header always sticks. Once the full strip has scrolled away, a trimmed strip (Plan | Left | Invested + bar, no "Edit plan", no %) joins it, and the current section's header pins beneath both, so the totals and the sleeve you are in stay in view. Collapsing sections does not unpin the strip.

**Fund rows (#181):** a row of kind `mf` in the Debt sleeve; its `symbol` is the AMFI scheme code and its name is the fund's short name (`fundDisplayName`). Plan = its % of the Debt sleeve; Invested and Left follow the stock rule, from the MF buys and redemptions dated in the FY.

**Gold rows (#182):** a row of kind `gold` in the Gold sleeve; its `symbol` is `SGB` or `GOLDCASE` (the listed gold ETF, exchange NSE; one row each per FY; physical gold is not planned). Plan = its % of the Gold sleeve; Invested and Left come from the FY's net buys — SGB from `sgb_transactions`, GOLDCASE from `transactions` (buys and sells in the FY — the stock rule). A GOLDCASE row is bought through the Add transaction Stock chips (a gold row with a gold-ETF symbol is a chip); the Gold tab there is SGB | Physical only. Physical gold buys are in neither Invested nor carryover.

**PPF row:** Plan = its % of the Debt sleeve; Invested and Left come from the FY's PPF deposits (no sells, so Invested = deposited). Stock rows are unchanged: a stock's budget is its % of the Equity sleeve.

**Invested / Left semantics (strip and rows):** Invested amount **and** its %
derive from `currentCost`; Left amount **and** its % derive from
`budget − bought + sold` (remaining). These are different measures (see Investment Math
above), so the two percentages need not sum to 100 — never force them to by
computing one as `100 − other`.

**What is NOT here:** Band bars, tranche details, CMP, P&L. Free (unallocated) money in a sleeve or the pool — that is on the Plan screen.

---

### 2. Buy Bands Screen
**Purpose:** Scanning and acting — which stocks are in buy zone, add tranches.

**Priority order:**
1. FY selector
2. Primary action row — operational actions only (`Refresh CMP`, `Regen Bands`); global valuation settings such as `Set 10Y Yield` belong under the settings icon, not in this row. `Set 10Y Yield` is typed and shown in % (`7.12`) and stored as the decimal; Save stays off until the stored value has been read. `Regen Financials` lives inside the Financials sheet (per-stock), not in this row.
3. One row per stock, alphabetical (rows never move with price): symbol, a mini band bar with the CMP on it, the CMP, chevron. A row with nothing left is dimmed. Tapping opens Band Detail, where the band prices and Buy Levels are. Index funds have bands but no Buy Levels.

**Regen Bands (all)** runs three stocks at a time, shows how many are done, and names the ones that failed (they keep their old bands). Switching year replaces the page (no extra Back step), with a spinner until the new year is read.

**Buy levels** change only on Generate or a hand edit (Add, edit, delete, Clear all). Regen Bands and Refresh CMP leave them as they are. A failed write shows in the sheet.

**Refresh CMP** updates prices and the 52W range only, index ETFs included. Bands and their inputs change only on Regen Bands.

**What is NOT here:** Allocation amounts, P&L.

**Gold ETF row (#199):** GOLDCASE, when it has a Gold plan row, is listed here among the stocks (same symbol, mini bar and price) and banded by playbook Part E, not the stock model. Regen Bands on it fetches GOLDBEES' weekly closes, GOLDCASE, Nifty and gold per gram in one moment, applies the guards (a failed guard saves nothing), saves the bands. Its buy levels are sized from the Gold sleeve (row % x Gold sleeve), and its spend counts the gold ETF transactions, which `getTransactions` leaves out.

---

### 3. Stock Detail Screen
**Purpose:** Drill-down on one stock — band position + allocation context.

**Priority order:**
1. Symbol (header, with Back)
2. `Regen Bands` and `Refresh CMP`
3. Band bar with CMP pin, then 52W low · Current price · 52W high — always visible. Prices change only on a tap
4. **FY section** (this year's planning view):
   - FY Remaining (most important — drives next action)
   - FY Planned, Sold (only when something was sold), Bought
   - Shares + Avg Cost
5. **All-Time section** (honest deployed capital):
   - Total Invested (currentCost = allTimeQty × allTimeAvg)
   - Total Allocation across all FYs
   - Shares held (all-time net qty)
   - Avg Cost
6. **Snowball Check** — tappable row (shown only when holding shares); opens Snowball sheet with zone, 3 conditions, entry strength, and prior-snapshot comparison. Signal pill shown inline on the row.
7. Tranches — Generate / Add / list; Buy Levels sheet header shows Snowball signal pill + descriptor line ("{n} tranches · Aggressive / Measured") when tranches exist. Not on index funds (NIFTYBEES, JUNIORBEES, SPYL), which are bought as money comes in (playbook Part C)
8. Edit Financials button — opens sheet (rarely needed)

**What is NOT here:** Transactions, P&L hero, manual CMP input.

**Gold ETF (GOLDCASE, #199):** the same screen without the stock-model rows: no Risk Overlay, Snowball, Investability, Financials or Band Computation. The band bar, 52W strip, Allocation, Investment ("Units Held", not "Shares Held") and Buy Levels are the stock ones. One row is new, **Gold inputs** (zone on its right), a read-only sheet of what the bands were computed from: GOLDBEES price, 200-week average, distance from it, 52-week high and distance below it, Nifty 50, gold per gram, Nifty / gold, signal, and when it was updated. Regen Bands is the only way to refresh it; there is nothing to edit.

---

### 4. Transactions Screen
**Purpose:** Record-keeping — what did I buy/sell and when.

**Priority order:**
1. Filter by stock (optional)
2. Grouped by month
3. Per-transaction: Symbol, qty × price, date, amount

**Views (#176):** a `Log ⌄` / `Yearly ⌄` menu at the left of the control row (Filter and Import sit at the right; applied filters get their own line below). **Log** is the default: the month-grouped list above. **Yearly** is one row per Indian FY (Apr–Mar, by trade date), newest first: `+in` (green), `−out` (red), net (`in − out`, bold, primary colour; a net-selling year shows a minus). Tapping a year opens its Equity / Debt / Gold lines, which add up to the year. Classes follow the Portfolio pie: stocks and equity funds are Equity; debt funds, PPF and EPF are Debt; all gold is Gold. PPF/EPF interest rows count as neither in nor out. Yearly applies the Asset / Type / Stock filters, ignores the Date filter, and is not offered on a single-stock or single-fund view. Math: `lib/invested-by-year.ts`.

**Note:** Transactions are NOT shown inline on Stock Detail. Users who want
transaction history for a stock filter the Transactions tab.

---

### 5. Plan Screen
**Purpose:** FY setup — set the pool, split it into sleeves, set each row's share, review carryover.

**Priority order:**
1. FY selector + **Plan** (the pool: FY budget + carryover), one line: `Plan`, then `base + carryover N` (empty when there is none), then the pool amount in the accent colour
2. **Sleeves** — Equity, Debt, Gold — each a collapsible section: its name, its share of the pool, what its rows have **Invested** and what is **Left** (both summed over its rows, as Allocation's section headers). Tapping anywhere on the header collapses or expands it (the caret rotates); the share is plain text, and a sleeve with no rows has nothing to open
3. **Rows** inside each sleeve, one line each: name, its share of the sleeve (blue — the thing you set), **Invested** (muted; the cost of this FY's buys still held) and **Left** (Planned − bought + sold; red and signed when negative, and the word **No funds** in red when nothing is planned for the row, e.g. its sleeve is at 0%). No company name and no per-row carryover split (carryover is stated once, under Plan). No caret on a row — the row taps (Portfolio's convention); the caret is only on a section header, where it means collapse
4. Investability gates (per stock)

**One grid:** every line — column heads, sleeve headers, rows, unassigned lines — uses the same columns: name | share (centred) | invested | left (right), heads "Share", "Invested" and "Left". A share is always its share of its parent (a sleeve of the pool, a row of its sleeve), so the figures line up all the way down. A row's planned amount is not a column: it is in the row sheet. **Free money is a line, not a badge:** after a sleeve's rows, "Unassigned N%  amount" (muted, the amount in the Left column) when they fall short of the sleeve, or "Over −N%  −amount" (red) when they overshoot; after the three sleeves, the same line for the pool. A line is shown for any gap worth 1 rupee or more (N to 2 decimals, `<0.01` below that), so no line means fully covered; a sleeve's line stays when the sleeve is collapsed.

**Closing a gap (#220):** tapping a sleeve's line opens a sheet of its rows, each with its share and Left as they are now. The picked row alone shows its share before and after taking the whole gap (`absorbPct` in `lib/sleeves.ts`) and what its Left would become. Save: that row's share moves and the sleeve is exactly 100. A row that would fall under 0.01% is not listed. Under an Unassigned gap the sheet also has Add to Plan; with no rows to list, the line opens Add directly. The pool's line does not tap (it is a split change).

**Sleeves (#180):** the three sleeves are always listed (a sleeve at 0% with no rows is just a header and does nothing when tapped). Section open/closed is remembered per device (`haku_plan_<sleeve>`). The model, defaults and formula are in "Plan sleeves (#180)" above.

**Editing the plan (#202, replacing #194's Edit mode):** there are no modes, no draft and no Cancel / Done header; the FY picker and settings cog stay. Two sheets, each saved with its own Save:
- The **Plan** line at the top (budget + carryover, the pool, and **Edit**) is one full-width tap target that opens the **Plan sheet**: the FY budget, the read-only carryover from the prior FY, the Equity / Debt / Gold split (steppers of 1 point, or typed, each with its amount at the live budget + carryover), the Plan total and Delete Plan.
- Tapping a **row** opens the **row sheet**: the row's share (stepper and slider), the figures (Planned / Sold / Bought / Left, Was and Now, and the sleeve total), Category, Rename Ticker and **Remove from Plan** (with a confirm; transactions are kept). Removing a row is only done here. Category, Rename and Remove save at once; the share saves with Save.

Every save of the pool, a row's share or an added row is **one database transaction** (`savePlan` -> `save_plan`): it all applies or none of it does, and a refusal (a missing budget, a duplicate symbol, a value out of range) keeps the sheet open with the reason. Nothing is blocked otherwise — a total over 100 shows red and saves.

**Years:** the FY picker's **New fiscal year** adds one; on Plan the picker shows even with only one year. A year
with trades (any stock, gold ETF, mutual fund, SGB or PPF entry dated in it; not physical gold, EPF or dividends) has
no Delete Plan and no Clear All: its budget, split and single rows stay editable. Any other year can be deleted, which
removes its rows, buy levels and advance tax paid, and later years' carryover is worked out without it.

**Rename Ticker** (NSE stock rows): Save asks "Rename X to Y?" first. The rename moves every year's plan rows, trades, bands, buy levels, investability and dividends to the new symbol, or nothing. It is refused when the new symbol has no NSE quote or already has data. A failed Category, Remove, Clear All, copy, New Plan or Delete Plan says so where it was tapped.

**Failed saves** are shown where they happened and the sheet stays open: advance tax paid, risk overlay (only a value between 0 and 1 can be saved; blank never clears it, Remove Overlay does), investability scores (Done sends a pending edit first, and so does leaving the screen another way), dividends, and Refresh CMP (names the stock, or counts them).

**Add to Plan:** one row at the bottom opens the Add sheet — one sheet, so switching Type changes only its body and the sheet does not re-open. The row is stored when the sheet's Add is tapped. Add to Plan from a sleeve's **Unassigned** gap opens the same sheet already on that sleeve's Type, with the % starting at the exact free share (Equity at what is left of 100; Debt and Gold likewise, once a fund or instrument is chosen); Type can still be switched. Its **Type** control is Equity | Debt | Gold; Equity and Debt are always offered, Gold only while an SGB or GOLDCASE row is still missing. Equity adds a stock (symbol, Market, %, category — unchanged). Debt has an **Instrument** control, PPF | Fund (PPF is offered only while the FY has no PPF row). PPF is just its % of the Debt sleeve, one row per FY (symbol `PPF`). Fund opens a search of AMFI schemes limited to debt and arbitrage funds (arbitrage is Debt in the plan only; the Portfolio pie keeps `mfAssetClass`); a fund already in the plan shows dimmed with "In plan" and cannot be picked; once picked the same % control and figures follow, with a Change link. Funds edit and remove like any row, without Category or Rename. Gold has an **Instrument** control, SGB | GOLDCASE, listing only the instruments not yet in the plan (absent when one is left); then the same % control and figures. Gold rows edit and remove like a fund row, without Category or Rename.

**Add and row sheets (#165, #202):** the row's share is set in the sheet, when it is added and afterwards.
- The stepper's − / + always move **0.1**. The slider moves in 0.1 steps when the range is 25 or less, and in **1** steps when it is wider (`pctStep` in `lib/sleeves.ts` — a 0–100 slider in 0.1 steps is 1,000 positions and jumps under the finger); any value can be typed to the 0.1. Stored as `NUMERIC(9,6)`. Totals are summed unrounded and shown to 2 decimals; a slider's maximum is the exact free share, so filling it makes exactly 100.
- **Match Invested (#215):** a button in the row sheet (not the Add sheet), under the slider, carrying the row's Invested amount. It sets the share that plans exactly that (`matchPct` in `lib/sleeves.ts`); Save stores it like any other share, and nothing remembers it was matched, so it does not follow later trades, budget or split changes. Greyed once Planned equals Invested; absent with nothing invested or an empty sleeve. Such a share shows two decimals (`formatShare`). After a sale this FY, Left then reads the profit or loss on what was sold.
- Under the %, a figures table: **Planned** (the row's % of its sleeve amount), **Sold** (this FY's sales; only when there are any), **Bought** (this FY's buys; for PPF, the FY's deposits), **Left** (Planned + Sold − Bought, red when negative), then **<Sleeve> total** — Equity total / Debt total — (% of the sleeve allocated across its rows, counting this row at its new %; red over 100). The row sheet shows Was and Now columns for Planned and Left; Add shows Now only.
- Cutting a stock below what is invested is allowed; Left goes negative. Changing a % does not regenerate tranches — that stays manual.

---

### Portfolio: scope (#249)

Portfolio sections are **instruments** (Stocks, MF, SGB, Physical, PPF, EPF; a section appears when held); asset class and region are not sections but a **scope**: one control under the summary that decides what the whole screen adds up. Nothing on the screen is outside the scope.

**The control.** A bar and, under it, a menu at the left (`All ▾`) with the bar's legend at the right. The menu offers **All · Equity · India · US · Debt · Gold**; India and US are nested (indented) under Equity and are offered only while a US holding exists (a lone India scope would be Equity again). Each row shows its amount. With one class held, All and that class are the same page, so the class scopes are not offered; with nothing left to pick, no menu is drawn. The scope is screen state only (not stored, not in the URL); one that has emptied (the last US holding sold) falls back to All.

**The price date (#260).** Every Portfolio figure is as of one day: the latest trading day before today that every holding has a price for (`lib/price-day.ts`). Today is never shown. If that is the previous session the screen reads `1D`; otherwise (a fund's NAV not out yet, or nothing tapped since) the 1D labels and every row carry the date, e.g. `21 Dec Gain`, and the Prices button shows its dot.
- Trading days are the Nifty's. US stocks and COMEX gold count as known up to the day before they were fetched, so a market shut abroad holds nothing back.
- A holding more than 3 sessions behind stops holding the day back, adds no 1D and shows its own date. One never priced counts at cost.
- **1D** = value at the day's end − value at the previous close − money put in that day + money taken out. So a buy on the day counts from its own price, a sale up to the sale price, and a later trade not at all. **1D %** is over the previous value plus money put in, of market-priced holdings only (no PPF or EPF).
- A holding's close is the exchange's official one: NSE's end-of-day file for NSE (the closing auction price where there is an auction), CNBC for US and London. Another exchange, gold and USD->INR use Yahoo's last hourly price, which can differ a little. A source that cannot be read leaves the saved closes and counts as a failed price.
- Portfolio and its stock, fund and gold pages use this day. Bands and Tax use live prices and the latest NAV.

**What follows the scope:** the summary figures (Current Value, Gain, Invested, XIRR, 1D Gain, 1D %), the bar, each section header, and each section's rows. A section with nothing in the scope is not drawn; with no holdings at all the screen says "No holdings yet."

**Classes and region** (`lib/portfolio-scope.ts`). Equity = stocks (incl. USD holdings) and equity-class funds (`mfAssetClass`); Debt = debt-class funds (arbitrage is Debt here, as in the plan), PPF and EPF; Gold = SGB, physical gold and the listed gold ETF. Region exists for Equity only: a stock's is the `region` of its `stocks` master row (never inferred from its name); a fund is US when its scheme name contains the whole word "US" (or "U.S."), "S&P" (any spacing / `&amp;` / "S and P" / "SnP") or "Nasdaq" (`mfRegion`, `lib/exposure.ts`), else India. A US-named debt fund is Debt with no region. Debt and Gold have none.

**The bar** shows what the scope is made of, one level down: All → Equity / Debt / Gold; Equity → India / US (India and US keep this bar, the chosen part at full strength and the other dimmed); Debt → MF / PPF / EPF; Gold → SGB / GOLDCASE / Physical (a part appears when held). Percents are whole numbers adding to 100 (largest remainder). A scope with fewer than two parts has no bar or legend.

**Invariants** (pinned in `lib/__tests__/portfolio-scope.test.ts`): Equity + Debt + Gold = All; India + US = Equity; for every figure that adds (value, invested, 1D). A section's header is the sum of the holdings in it within the scope. A missing price or NAV counts at cost, as everywhere on this screen. `buildPortfolio` computes every scope on the server (`PortfolioData.scopes`) and ships the rows once, each tagged with its class and region (`PortfolioData.rows`); the client only filters them.

**PPF and EPF interest (#253).** Interest is credited once a year but earned daily, so the value would lag the passbook until the row is entered. The value is the ledger balance only (credited interest), so it matches the passbook; it feeds the section value, the totals and the gain. The **estimated interest since the latest year-end `interest` row** (dated 31 March, on or before today) (`lib/interest-estimate.ts`) is carried as the unit's `accrued` and added to the closing value of the section XIRR and every XIRR above it, never to a value, gain or percentage of the mix. The XIRR can therefore sit a little above what value minus invested implies. The estimate accrues daily on the running balance at the rate in force that day (a deposit earns from its own date) and compounds on 31 March; the rates are a dated list in the same file (PPF 7.1%, EPF 8.25%), edited when one is declared. It is never stored: the ledger holds only the rows the user enters, and entering the real year-end interest row moves the start to its date, so the estimate is replaced, not added twice. Any other interest row (a transfer claim's interest) is a mid-year addition: it joins the balance from its own date and starts nothing. A ledger with no year-end interest row has no estimate. The open PPF or EPF list shows it as one italic row at the top, `Estimated interest · Apr-26 to now` (the month after the year-end credit it starts from), with no pencil; it is absent when there is none. Invested stays deposits only.

**Section headers** read Invested · Value · XIRR (a column-label line sits above the first header). Every header is an XIRR over the cash flows of the holdings in it within the scope, "—" when there is none or gold has no price yet. Sold-out funds and gold batches keep their cash flows in the XIRR. The sort control is an icon in the open header of a section with two or more rows.

- **Listed gold ETF (#197, #249).** GOLDCASE is bought as a stock (Add transaction, Stock Detail) and is a row in the **Stocks** section (valued units × CMP, never per gram), so the Stocks header counts it. It is **Gold** everywhere a class is summed: the Gold scope, the Gold line of the yearly roll-up, filtered under Gold in the Transactions Log, and left out of the Equity scope and Dividends. In the Gold scope it sits under the Stocks header, with the SGB batches under SGB and physical gold under Physical (batch rows keep their grams).
- **Gold batch 1D (#250, #260).** A batch's 1D is its own share of the Gold total's move (see "The price date"). With no previous close the row shows —.
- **Gold batches and sales.** An SGB batch is a purchase month; physical gold batches by name. A sale has no batch of its own: it uses up purchases oldest first (physical: the same name first, then the oldest), and each batch's grams, invested value and XIRR count only its share. The sale is listed in full on every batch page it drew from. A sold-out batch is not listed; its sales stay in the Transactions Log.

### Portfolio: USD instruments (#131, unified in #153)

A USD stock / ETF (e.g. SPYL via IBKR) is an ordinary stock: its trades are `transactions` rows with a trade-date `fx_rate`, and its currency and region come from the `stocks` master. It is **equity**, so it is a row in the **Stocks** section, not a
section of their own — Portfolio sections are instruments; region is part of the scope (India / US under Equity).
- **Currency:** INR is the base everywhere. Cost is fixed at each trade's USD->INR rate (`amount` = quantity × price × `fx_rate`); value =
  qty × latest USD price × today's rate; P&L is one total INR gain (price + currency together); XIRR runs on the INR
  cash flows. With no price or no rate yet, the row has no value and counts at cost, like an MF without a NAV.
- **Row:** the standard HoldingRow, named by its symbol like every stock, plus one muted line under it — `$110.42 · 62 units` (or just `62 units`
  without a price). No ₹ symbol anywhere. Rows are ordered by symbol like every other stock.
- **Totals:** the Stocks header, portfolio totals, 1D change, overall XIRR and the donut (as equity) all include them.
- **Add / edit:** a US holding is planned first (Plan, below), then bought from the Stocks Add modal like any plan
  stock — SPYL is a chip once it is in the plan. A non-INR instrument takes a price in its currency and the form totals in that currency. On Save the server
  fetches the trade date's rate from Yahoo (else the trading day before; today's trade takes the current rate) and stores it on the trade. If none comes back, an alert says so and a rate field appears to type it.
  On an existing trade the rate is editable; a changed date takes its own rate unless one is typed in the same edit. The master row is created on the first buy. In Transactions they are Stocks
  rows (INR amount, trade-date rate in the detail line) with inline edit / delete.
- **Detail:** the same `/portfolio/stock/[symbol]` page as any stock; value is qty × price × today's rate and the price shows in USD.
- **Scope:** portfolio-only — no bands, tranches or investability. Taxed in their own Foreign LTCG / Foreign STCG buckets on the Tax report (`docs/tax-rules.md`); excluded from harvesting.
  It does take a yearly budget (below).

### Plan / Allocation: overseas instrument budget (#146, #154)

An overseas instrument (SPYL) is a normal `stock_allocations` row in the FY plan, next to the stocks; its `exchange`
is the venue from the `stocks` master (`LSE`), not `NSE`.
- **Plan:** Add Stock has a Market control, **IND** (default) or **Other**. IND is the Indian-stock flow: type the
  symbol, a category, a %; the venue and `.NS` ticker are resolved automatically. Other asks for the Yahoo symbol
  (`SPYL.L`); after typing pauses, a server action quote-checks it and shows name, venue, currency and last price,
  and Add stays disabled until it resolves (unknown ticker: "No quote found"; non-USD: not supported). Add then
  creates the shared `stocks` master row (region `us`) from a fresh server-side quote, and the plan row with the chosen
  category (the Category picker is the same as for stocks; SPYL defaults to `S&P 500 Index`). The symbol must equal the Yahoo ticker's base (`SPYL` for `SPYL.L`) and must not already
  resolve as an NSE listing, since the master row is shared by every user. The % total, the 100% badge, the budget, Remove, and copying a plan into the next FY treat it
  like any row. Rename is not offered for an overseas row.
- **Allocation:** the same row as a stock (Left, Invested, progress bar) with no band or signal; it opens the stock
  detail page (`/stocks/[symbol]`) like any row, with or without transactions. Plan / Left / Invested totals include it.
- **Rupee values** (stock page, Portfolio): the native price is converted at today's USD->INR before it is set against
  INR cost; with no rate saved the figure is absent, never mixed-currency.
- **Left and carryover:** the same maths as stocks, from `amount` (INR at the trade-date rate); FY membership is by
  trade date.

---

### Plan sleeves (#180)

The FY pool (budget + carryover) is split into three **sleeves** by %: Equity, Debt, Gold (`fiscal_years.equity_pct` / `debt_pct` / `gold_pct`, default 100 / 0 / 0). A plan row takes a % of **its own sleeve**, so:

`row budget = row % x sleeve % x pool` — one definition, `rowBudget` / `sleeveBudget` in `lib/sleeves.ts`, used by Allocation, Bands, Stock Detail and tranche generation.

- **No split set = all Equity.** Every stock budget is then exactly `row % x pool`, as before sleeves. A missing value (an FY cached before the columns existed) reads as the default.
- **Sleeves may total under 100.** The rest of the pool is unassigned. A sleeve may be 0% (Gold usually is).
- **Row kinds.** `stock` rows are Equity, `ppf` and `mf` rows are Debt, `gold` rows are Gold. Features that only make sense for a stock (bands, tranches, price refresh, Stock Detail, investability) read stock rows only.
- **PPF invested** = deposits in `ppf_transactions` dated inside the FY. Interest and withdrawals are not invested money.
- **Fund and gold rows** follow the stock rule for Invested and Left (see Investment Math).
- **Carryover** is worked out for the whole pool (see FY total and carryover). A listed gold ETF (GOLDCASE, GOLDBEES) is gold, not stock, and is counted once.
- **Allocation counts allocated money only:** its Plan figure is the sum of the rows' budgets, not the pool (unchanged from before sleeves).

---

## Information That Appears on Multiple Screens

Some information is shown in more than one place. This is intentional but
must be consistent — same label, same format, same precision.

| Information | Allocation | Buy Bands | Stock Detail | Plan |
|-------------|-----------|-----------|--------------|------|
| FY Remaining | ✓ (per row) | — | ✓ (prominent) | — |
| FY Invested | ✓ (per row) | — | — | — |
| FY Planned / Sold / Bought | — | — | ✓ | — |
| All-Time Invested | — | — | ✓ | — |
| Band bar | — | ✓ | ✓ | — |
| CMP | — | ✓ | ✓ | — |
| Buy Levels | — | — | ✓ | — |
| Allocation % | ✓ | — | — | ✓ |

**Rule:** When the same number appears on two screens, it must use the same
label word (see Vocabulary above) and the same format (e.g. ₹3.8L not ₹3,80,000).

---

## Number Formatting

| Type | Format | Example |
|------|--------|---------|
| Large amounts (≥ ₹1L) | ₹XL or ₹X.XL | ₹3.8L, ₹18.2L |
| Medium amounts (₹1K–₹99K) | ₹XX.XK | ₹47.9K |
| Small amounts (< ₹1K) | ₹XXX | ₹842 |
| Prices (per share) | ₹XXX | ₹262, ₹1,041 |
| Shares | X,XXX (Indian comma) | 1,856 |
| Percentages | X.X% | 12.5%, -0.1% |
| All financial numbers | tabular-nums (tabnum class) | always |

---

## Empty and Loading States

| Screen | Empty state | Loading |
|--------|-------------|---------|
| Allocation | "No stocks in plan — add one in Plan" | Title + spinner |
| Buy Bands | "No bands yet" | Title + spinner |
| Stock Detail | Shows header + "No bands yet" + Edit Financials button | Inline |
| Transactions | "No transactions yet" | Title + spinner |
