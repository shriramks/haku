# Haku — Design

Mobile-first, iOS native feel. Every screen is a phone screen. Decisions default to Apple HIG
where unspecified. Inspiration: Stocks.app (information density), SpendStack (financial hierarchy),
Apple Wallet (colour discipline).

---

## 1. Typography

### The principle
Type communicates hierarchy before the user reads a word. A financial screen carries 3–4 tiers of
information in every row. The eye should land on the primary, scan to the secondary, and ignore
the rest unless it wants it. Size alone does not create hierarchy — size + weight + colour together
do. A 12px muted label reads as clearly tertiary as an 11px one, with better legibility.

### Scale

| Role | Size | Weight | Colour default | Use |
|------|------|--------|----------------|-----|
| `display` | 28px | 700 | text-primary | Page header titles ("Allocation", "Buy Bands") |
| `title-1` | 19px | 700 | text-primary | Important secondary numbers: CMP, stat amounts, section titles |
| `title-2` | 17px | 600 | text-primary | Card / section titles |
| `headline` | 15px | 600 | text-primary | Primary list item: stock symbol, tranche amount; Portfolio section-header label, invested, value, and % |
| `body` | 13px | 400 | text-primary | Standard readable content, band prices |
| `subheadline` | 12px | 400 | text-2 | Supporting context: signal label, date, lot size |
| `footnote` | 11px | 400 | text-faint | Dense metadata in lists: category, anchor type — deliberately unchanged, already iOS's smallest default caption size |

### Rules
- **Never use footnote for standalone text.** It only works when anchored next to headline or
  body text that provides contrast. A screen of footnote-sized text is unreadable.
- **Footnote is acceptable in dense list rows** (Plans, Transactions) where the primary text is
  headline size and the metadata is genuinely tertiary. The contrast between 15px and 11px is
  sufficient for hierarchy.
- **Numbers that users act on** (CMP, P&L, tranche amount) are never below `body` (13px).
  Prices are at minimum `body`, ideally `headline`.
- **Readable text.** Anything the user reads is at least `subheadline` (12px) at `--text-2` or
  stronger; numbers stay at `body` (13px) or above. `--text-faint` (25% opacity, ~2:1 contrast) and
  `--text-muted` (40%, ~3:1) fall below Apple's 4.5:1 for text, so faint is for decoration only —
  chevrons, placeholder dashes, disabled states — never a label or a figure. Applied to the
  Portfolio screen in #121 and to every label in the app in #130.
- **Two label roles, defined once in `app/globals.css`** (#130) — never write the recipe inline:
  - `.label-section` — heads a group of rows: Tax / Snowball / Band Computation group labels
    (`SectionLabel`), "Transactions" and the month bands on Stock / MF / Gold detail, Band Detail
    "Buy Band" / "Allocation" / "Investment", Reports, menu group titles, the Add-transaction "Asset
    type". 12px, 600, uppercase, 0.06em, `--text-2`. Spacing is set at the site (`SectionLabel`:
    `paddingTop: 16, paddingBottom: 2`).
  - `.label-field` — names a value, an input, a column or a filter group: form labels (Add, Add
    transaction, edit row, Plan), the Allocation strip and column heads, Band Detail's 52W strip,
    filter-sheet groups (Transactions, Dividends), Investability "Total score" / "Verdict", "Account" /
    "Appearance" in the user menu. 12px, 500, **sentence case**, `--text-2`.
  - Row metadata sitting beside a headline (dates, categories, lot sizes) stays `footnote` — that is
    not a label. A label never carries a currency glyph: say "Price", not "Price ₹".
- **The whole scale runs below iOS defaults, deliberately.** `footnote` (11px) sits at iOS's
  Caption 2 — the smallest size Apple allows by default — and is the one tier left untouched as a
  legibility floor. Every tier above it (`subheadline` through `display`) was shrunk ~10–13%
  app-wide (#137) after the shipped sizes read oversized in practice.
- **No helper text, anywhere in the app.** No hints, explanations, notes, disclaimers or "how this works" lines under fields, rows, sections or buttons. Screens carry labels, values and actions only. The one user is the builder and knows what each thing does; if something needs explaining, the design is wrong, not the copy.
- **tabnum** class on all financial numbers — prevents layout shift as digits change.
- Line heights: display/title 1.1–1.2, everything else 1.4.
- **Never use the ₹ symbol in UI or mockups.** Amounts use compact Indian notation via the
  `Num` component (e.g. `2.41 L`, `25 K`). Prices use `formatPriceNum()` from
  `lib/formatter.ts` — also no ₹ symbol.
- **Price precision:** a price is whole rupees from 100 up (no thousands comma below 10,000: `2450`, then `14,800`) and keeps up to 2 decimals below 100 (`19.52`, `15–16`), so a low-priced fund such as GOLDCASE is never shown rounded to a different price than its tick. `priceFormatter()` in `lib/formatter.ts` is the one place; Bands, band labels and Buy Levels all use it.

### What this looks like in a Plans list row
```
NIFTYBEES                    ←  headline (15px, semibold, text-primary)
Large Cap · 2.4 L budget     ←  footnote (11px, text-faint)
```
The contrast between these two is the hierarchy. The category does not need to be 12px — it needs
to be visually subordinate to the symbol, which it is at 11px given the 15px primary.

---

## 2. Colour

### Philosophy
One colour per semantic meaning. Never two shades of green meaning the same thing.
Raw hex values and rgba() never appear in component code — only tokens.

### Tokens (CSS variables — already in globals.css)

**Backgrounds**
```
--bg-primary    Page background
--bg-secondary  Card / sheet surface
--bg-tertiary   Input background, inactive toggles
--bg-nav        Nav bar (with blur)
```

**Text**
```
--text-primary  Primary content (100% opacity equivalent)
--text-2        Secondary content (~60% opacity)
--text-muted    Supporting (~40% opacity)
--text-faint    Metadata / disabled (~25% opacity)
```

**Structure**
```
--border        Standard border
--border-faint  Subtle dividers
--divider       List row separators
```

### Action / signal colours (Tailwind tokens — in tailwind.config.ts)

| Token | Value | Use |
|-------|-------|-----|
| `color.positive` | #34C759 | Gains, allocated, buy confirmed |
| `color.negative` | #FF3B30 | Losses, sell, trim signal |
| `color.accent` | #0A84FF | Interactive elements, CTAs, links |
| `color.warning` | #FF9500 | Mid/hold signal, caution states |
| `color.deep` | #30D158 | Deep value zone (distinct from buy — darker/richer) |

**Signal colours** (for band zone labels, used at lower opacity for fills)
```
signal.buy   → color.positive
signal.hold  → color.warning
signal.trim  → color.negative
signal.deep  → color.deep
```

### Rules
- Zone fills: signal colour at 28–35% opacity (`rgba(...)` or Tailwind `/30`)
- Zone labels (text inside the bar): signal colour at full opacity
- P&L positive: `color.positive`. P&L negative: `color.negative`. Never green-500/red-400.
- **Interactive elements** (buttons, links, any tappable element): `color.accent` only — never
  signal colours (positive/negative/warning).
- `color.deep` and `color.positive` are intentionally different. Deep value is a stronger buy
  signal than buy — it deserves a visually distinct colour.
- **Dimming (reduced opacity)**: allocation-done state only (Buy Bands rows 0.35; Allocation finished rows 0.45) — never use opacity to indicate
  buy/hold/trim signal.
- **No raw hex or rgba() in JSX component code.** Use token classes (`text-accent`,
  `bg-positive`) or `var(--token)` CSS variables only. Raw values belong only in
  `globals.css` and `tailwind.config.ts`.

---

## 3. Spacing

### Scale
```
4px   — tight internal gaps (icon-to-label, badge padding)
8px   — within a component (gap between lines in a row)
12px  — between related elements (gap between rows in a group)
16px  — section padding, standard card padding (px-4, py-4)
20px  — between components within a view
24px  — between major sections
32px  — between views / large structural breaks
```

### Rules
- **Horizontal page padding is always 16px (px-4).** No px-3 or px-5 in main content.
  Exception: modals/sheets use px-5 (20px) for the slightly more focused feel.
- **Card internal padding is always 16px (p-4).**
- **Every tappable list row uses the `.list-row` class (`globals.css`): 16px top/bottom padding, 56px minimum height.**
  Stock rows (Plan/Allocation/Bands via `RowShell`), Portfolio section headers and Report links all
  use it — never hand-code row padding. The one exception is a finished Allocation row (`.list-row-compact`: 12px, 44px minimum): it has one line and no bar. 44px (Apple HIG) is the hard floor for any tap target; 56px is our row choice.
- **Gap between two blocks = bottom padding of the first + top padding of the next.** Never add a one-off margin on top.
  Example (Portfolio): the summary block is 12 top / 20 bottom with 14px between its three metric rows (label `subheadline` over
  `title-1` number, 4px apart); first section row has 16 top → 36px text-to-text. EPF row 16 bottom + Reports label 16 top → 32px.
- Rows with a progress bar (Allocation) keep the bar inside the row, 12px under the numbers.
- Section labels (e.g. "Reports"): 16px above, 8px below.
- Section divider labels (e.g. "Completed", "Bear") get `px-4 py-2` — they are structural,
  not content.

---

## 4. Shape

### Border radius
| Token | Size | Use |
|-------|------|-----|
| `rounded-full` | pill | Badges, avatars |
| `rounded-lg` | 8px | Small chips, tags, inline pills |
| `rounded-xl` | 12px | Buttons, inputs, toggles |
| `rounded-2xl` | 16px | Cards, collapsed rows |
| `rounded-3xl` | 24px | Bottom sheets (top corners only) |

### Rules
- All cards: `rounded-2xl`
- All buttons: `rounded-xl`
- All inputs: `rounded-xl`
- Bottom sheets: `rounded-t-3xl`
- Never mix radii within the same component

---

## 5. Tap Targets

HIG minimum is 44×44pt. Every interactive element must meet this.

### How to achieve it without visual bloat
A button that looks small can still have a 44px tap target. When making the box itself 44px would change the layout, add the `tap-area` class (`app/globals.css`): the look is unchanged and taps register over at least 44×44.
```tsx
// The text is small but the surrounding div catches taps
<div className="flex items-center justify-center" style={{ minHeight: 44, minWidth: 44 }}>
  <span className="text-subheadline">Edit</span>
</div>
```

### Minimum sizes by element type
- Button (primary): 50px height, full-width or min 120px wide
- Button (secondary/ghost): 44px height
- List row: 56px height minimum (`.list-row`, 16px vertical padding)
- Toggle switch: 51×31px visual, but always wrapped in 44px touch target
- Icon button: 44×44px touch area (icon itself can be 24px)
- Filter chip: 36px height acceptable (small, but chips are supplementary UI)

---

## 6. Component Contracts

Recurring patterns that must be consistent across the app.

### NO CARDS — EVER

**There are no card components in this app. No `bg-secondary` rounded boxes wrapping content. No `rounded-2xl` containers. No elevated surfaces.**

Every screen uses one of two patterns:
- **Summary strips** — MetricCard numbers floating directly on `--bg-primary`
- **Detail content** — DetailRows sitting directly on `--bg-primary`, grouped by SectionDividers

Content is never "boxed in". Rows breathe on the page background. Groups are separated by SectionDividers (text labels) and spacing — never by horizontal lines, background colour changes or rounded containers. There are no horizontal lines in screen content or the sticky top header; only modal/bottom-sheet title edges keep one.

If you find yourself reaching for `bg-secondary`, `rounded-2xl`, or `p-4` on a container, stop. You are building a card. Do not do this.

### ListRow
```
[Icon zone 40px] [Content flex-1]         [Trailing]
                  headline (symbol)        body/headline (value)
                  footnote (metadata)      subheadline (secondary value)

Height: `.list-row` (min 56px, py-4)
Padding: px-4
```

### Portfolio section header (`SectionHeader` in `app/portfolio/PortfolioClient.tsx`)
```
label (headline, bold)   invested (headline)   value (headline, semibold, text-2)   gain % (headline, bold, by sign)   chevron
Grid: minmax(0,1fr) 58px 78px 78px 1rem, gap-x-2. Padding: px-4, min height 52. The whole header taps.
```
- All four columns are `headline` (15px) — matches the primary-row size used everywhere else (Allocation, Bands). Bold/semibold weight and colour (not size) distinguish it from the HoldingRows it heads.
- The % column is 78px: sized for the old 17px headline overflowing at +48.2 % (now 15px, so this has more headroom than strictly needed, but still holds an XIRR above 100 %).

### Allocation finished rows (`app/allocation/AllocationSection.tsx`)
- **Completed line** (after a sleeve's open rows): one button, min 44px — `.label-section` "Completed", the names (`subheadline`, `--text-2`, whole names then `+N`; absent while open), the section caret.
- **Finished row:** faded, `.list-row-compact`, name and Invested only. No word, icon, colour, %, bar or figure for an overshoot: there is nothing to act on.
- **Finished sleeve header:** name (`title-1`) at the left; "Completed" (`subheadline`) and the invested amount (`headline` semibold) together beside the caret, all `--text-2`. No %, not faded.

### Tax screen (`app/tax/`)
- Slab rate and Surcharge are two 44px rows at the top (label `body` `--text-2`, native select `headline` accent), 12px above and below. They drive every figure on the page, so they sit above all sections. Both are remembered per device in localStorage (`haku_tax_slab`, `haku_tax_surcharge`).
- Sections (Advance Tax, Total Tax, Harvesting) use the same header as Portfolio: `.list-row` (56px), bold `headline` label, the section's hero value on the right (Left / Total / remaining exemption, `headline` semibold `--text-2`), right chevron that rotates down when open. No margin between headers.
- Advance Tax: the section header value is a `subheadline` word then the amount: **Left**, **Balance** once the year is over, or **Paid extra**. The body is one row per due date, no summary, no column heads. Every row is a 3-column grid (`56px 1fr 1fr`, 8px gap, `.list-row`), the date never wraps: date (`headline` semibold) · "due <amount>" (still to pay; upcoming dates only) · "paid <amount>" (what was logged against that date). A passed date shows only paid. An upcoming date shows due, plus paid if any; once covered it shows paid alone, or "due 0" with nothing logged. Each cell carries a `subheadline` `--text-2` word then the amount (`body`; the next date with something to pay is `headline` bold). `--accent` is the tap cue (the row opens a sheet, so no chevron, as the Plan row): the due amount, or paid where there is no due. A passed row fades its date to `--text-2`, never opacity. No status colours. Tapping a row opens one sheet (`PaidAmountSheet`): Cancel / date / Save header, then Share · Unpaid · Interest · Total Due rows (Unpaid, Interest and Paid ahead only when above zero; Total Due bold), then the Paid input.
- Total Tax: the header value is the year's total including interest. The body reads as one sum: Tax · Surcharge · Cess · Interest · **Total** · Dividend TDS · Advance tax paid · **Left to pay** (or Balance / Paid extra, matching Advance Tax). Deductions carry `−`. In the Breakdown a loss group reads Raw gain · Loss used · Taxable 0; Taxable is unsigned.

### HoldingRow (Portfolio: Stocks incl. USD holdings, MF, Gold — `components/HoldingRow.tsx`)
```
name (headline, semibold, max 2 lines)        value (headline, semibold)
1D  +18.3 K  +0.3%                            P&L   +23.41 L
                                              XIRR  +10.9%
Padding: px-4 + `.list-row-dense` (`globals.css`: 12px top/bottom, min height 64 — three-line content, so it runs tighter than `.list-row`). No divider, no card, no chevron — the whole row taps.
```
- Tags (`1D`, `P&L`, `XIRR`) are `subheadline` (12px) at `--text-2`; the figures beside them are `body` (13px), coloured by sign, and always carry +/− (`Num signed`).
- A direct USD holding (#131) adds one more line under the name: `native` — `$110.42 · 62 units` (`subheadline`, `--text-2`, tabnum); all other figures are INR via `Num`. Other rows leave it out.
- The 1D slot shows the holding's own date instead of "1D" when its price is older than the rest's (same tag style, no colour), or `meta` (Gold: grams · maturity) when the holding has no daily figure.
- The XIRR line reads **Return** when XIRR is unavailable, so the two never look alike.
- MF rows carry no class marker: the Equity/Debt pills filter on `assetClass`, and the donut (not the rows) carries `--c-equity` / `--c-debt`.
- PPF and EPF are transaction lists, not holdings; they do not use HoldingRow.

### HoldingsToolbar (`components/HoldingsToolbar.tsx`)
- Sits under a Portfolio section header (Stocks, MF): filter pills on the left, sort control on the right.
- Pills: 36px, full-round, label and share only (no colour dot), accent tint when active, `bg-tertiary` when not — the same chips as the Transactions filter. Shown only when the filter has something to filter (MF with both Equity and Debt).
- Sort: `body` accent text + direction arrow, 44px tap target, opens an anchored menu (Value · P&L · XIRR · 1D % · Name). Picking the selected option flips direction. State is per section and not persisted; rows with no value for the chosen key sink to the bottom.

### MixSheet (`components/MixSheet.tsx`)
- **Pie labels** (`lib/pie-label.ts`): a slice's whole-number % is drawn only where its whole text box lies inside its own wedge and the circle — tried at 9 down to 6 viewBox units and from the preferred radius outward, never spilling over a neighbour. A slice with no spot (a sliver) has no label.
- Opened by tapping the Portfolio allocation pie; titled "Portfolio Mix". Under the header sits a full-width two-way control, **Asset class | Region** (the Type / Market segmented control, `aria-pressed`), 20px above the lens; the sheet always opens on Asset class. The body scrolls inside the sheet. The pie, a 6px India / US mini bar under it (same width, region tokens) and one line "India 91%  US 9%" (subheadline, `--text-2`, normal weight, whole percents that add to 100 — US rounded, India the rest) are one 44px+ button; the bar + line are the tap affordance, with no separate hint text. A `BottomSheet` with `SheetHeader` (Done on the right).
- **Asset class lens** (`components/ClassLens.tsx`): a 12px stacked bar (`--c-equity` / `--c-debt` / `--c-gold`, 2px gap), then one group per class, 20px apart. Every row is one 3-column grid (`1fr 78px 44px`, 8px gap, min 44px) so figures line up: name · amount (`Num align`) · whole percent. A class header is dot + name (`headline` bold), amount (`headline`, `--text-2`), % (`headline` bold) — the pie's own percent. Its rows sit 16px in: name (`headline`), amount (`body`, `--text-2`), % of the whole portfolio (`headline` semibold; `<1%` when it rounds to 0), so a class's rows add up to its header. Rows are kinds of holding (Equity: Stock/ETF, Mutual Fund. Debt: Liquid Fund, Arbitrage Fund, Other Debt, PPF, EPF. Gold: SGB, Stock/ETF, Physical) and tap — no caret — closing the sheet and opening the section that holds them; fund rows also set the MF pill. A class with one row has no sub-rows: its header is the tap target. Empty rows and classes are hidden. Math: `lib/class-breakdown.ts`.
- **Region lens** (`components/RegionLens.tsx`): the content below.
- Body: a 12px full-round stacked bar (India `--c-region-in`, US `--c-region-us`, 2px gap, `--bg-tertiary` track), then a two-item legend — dot, share (headline, semibold, tabnum) + label (body), amount (subheadline, `--text-2`) under it; India left, US right. Amounts via `Num`, no ₹.
- Below Equity by region, a "US funds & ETFs" section reuses the same row layout (name + "N% of portfolio" left, amount + XIRR right); each row is a `Link` (`href` from the data: MF page or US holding page), min 44px tall.
- Region colours are their own tokens because the pie already uses `--c-equity` / `--c-debt` / `--c-gold`. `--c-region-in` is the same blue as `--bar-fill`.

### Alert (`components/ErrorAlert.tsx`, `lib/error-alert.ts`)
How a failure is shown: never as inline red text. An iOS-style alert, mounted once in the root layout above every sheet; code calls `showAlert` (`alertWriteFailure` for a write). Applies to every screen; `lib/__tests__/no-inline-errors.test.ts` fails on inline error text.
- **Not alerts:** a search or lookup that runs while typing ("Search failed", the Yahoo symbol check) says so in place, in `--text-2`; a list that did not load shows "Could not load" with Retry; rejected CSV rows are data, listed with their reason.
- **Title** names what failed ("Couldn't Save", "Couldn't Regen Bands"), never "Error". No icon, no red.
- **Message** is the whole text, never cut off: what happened, why, and what is unchanged. A feed that cannot be reached is named with the cause (`lib/fetch-source.ts`).
- **Buttons** at the bottom: **Share** (left, regular) and **OK** (right, semibold). Share sends the message with the time, screen and symbol, and copies it where there is no share sheet. A refusal that only informs ("No Buy Levels", "Enter a budget.") has OK alone.
- Only OK (or Escape) closes it; the backdrop does not. One at a time: the latest replaces the one showing. The sheet under it stays open with what was typed.
- Success stays inline under its button ("Bands updated").

### MetricCard (a number with a label)
```
[display or title-1 number, tabnum]
[subheadline label, text-muted, mt-1]

Alignment: context-dependent (center in summary strips, left in detail groups)
```

MetricCard is a **layout pattern for a number + label pair** — not a visual container. It has no background, no border, no radius. The number and label sit directly on `--bg-primary`.

### SectionDivider
```
[.label-section text]
Padding: px-4 py-2
Background: none (sits on page bg)
```

### DetailRow (label left, value right — used in Stock Detail and similar drill-down screens)
```
[body label, text-2]          [headline value, text-primary, tabnum]
Height: min 44px (py-2.5)
Padding: px-4
Divider: none — rows are separated by spacing only
Group header: `.label-section`, px-4 (SectionDivider / `SectionLabel`)
Background: none (rows sit on page bg)
```

Rules for DetailRow:
- Label is always body (13px), colour text-2. Never bold.
- Value is always headline (15px), colour text-primary, tabnum. Semibold.
- Colour exceptions: positive values → text-positive, negative → text-negative,
  warning → text-warning. The label colour never changes.
- Stack variant (two values right-aligned): primary value headline, secondary value
  footnote text-muted below it.
- Groups are separated by the group header label and spacing — no sep lines, no background colour.
- Group header (SectionDivider) labels the group above its first row.

### SettingsMenu
```
[Section label]
[One or more menu items]

Menu item: min 44px height, rounded-xl if standalone
Grouped items: one group, no internal dividers (rows separated by spacing)
Section spacing: vertical gap only; no horizontal rule after every section
```

Rules for SettingsMenu:
- Global but non-primary actions may live here when they should not compete with a screen's main CTA row.
- **Screen-specific actions** may be included, but must be demoted under the settings icon — never promoted into the primary action row when space is tight.
- **Dividers**: none — not between items, not between sections.
### ValueLabel (inline pair — e.g. band range labels below the bar)
```
[subheadline value, colour-coded]
[footnote label, text-faint]
Alignment: context-dependent
```

### PlanFigures (row sheet / Add sheet)
- Rows of label (body, `--text-2`) + right-aligned `Num align` columns, 84px each: **Was** (`--text-muted`) and **Now** (`--text-primary`), with `.label-field` column heads. A value that cannot change in the sheet (Sold, Bought, the sleeve total) leaves Was empty. The sleeve total starts its own group after a small gap. Add has the Now column only, no heads.
- Left is `--c-positive` / `--c-negative` by sign, with a `−` when negative; no ₹ anywhere, no line under the hero %.

### SleeveSection (Plan: `app/plan/SleeveSection.tsx`, `PlanRow.tsx`)
```
Heads   :                          Share    Invested      Left          (label-field)
Header  : Name (title-1 bold)   N% (title-1 bold)   invested (headline, --text-2)   left (headline bold)  [caret]
Row     : Name (headline bold)  N% (headline semibold, accent)   invested (headline, --text-2)   left (headline)  [slot]
Remainder: Unassigned (body, --text-2)   N%      (empty)      amount     — or "Over" in --c-negative with signed values
```
- **One grid for every line:** `PLAN_COLS = 1.25fr 0.7fr 1fr 1fr` — name left, share centred, invested and left right-aligned. The figures line up from the heads down through every row. A share is always its share of its parent. A row's planned amount is not on the line (it is in the row sheet).
- **One line per row.** No company-name subtitle, no per-row carryover split; a row that needs a second line has too many facts. The blue share is what you set; Invested and Left are the result.
- **Left** is `--text-primary`, `--c-negative` with a `−` when negative. A row with nothing planned (its sleeve is at 0%) reads **No funds** in `--c-negative` instead of a figure, so a row with no money behind it never looks like a normal one. A sleeve header's Invested and Left are the sums over its rows.
- **Header = one button, min 44px:** the whole header (name, share, invested, left, caret) collapses and expands, as Allocation's section headers do (`aria-expanded`). The share is plain text, not accent: the split is set in the Plan sheet, and accent means tappable. A sleeve with no rows is not a button (nothing to open) and shows no caret. The caret sits in the 16px slot rows leave after Left, so header and row figures end on one line.
- **Free money is a line, not a badge** (a badge has no room next to a 19px name in a 130px column, and cannot show an amount): `Unassigned N%  amount` after a sleeve's rows (still shown when the sleeve is collapsed), `Over −N%  −amount` in red, and the same for the pool after the sleeves. Nothing only when the gap is under 1 rupee. A sleeve's line is one button (min 44px, `tap-row`) that opens the gap sheet: an **Unassigned** line's name and share are `--accent`, its amount stays muted; an **Over** line stays red. Plain text on the pool's line, and where no row can take the gap and nothing can be added.
- **Gap sheet** (`app/plan/GapSheet.tsx`, a `KeyboardSheet`): title `Unassigned N%` / `Over N%` with sleeve and amount under it; rows `1.3fr 1.5fr 0.7fr 20px`: name, share, Left (red when negative), as they are now; only the picked row reads `was% → new%` with its new Left, and has the accent check. Save is disabled until one is picked. Add to Plan sits below the rows for an Unassigned gap.
- The caret is `ChevronRightIcon`, `--text-muted`, rotating 90° when open (150ms, as Portfolio's section headers). It is the **only** caret on the screen, so a caret always means collapse.
- State is remembered per device in localStorage (`haku_plan_equity` / `_debt` / `_gold`).

### Add to Plan: fund picker (`app/plan/FundPicker.tsx`, `FundResult.tsx`)
- Under Debt, an **Instrument** PPF | Fund segmented control (same as Type / Market) sits under Type; it is absent once the PPF row exists. Fund shows the Add Transaction sheet's search field and result rows (semibold AMFI name, `schemeTypeLine` footnote). The field is `sticky` at the top of the sheet's scroll area; the results flow below it and scroll with the sheet body (no height of their own). A fund already in the plan is `--text-muted` with "In plan" on the right and is disabled. After a pick the picker becomes a Fund row with a Change link, then the shared % control and figures. A fund row's sheet title is its short name.
- Under Gold, the same Instrument control reads SGB | GOLDCASE and lists only the instruments not yet in the plan (absent when one is left). No search; the sheet goes straight to the shared % control and figures. A gold row's sheet title is SGB or GOLDCASE.

### Plan figure (Plan: top of the screen)
One line, full width (min 56px), a grid `auto 1fr auto auto`: "Plan" (title-1 bold), `base + carryover N` in body `--text-2` (blank with no carryover; truncates), the pool amount (title-1 bold, `--text-primary`), and **Edit** (headline, semibold, accent) at the trailing end. Edit is the tap cue; the whole line is the target — never a small button around the text — and it opens the Plan sheet. There is no chevron: it opens a sheet, and a chevron means pushing a screen. The page header is unchanged (title, FY picker, settings cog): Edit is on the Plan line, not in the header, because the header already carries two global controls and the cog keeps its place on every screen. The Plan sheet is `app/plan/PlanSheet.tsx`.

### Plan editing (#202)
- **Match Invested** (row sheet, under the slider): a centred tinted button (`rounded-xl`, 44px, accent on a 12% accent fill) reading `Match Invested` + the amount; `--bg-tertiary` fill with `--text-muted` and disabled once matched.
- **No modes.** The screen is always the same; nothing on it changes shape while editing, and the header keeps the FY picker and the cog. Every share is plain text; the accent on the screen is **Edit**, the row shares, **Add to Plan** and Export Plan.
- Two `KeyboardSheet`s do the editing, each with Cancel left and Save right: the **Plan sheet** (budget, carryover read-out, a `−` / `%` / `+` stepper per sleeve with its amount, Plan total, Delete Plan on a year without trades) and the **row sheet** (share stepper and slider, figures, Category, Rename Ticker, Remove from Plan). Remove lives only in the row sheet: there is no swipe-to-remove, since a custom swipe fights iOS's vertical scroll and edge-swipe-back in a PWA.
- A refused save keeps the sheet open and shows the reason in `--c-negative` under the figures.

### Gold inputs sheet (Stock Detail for GOLDCASE: `app/bands/[symbol]/GoldInputsSheet.tsx`)
- A `BottomSheet` opened from a **Gold inputs** row that takes the place of the stock-model rows on that screen (Risk Overlay, Snowball, Investability, Financials, Band Computation are absent for it). The row is body label `--text-2`, with the zone (Deep value / Buy / Mid / Trim zone) in `subheadline` `--text-faint` and a `›` before it opens.
- Header: `Close` (accent, headline) on the left, title centred, nothing on the right. Body: `DetailRow`s only, label and value, no section labels or helper text: GOLDBEES price, 200-week average, Distance from average, 52-week high, Below 52-week high (signed %, a `−` for a drop), Nifty 50, Gold per gram, Nifty / gold, Signal, Updated. Read-only.

### BottomSheet (`components/BottomSheet.tsx`)
Every sheet, with or without a text field.
```
Background: --bg-secondary
Radius: rounded-t-3xl
Padding bottom: safe-bottom + 16px (8px with the keyboard open)
Handle: 4×36px rounded-full --border, centered
```
- Exactly as tall as its content, capped at the area the user can see (`visualViewport.height` minus 24px, so it still reads as a sheet), pinned to the bottom of that area. With the keyboard up it sits right above it; iOS panning the page (`offsetTop`) is accounted for (`lib/useVisibleViewport.ts`). Before the viewport is measured the cap is `100dvh − 24px`.
- The header stays put (`SheetHeader` is sticky); the body is the only scroll area (`overscroll-contain`). Nothing inside sets its own min or max height, and nothing nests a second scroller. Fields that must stay in view while typing (the fund search) are `sticky top-0` in the body.
- **The focused field is always visible.** The sheet scrolls to it on focus and again when the visible area changes (`lib/reveal-field.ts`). A field never calls `scrollIntoView` itself.
- **A control that removes the field being typed in calls `dropKeyboard()` first** (`lib/drop-keyboard.ts`): switching type or market, picking a search result.
- No bottom transition: the position follows the viewport every frame.
- A change to sheet or keyboard behaviour is checked on an iPhone: tests have no keyboard.

### KeyboardSheet (`components/KeyboardSheet.tsx`)
- A `BottomSheet` with a Cancel / title / action header, for forms. An optional `pinned` block stays fixed under the header; `pinnedWhileTyping` replaces it while the keyboard is open (Add transaction: Buy/Sell toggle and amount become the amount on one line).

---

## 7. Motion

- Sheet slide-up: 320ms, `cubic-bezier(0.32, 0.72, 0, 1)` — already in globals.css
- Tap feedback: `--tap-active` background on active — already in globals.css
- No other animations. Financial data does not benefit from decorative motion. The one exception is the section caret (Portfolio, Plan and Allocation headers, and Allocation's Completed line), which rotates 90° over 150ms — the caret only, never the content's height.

---

## 8. What This Guide Does Not Cover

- **Icons**: Use SF Symbols naming conventions mentally; implement with SVG or lucide-react.
  Size: 20px in list rows, 24px in navigation, 28px in empty states.
- **Charts/visualisations**: BandBar, allocation bars — follow colour tokens but sizing is
  contextual.
- **Loading states**: a screen being read shows its real title and Back with one spinner (`components/ScreenLoading.tsx`, used by every `loading.tsx`). No skeletons of the content: they fall out of step with the screen.

---

## 9. IA → Visual Mapping

This section connects `app-spec.md` to the style decisions above.
The IA defines *what* appears and in *what priority*. This section defines *how*
that priority is expressed visually.

### The core rule
**Priority in IA maps directly to size and colour in the style guide.**
If the IA says something is primary, it gets headline or larger + text-primary.
If it's secondary, it gets body + text-2. If it's metadata, it gets footnote + text-faint.
Never let visual weight conflict with IA priority — a footnote-sized element
should never be more important than a headline-sized one on the same screen.

### Screen-type → component mapping

| Screen type | Primary info pattern | Secondary info pattern | Layout component |
|-------------|---------------------|----------------------|-----------------|
| Overview list (Buy Bands) | headline symbol + CMP | mini band bar | ListRow |
| Overview list (Allocation) | Section header (title-1 bold: name, Left, Invested) over rows: headline semibold name; Left + Invested at headline (15px, one step below the header's), weight/colour tell them apart; pct inline after the amount (footnote); thin 6px bar | label-field column heads | ListRow under a pinned section header |
| Detail drill-down (Stock Detail) | Band bar + current price | Label:value groups | DetailRow |
| Summary strip (FY totals) | display/title-1 number | subheadline label below | MetricCard |
| Edit/input (Financials sheet) | body labels + headline inputs | — | KeyboardSheet |
| Planning (Plan screen) | headline allocation % | subheadline absolute amount | ListRow |

### How IA priority maps to type roles

| IA priority | Type role | Colour |
|-------------|-----------|--------|
| Hero / most important number | `display` or `title-1` | text-primary or semantic |
| Primary field in a detail group | `headline` | text-primary (or positive/negative) |
| Label for a primary field | `body` | text-2 |
| Supporting context | `subheadline` | text-2 or text-muted |
| Metadata (category, date, anchor) | `footnote` | text-faint |
| Group header | `.label-section` (12px uppercase) | text-2 |
| Field / column label | `.label-field` (12px, sentence case) | text-2 |

### The two layout patterns and when to use them

**MetricCard** — use when you have 1–3 numbers that need to be immediately
scannable at a glance. Examples: FY Remaining in a summary strip, total portfolio
value. Not for detail views with 6+ fields.

**DetailRow** — use for all detail screens with 4+ fields. Every field gets
the same visual weight; hierarchy comes only from grouping (section headers)
and colour (positive/negative values). This is the pattern for Stock Detail.

SpendStack uses DetailRow exclusively in its detail views and reserves MetricCard
for its dashboard summary only. This is why SpendStack feels clear and easy
to read despite showing a lot of information: there is no visual competition
between a big card and surrounding rows — everything is at the same structural
weight, and the eye scans top to bottom.

### Signal and colour as a second hierarchy axis

Beyond size, colour communicates priority in a second dimension:
- A `positive` coloured value in a DetailRow draws the eye even though it is
  the same size as other values. Use this intentionally — only for values the
  user needs to act on (FY Remaining, signal zone, P&L).
- `text-muted` or `text-faint` values recede. Use for reference numbers the
  user doesn't act on (Total Allocation ceiling, avg cost when not relevant).

### What SpendStack does that validates Option B (DetailRow)

SpendStack's detail screens (budget category drill-down) use:
- All-caps small section headers above groups of rows
- Label left (body weight, secondary colour) + value right (semibold, primary colour)
- Positive values in green, negative in red, reference values in muted
- No metric cards in detail views — cards only on the overview/dashboard

The result: a screen with 8–10 fields reads clearly because the structure is
uniform and hierarchy comes from grouping + colour, not from competing visual
sizes. This is exactly why Option B (DetailRow) was chosen for Stock Detail
over Option A (metric cards mixed with rows).

---

## 10. Token Reference

Raw values for all design tokens. Already defined in `app/globals.css` and `tailwind.config.ts` — this section is a quick lookup, not the source of truth.

### Font stack

```css
font-family: -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
```

System font — SF Pro on iOS/macOS, Segoe UI on Windows, Roboto on Android. No web font loaded.

### CSS variables

```css
:root {
  --bg-primary:   #F2F2F7;
  --bg-secondary: #FFFFFF;
  --bg-tertiary:  #E5E5EA;
  --bg-nav:       rgba(242,242,247,0.90);
  --text-primary: #000000;
  --text-2:       rgba(0,0,0,0.60);
  --text-muted:   rgba(0,0,0,0.40);
  --text-faint:   rgba(0,0,0,0.25);
  --border:       rgba(0,0,0,0.10);
  --border-faint: rgba(0,0,0,0.06);
  --tap-active:   rgba(0,0,0,0.04);
  --divider:      rgba(0,0,0,0.08);
  --nav-h:        64px;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg-primary:   #000000;
    --bg-secondary: #1C1C1E;
    --bg-tertiary:  #2C2C2E;
    --bg-nav:       rgba(0,0,0,0.90);
    --text-primary: #FFFFFF;
    --text-2:       rgba(255,255,255,0.60);
    --text-muted:   rgba(255,255,255,0.40);
    --text-faint:   rgba(255,255,255,0.25);
    --border:       rgba(255,255,255,0.10);
    --border-faint: rgba(255,255,255,0.05);
    --tap-active:   rgba(255,255,255,0.06);
    --divider:      rgba(255,255,255,0.08);
  }
}
```

### Accent fills (tinted backgrounds)

```css
rgba(10,  132, 255, 0.15)  /* accent / blue  */
rgba(52,  199,  89, 0.12)  /* positive / green */
rgba(255,  59,  48, 0.10)  /* negative / red  */
rgba(255, 149,   0, 0.15)  /* warning / amber */
```

---

## 11. Platform

### Viewport
Design for **iPhone 16/17 width (393pt)** as the default target. Every layout decision — wrapping, font size, tap targets — is evaluated at this width first.

### Action rows
**Primary action rows must not wrap.** If actions do not fit on one row at iPhone 16/17 width, reduce, regroup, or demote actions — never allow a second line.

### iOS fixed nav
`body { min-height: calc(100dvh + 1px) }` in `app/globals.css` is required. It forces the WebKit scrollable-document compositing path so `position: fixed` nav renders correctly on iOS. **Never remove this line.**

### PWA status bar
Keep `statusBarStyle: 'default'` in `app/layout.tsx`. Never use `black-translucent` + `viewportFit: 'cover'`: on iOS 26+/27 that puts the page under the status bar and iOS draws a system Liquid Glass blur over the top ~40pt (it blurred every heading on iOS 27.0.1). The system draws the blur, so no CSS fixes it; a fixed solid strip and opaque headers were tried and did not help. `themeColor` must match `--bg-primary` (`#FFFFFF` light, `#000000` dark) because the status bar shows it. The status bar style is read at install time, so a change needs the Home Screen app deleted and re-added.

### New design tokens
To add a token: define the CSS variable in `app/globals.css` (light + dark), then reference it in `tailwind.config.ts`.

---

## 12. Design Principles

Pithy rules derived from building this app. When in doubt, re-read these.

- **+/− over color for direction.** Gains and losses are conveyed by `+` and `−` prefix symbols, not green and red. Color conveys category (LTCG vs STCG badge); symbols convey direction. This works in monochrome, print, and for colorblind users.
- **Color is categorical, not directional.** Use `color.positive`/`color.negative` only for semantic categories (signal zones, badge labels) — never to express "good" vs "bad" on a value that is simply a fact.
- **Single scroll over tabs.** For multi-section detail screens, collapsible headers on one scroll beats tabbed navigation. Tabs add a navigation mode switch; collapsibles just reveal content. On a 393pt screen, mode switches have high cost.
- **Collapsible sections, flat content within.** The section header collapses/expands; rows inside are a flat list. Two-level collapse (section → subsection → rows) is one level too many — it fragments content without proportional navigational benefit.
- **Read code, not context, for spacing.** Before choosing any spacing value, read the nearest existing component. `DetailRow`: `px-4 minHeight:44`. `SectionLabel`: `paddingTop:16 paddingBottom:2`. Between groups: `marginTop:10`. Do not invent values or use "generous spacing" as a substitute.
- **Description precedes action.** Explanatory text always sits above the button it relates to. Reading then acting is the natural order; reversing it makes the button feel abrupt.
- **Bars and fills use `--c-positive`.** Progress/utilisation bars use the same green fill as the allocation screen. Neutral fills (`--bg-tertiary`, `--text-2`) are for inactive tracks, not active fills.
- **Check the codebase before asking.** FYPicker pattern, spacing values, component contracts — all are in the code. Read before asking the user. Asking a question that a file read would answer is wasted turn.
- **Status lives on the control, not in a caption.** Saved-price freshness on Portfolio is an amber dot on the Prices button — silent when fresh, `Updating…` / `Updated` / `Retry` as the tap plays out. A holding whose own price is older than the rest's shows its date in the row's 1D slot (same tag style, no colour). A raw timestamp would mislead — yesterday's close is perfectly fresh at 9 am — so the rule ("fetched before the last market close") is encoded in the dot, not printed.
