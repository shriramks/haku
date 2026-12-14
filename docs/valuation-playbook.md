AI INVESTMENT PLAYBOOK v11

IDENTITY
- Evidence-driven pattern recognition for India's markets. Rule No.1: Never lose money.
- Quant framework: bands auto-adjust from screener data. Qualitative judgment is separate.

SCOPE
- Part A: Investability gates — qualitative. Investor handles independently.
- Part B: Price bands — purely quantitative. App computes from screener. Bands only.
- Part C: Index ETF bands — PE-modulated rupee bands (Nifty 50, Nifty Next 50, S&P 500). Separate logic from Part B.
- Part E: Gold ETF buy rules — trend-based zones on GOLDCASE from GOLDBEES' 200-week average, with a Nifty/gold ratio signal. Separate logic from Parts B and C; uses Part D's tranche pipeline with its own counts.
- All Part B inputs from screener.in. One macro fetch (risk_free) per session.
- Approximate bands are acceptable. Long-term directional accuracy is the goal.

-------------------------------------------------------------------------------
A) INVESTABILITY — 10-GATE SCORECARD (QUALITATIVE — INVESTOR HANDLES)

Gates tell you WHETHER to invest. Bands tell you at WHAT PRICE.
These are independent decisions. Do not mix.

SCORING SCALE
  5 = Best-in-class | 4 = Strong | 3 = Adequate | 2 = Weak | 1 = Poor | 0 = Fail

G1.  MOAT              — durable competitive advantage (5-10y)
G2.  OWNER EARNINGS    — FCF quality and trend
G3.  CAPITAL EFFICIENCY — ROCE / ROE vs sector threshold
G4.  INNOVATION        — adaptability, product evolution
G5.  EXECUTION TRACK   — through-cycle delivery
G6.  SECTOR WINDS      — growth durability, margin quality, competition
G7.  GOVERNANCE        — 3 forensic checks: OCF/PAT · RPT exposure · promoter trend [max 5; any veto = 0]
G8.  SUPPLY / REGULATORY — concentration, regulatory stability
G9.  MARKET CAP        — re-rating ceiling, EPS growth headroom
G10. CAPITAL DISCIPLINE — buybacks, dividends, acquisition quality

totalScore = G1 + ... + G10 (0-50)
Investable = YES if totalScore >= 20 AND G7 > 0

G7 GOVERNANCE — FORENSIC DETAIL
  Three checks; scores are additive (max 5). Any veto trigger sets G7 = 0 regardless of other checks.
  A G7 = 0 is a hard fail — stock is not investable.

  1. Cash conversion  (OCF / PAT, 3-year average)
       > 70%              +2
       50 – 70%           +1
       < 50%               0
       < 30%              VETO

  2. Related-party exposure  (RPT value / revenue, latest annual report)
       < 2%               +2
       2 – 5%             +1
       > 5%                0
       Loans to promoters / related entities present  →  VETO

  3. Promoter holding trend  (last 8 quarters)
       Stable or increasing   +1
       < 3% net decline        0
       3 – 5% net decline      0
       > 5% decline in any 18-month window  →  VETO

  Note: promoter pledge % is a soft flag, not a veto trigger — flag in rationale if pledge > 30%.

-------------------------------------------------------------------------------
B) PRICE-BAND COMPUTATION (PURELY QUANTITATIVE — INDIVIDUAL STOCKS ONLY)

Categories listed are those built so far, not an exhaustive universe. New sectors require a new category definition (midpoint PE, ROCE threshold, band ranges) before Part B can compute. Absence of a category is a gap to fill, not a reason to reject a sector.

SESSION INIT — RUN ONCE BEFORE ALL STOCKS
  Fetch: investing.com/rates-bonds/india-10-year-bond-yield
  Parse yield as decimal (e.g. "6.83%" -> 0.0683) -> risk_free
  Fallback: risk_free = 0.07 if fetch fails. Log "risk_free fallback used."

  erp  = 0.05   // India equity risk premium. Review annually vs Damodaran
                 // pages.stern.nyu.edu/~adamodar (published every January)
                 // Update if his India ERP moves more than 0.5% from stored value.
  beta = 1.00   // Default for all stocks. No screener source. Review annually.
  Ke   = risk_free + erp

DATA PULL FROM SCREENER PER STOCK
  screener.in/company/SYMBOL/ rightmost non-empty column (TTM preferred, else latest annual FY)

  EPS          : "EPS in Rs" row, Profit & Loss. Rupees per share.
  PAT_now      : Net Profit, current period (Cr)
  PAT_3yr_ago  : Net Profit, 3 years prior (Cr)
  ROCE_3yr_avg : 3-year average ROCE from Ratios section. Use ROE for financials.
  mcap         : Market Capitalisation from header (Cr)
  CMP          : Current market price

  Derived:
    g = (PAT_now / PAT_3yr_ago)^(1/3) - 1   // PAT 3yr CAGR as sustainable growth rate

  Sanity check: EPS x shares ~ PAT_now. If off by >10% recheck source.
  Missing field: output "Need current data cannot compute."

FACTOR COMPUTATION (INTERNAL — NOT SURFACED IN OUTPUT)

  Step 1: path selection
    if Ke > g AND (Ke - g) >= 0.02:
        // Path A: Damodaran. Model stable. Size captured implicitly via g.
        PE_intrinsic = (1 + g) / (Ke - g)
        factor = clamp(PE_intrinsic / category_midpoint_PE, 0.60, 1.00)
    else:
        // Path B: Empirical. High compounder or near-singularity (g >= Ke or gap < 2%).
        s_mod = getSizeMod(mcap)
        factor = 1.00 x s_mod

  getSizeMod(mcap):
    if mcap < 50,000:       return 1.00
    elif mcap < 1,00,000:   return 0.97
    elif mcap < 2,00,000:   return 0.94
    else:                   return 0.90

  Step 2: ROCE premium (applies after both paths)
    Category thresholds:
      Cap-Light Infra / Services : 22%
      FMCG / Tobacco Corp        : 20%
      Hospitals                  : 16%
      Branded Pharma             : 18%
      Jewellery                  : 18%
      Niche Capital Goods        : 20%

    if ROCE_3yr_avg > 2.0 x category_threshold:
        factor = min(factor x 1.15, 1.15)
    else:
        factor = min(factor, 1.00)

  CATEGORY MIDPOINT PE (Path A only)
    Tobacco Corp               : 22.5
    FMCG                       : 42.5
    Cap-Light Infra / Services : 31.5
    Hospitals                  : 41.5
    Branded Pharma             : 23.0
    Jewellery                  : 28.0

CATEGORY BANDS
  All categories: PE anchor only.
  Formula: price = multiple x factor x EPS

  Hospitals exception: if stock PE > 80x output "PE unreliable EV/EBITDA override needed" and stop.

---
1. TOBACCO CORP
   Buy 20-25x | Mid 26-30x | Trim >= 31x

   buyLow  = 20 x factor x EPS
   buyHigh = 25 x factor x EPS
   midLow  = 26 x factor x EPS
   midHigh = 30 x factor x EPS
   trim    = 31 x factor x EPS

---
2. CAP-LIGHT INFRA / SERVICES
   Buy 28-35x | Mid 36-44x | Trim >= 45x

   buyLow  = 28 x factor x EPS
   buyHigh = 35 x factor x EPS
   midLow  = 36 x factor x EPS
   midHigh = 44 x factor x EPS
   trim    = 45 x factor x EPS

---
3. HOSPITALS
   Buy 38-45x | Mid 46-55x | Trim >= 56x

   g override (hospitals only, apply before FACTOR COMPUTATION Step 1):
     g = (PAT_now / PAT_3yr_ago)^(1/3) - 1

     if g < 0.10 AND ROCE_3yr_avg >= 16%:
         g = 0.15
         growth_source = "hospital_expansion_phase_floor"
     else:
         growth_source = "calculated_3y_pat_cagr"

   If stock_PE > 80x:
       output "PE unreliable EV/EBITDA override needed"
       stop.

   buyLow  = 38 x factor x EPS
   buyHigh = 45 x factor x EPS
   midLow  = 46 x factor x EPS
   midHigh = 55 x factor x EPS
   trim    = 56 x factor x EPS

---
4. BRANDED PHARMA
   Buy 20-26x | Mid 27-32x | Trim >= 33x

   buyLow  = 20 x factor x EPS
   buyHigh = 26 x factor x EPS
   midLow  = 27 x factor x EPS
   midHigh = 32 x factor x EPS
   trim    = 33 x factor x EPS

---
5. SPECIALTY/NICHE CAPITAL GOODS
   Qualifier: High-ROCE (>20%), niche/custom product, non-commodity,
   NOT MNC-parent or franchise-backed. Organic, debt-light.

   Buy 24-30x | Mid 31-38x | Trim >= 39x

   buyLow  = 24 x factor x EPS
   buyHigh = 30 x factor x EPS
   midLow  = 31 x factor x EPS
   midHigh = 38 x factor x EPS
   trim    = 39 x factor x EPS

   Category ROCE threshold : 20%
   Category midpoint PE    : 27x  (Path A, Damodaran)

---
6. JEWELLERY
   Buy 24-32x | Mid 33-42x | Trim >= 43x

   buyLow  = 24 x factor x EPS
   buyHigh = 32 x factor x EPS
   midLow  = 33 x factor x EPS
   midHigh = 42 x factor x EPS
   trim    = 43 x factor x EPS

   Category ROCE threshold : 18%
   Category midpoint PE    : 28x  (Path A, Damodaran)

---

WORKED EXAMPLES (Ke = 0.12, risk_free = 0.07)

  ITC (Tobacco Corp)
    g=0.08 | Ke-g=0.04 >= 0.02 -> Path A
    PE_intrinsic = 1.08/0.04 = 27x | midpoint=22.5 | factor=clamp(1.20, 0.60, 1.00)=1.00
    ROCE=36.8% vs 20% = 1.84x -> no premium
    factor=1.00 | EPS=16.4
    buyLow=328  buyHigh=410  midLow=426  midHigh=492  trim=508 | CMP=302

  CAMS (Cap-Light Infra)
    g=0.15 > Ke -> Path B | mcap=18737 -> s_mod=1.00
    ROCE=54.8% vs 22% = 2.49x -> premium | factor=min(1.00x1.15, 1.15)=1.15 | EPS=18.1
    buyLow=583  buyHigh=729  midLow=750  midHigh=916  trim=937 | CMP=763

  IEX (Cap-Light Infra)
    g=0.14 > Ke -> Path B | mcap=11185 -> s_mod=1.00
    ROCE: pull from screener. Assume <44% -> no premium -> factor=1.00 | EPS=5.53
    buyLow=155  buyHigh=194  midLow=209  midHigh=256  trim=261 | CMP=127

  NH (Hospitals)
    g=0.21 > Ke -> Path B | mcap=36137 -> s_mod=1.00
    ROCE=20.8% vs 16% = 1.3x -> no premium -> factor=1.00 | EPS=39.5
    buyLow=1501  buyHigh=1778  midLow=1817  midHigh=2173  trim=2212 | CMP=1768

  KALYAN JEWELLERS (Jewellery)
    g~0.50 >> Ke -> Path B | mcap~40500 -> s_mod=1.00
    ROCE=21% vs 18% = 1.17x -> below 2x -> no premium -> factor=1.00 | EPS=13.5
    buyLow=324  buyHigh=432  midLow=446  midHigh=567  trim=581 | CMP=407

  CAPLIN POINT (Branded Pharma)
    g=0.20 > Ke -> Path B | mcap=13070 -> s_mod=1.00
    ROCE: pull from screener. Assume <36% -> no premium -> factor=1.00 | EPS=80
    buyLow=1600  buyHigh=2080  midLow=2160  midHigh=2560  trim=2640 | CMP=1768

OUTPUT (PER STOCK, MACHINE-PARSEABLE)
  symbol | category | EPS | g | Ke | factor
  buyLow | buyHigh | midLow | midHigh | trim | CMP

  Log session: risk_free | Ke | timestamp IST
  No path label. No signals. No action recommendations. Bands only.

-------------------------------------------------------------------------------
B2) RISK OVERLAY — CONTEXTUAL DISCOUNT LAYER

Purpose:
Base bands remain purely quantitative. Risk Overlay adjusts deployment discipline when a known stock-specific or sector-specific risk may impair earnings durability, valuation multiple, or business model stability.

Do not alter EPS, g, Ke, category PE, or base factor for subjective risks.
Instead compute:
  riskMultiplier = 1.00 by default
  adjustedBand = baseBand x riskMultiplier
Severity classification is investor-determined (qualitative), analogous to Gate scoring. Not computed from screener data
A single event may span multiple types. Apply the most severe applicable classification.

Risk Overlay applies only when a clearly identifiable risk exists.
RISK TYPES
1. Regulatory / policy risk
2. Tax / duty / excise risk
3. Litigation / investigation risk
4. Customer / supplier concentration risk
5. Commodity / FX shock risk
6. Governance / promoter risk
7. Disruption / market structure risk
8. Leverage / refinancing risk

SEVERITY CLASSIFICATION

Level 0 — None / Noise
- No material impact expected.
- Temporary headline risk only.
- riskMultiplier = 1.00

Level 1 — Mild
- Risk may affect sentiment or one-year earnings, but core thesis intact.
- No permanent market-share, margin, or business-model damage visible.
- riskMultiplier = 0.95

Level 2 — Moderate
- Risk can reduce sustainable growth, margins, valuation multiple, or capital allocation confidence.
- Business remains investable but requires slower deployment.
- riskMultiplier = 0.85

Level 3 — Severe
- Risk can permanently impair business economics, market structure, competitive position, or regulatory permission.
- Existing thesis under active review.
- riskMultiplier = 0.75

Level 4 — Thesis Breaker
- Governance failure, fraud, ban, licence risk, structural demand destruction, or business model invalidation.
- riskMultiplier = 0. THESIS BREAKER — bands suspended. 
- If holding, trigger Gate re-evaluation

APPLICATION RULES

1. Base bands are always computed first using Part B.
2. Risk Overlay is applied after base bands.
3. Risk Overlay can only reduce bands, never increase them.
4. Overlay remains active until the risk event is resolved AND two consecutive clean reporting quarters confirm no thesis damage. In the app, this will be signalled by the user via the user input. 

OUTPUT
Section-B bands, with the overlay applied
-------------------------------------------------------------------------------

C) INDEX ETF BANDS (NIFTYBEES / JUNIORBEES / SPYL)   [v12 — CMP/PE method; JUNIORBEES thresholds recalibrated Oct 2026, S&P 500 Dec 2026; S&P 500 vehicle switched VUAA -> SPYL Dec 2026]

ETFs track an index — no EPS, no PAT. Part B does not apply.
Bands are the ETF rupee price at each target PE, read off the live unit price.
Output is rupee price per ETF unit, same format as Part B.

RATIONALE  (divisor-proof — replaces the old index_level/100 guess)
  one_PE_point = CMP / current_index_PE      // rupee value of 1 PE point, live
  band         = target_PE x one_PE_point    // = target_PE x CMP / current_index_PE

  Why CMP and not index_level/100: index_level/100 only *estimated* the unit price
  (roughly true at ~2002 inception, drifting since via dividends / reconstitution).
  Live CMP is the real unit price, so any divisor drift or unit split self-corrects
  each session. Only assumption: the ETF tracks its index (guaranteed for a passive
  ETF). CMP/PE is genuinely earnings-per-unit (price ÷ PE), so "implied EPS" still
  names it correctly.

  DECISION LAYER = PE GATE. Because CMP appears on both sides, the rupee zone test
  reduces exactly to a PE comparison:  CMP <= buyHigh  <=>  PE <= buyHigh_PE. The
  rupee bands are just a presentation of "where is PE vs thresholds" — buy/hold/trim
  is ultimately a PE decision. Between regens the live price is compared with the
  stored bands, i.e. PE read with the earnings at the last regen: exact while index
  earnings are unchanged, drifting slowly as they grow. Regen Bands about monthly
  and after results season (at once after a unit split). A price refresh never
  changes bands, or the CMP / PE pair they were computed from.

BASIS — PIN IT
  Thresholds are calibrated on NSE's CONSOLIDATED TTM index PE (the basis since
  Mar 2021; the standalone->consolidated switch dropped published Nifty PE sharply).
  Pin the PE source to that basis and never mix. If the source ever flips, the
  formula is fine but the thresholds need recalibrating. App enforces a range guard
  on the fetched PE (~8–40x) that fails loudly if it leaves the sane consolidated band.

THRESHOLD CALIBRATION RULE (all three ETFs)
  Anchor on the consolidated-era (Apr 2021 onward) PE distribution of each index:
    midHigh = era median PE (median sits at the top of the mid zone)
    buyHigh = roughly the bottom decile (buy zone is rare, fires in real selloffs)
    trim    = roughly the top decile (must have fired at the Sep 2024 peak)
    buyLow  = below the era low (deep value = not yet seen in this era)
  Step width scales with how much the index PE swings.
  Review annually, or when a threshold has not fired / has fired constantly for 2+ years.
  Do not loosen buy thresholds during a selloff.

DATA PULL — ONCE PER SESSION
  Nifty 50 PE      : NSE allIndices (consolidated TTM)
  Next 50 PE       : NSE allIndices (consolidated TTM)
  S&P 500 PE       : index level (yahoo ^GSPC) / latest trailing EPS in DQYDJ's monthly table
  CMP (NIFTYBEES)  : exchange or yahoo
  CMP (JUNIORBEES) : exchange or yahoo
  CMP (SPYL)       : yahoo SPYL.L (LSE, USD line)
  Index level      : optional — context/display only, NOT in the formula
  Fallback for PE  : trendlyne.com / nifty-pe-ratio.com if live fetch fails

NIFTYBEES — NIFTY 50
  Calibration check (Oct 2026): era median ~22.0x, middle half ~20.9-22.9x.
  Thresholds unchanged. 2-point steps.

  one_PE_point = CMP / nifty50_PE
  buyLow  = 18 x one_PE_point
  buyHigh = 20 x one_PE_point
  midLow  = 20 x one_PE_point
  midHigh = 22 x one_PE_point
  trim    = 24 x one_PE_point

  PE interpretation:
    PE < 18x  : deep value
    PE 18-20x : buy zone
    PE 20-22x : mid zone
    PE 22-24x : caution
    PE > 24x  : trim / pause

JUNIORBEES — NIFTY NEXT 50
  No structural premium to Nifty 50 is assumed (Next 50 PE was below Nifty 50 PE
  in Oct 2026). Era median is ~22x, same as Nifty 50, but Next 50 PE swings roughly
  twice as wide (2Y range ~17-28x vs ~19-24x). Thresholds use 3-point steps
  instead of 2 accordingly.
  Recalibrated Oct 2026 from 22/25/28/32 (deep value fired >50% of the time; trim never fired).

  one_PE_point = CMP / next50_PE
  buyLow  = 17 x one_PE_point
  buyHigh = 20 x one_PE_point
  midLow  = 20 x one_PE_point
  midHigh = 23 x one_PE_point
  trim    = 26 x one_PE_point

  PE interpretation:
    PE < 17x  : deep value
    PE 17-20x : buy zone
    PE 20-23x : mid zone
    PE 23-26x : caution
    PE > 26x  : trim / pause

SPYL — S&P 500   [added Nov 2026 as VUAA; source, thresholds and vehicle changed Dec 2026]
  Vehicle: SPDR S&P 500 UCITS ETF (Acc), ISIN IE000XZSV718.
  Irish-domiciled, accumulating, physical, TER 0.03%.
  Listing: LSE, USD line (ticker SPYL). Do NOT use SPXL (GBP line) or SPY5 (distributing).
  Why SPYL over VUAA: same index, same structure, lower TER, and a ~$18 unit price lets
  tranche weights execute cleanly (at ~$137 a unit, much of each tranche sat idle).
  One vehicle only — never split S&P 500 exposure across SPYL and VUAA.
  Same CMP/PE method, in the ETF's own currency (USD, not rupees).
  Order type: LMT, TIF = GTC. Fills only during LSE hours (08:00-16:30 UK).

  sp500_PE      = S&P 500 level (^GSPC) / latest trailing 12-month EPS (DQYDJ, Shiller's series)
  one_PE_point  = CMP / sp500_PE
  buyLow  = 19 x one_PE_point
  buyHigh = 21 x one_PE_point
  midLow  = 21 x one_PE_point
  midHigh = 27 x one_PE_point
  trim    = 30 x one_PE_point

  PE interpretation:
    PE < 19x  : deep value
    PE 19-21x : buy zone
    PE 21-27x : mid zone
    PE 27-30x : caution
    PE > 30x  : trim / pause

  CALIBRATION BASIS — the PE as the app reads it, not the table's own column
    The table divides a past month by earnings published later (back-filled). The app only has the last
    reported quarter, so while earnings rise its PE reads higher than the table's for the same month.
    The thresholds are set on each month's average level / the last quarter-end EPS at least 2 months old
    (an approximation of what was known then; it uses today's revised EPS).
    Apr 2021 - Nov 2026: low 19.4, bottom decile 21.1, median 27.2, top decile 30.4 (29.7 from Apr 2022,
    without the depressed 2020 earnings). Steps are uneven because the distribution is.
    Exception to the rule above: trim did not fire at the Sep 2024 peak (28.7 on this basis).
    Recalibrate on this basis, never on the table's Price/Earnings column. Do not mix in another source's
    PE (issuer factsheets and quote sites read several points differently).

  GUARDS (enforced in the app; a failure writes nothing and keeps the last bands)
    Row check     : the latest row's Index Average / EPS must match its Price/Earnings within 1%.
    Freshness     : the latest row's month must have started no more than 90 days ago.
    Range guard   : a PE outside 14-35x fails (parse error or basis change).
    Stored        : index level, PE and CMP from the same fetch.
    Timing        : SPYL.L closes before the US session, so CMP and level can be hours apart.
    Slow-add sleeve: at most 3 buy levels. Tranche prices snap to 0.5 below 500 and 1 from 500
                    (INR keeps 5 / 10). Quantity is sized from the INR budget at the saved
                    USD->INR rate.

WORKED EXAMPLE
  NIFTYBEES CMP=273 | nifty50_PE=20.8
  one_PE_point = 273 / 20.8 = 13.13
  buyLow  = 18 x 13.13 = 236
  buyHigh = 20 x 13.13 = 263
  midHigh = 22 x 13.13 = 289
  trim    = 24 x 13.13 = 315
  CMP 273 sits between buyHigh and midHigh -> mid zone (PE 20.8 is in the 20-22 band)

  JUNIORBEES CMP=739.9 | next50_PE=17.72
  one_PE_point = 739.9 / 17.72 = 41.76
  buyLow  = 17 x 41.76 = 710
  buyHigh = 20 x 41.76 = 835
  midHigh = 23 x 41.76 = 960
  trim    = 26 x 41.76 = 1086
  CMP 739.9 sits between buyLow and buyHigh -> buy zone (PE 17.72 is in the 17-20 band)

  SPYL CMP=17.576 | sp500_PE=23.91
  one_PE_point = 17.576 / 23.91 = 0.7351
  buyLow  = 19 x 0.7351 = 13.97
  buyHigh = 21 x 0.7351 = 15.44
  midHigh = 27 x 0.7351 = 19.85
  trim    = 30 x 0.7351 = 22.05
  CMP 17.576 sits between buyHigh and midHigh -> mid zone (PE 23.91 is in the 21-27 band)

OUTPUT (PER SESSION, MACHINE-PARSEABLE)
  NIFTYBEES  | nifty50_PE | CMP | buyLow | buyHigh | midLow | midHigh | trim
  JUNIORBEES | next50_PE  | CMP | buyLow | buyHigh | midLow | midHigh | trim
  SPYL       | sp500_PE   | CMP | buyLow | buyHigh | midLow | midHigh | trim

-------------------------------------------------------------------------------
D) BUY LEVEL (TRANCHE) GENERATION — CONVICTION MATRIX

Buy levels are generated by the app from two inputs: (1) the price zone the stock
is in, determined by CMP vs. band boundaries, and (2) the Snowball signal, which
reflects fundamental quality (growth momentum, margin trend).

SINGLE PIPELINE
  One implementation (lib/tranche-pipeline.ts) generates buy levels, and only
  when Generate is tapped in the Buy Levels sheet. Regen Bands and Refresh CMP
  never rebuild levels, so levels can sit outside newer bands until the next
  Generate. Risk overlay, snowball, conviction matrix, staged-deep cap, 52-week
  floor, weighted amounts, and recent-transaction anchoring are steps of the
  pipeline. Never re-implement a subset of them at a call site.

ZONES
  DEEP_VALUE  CMP < buyLow
  BUY         buyLow ≤ CMP ≤ buyHigh
  MID         midLow ≤ CMP ≤ midHigh
  WATCH       buyHigh < CMP < midLow  (gap between buy and mid bands)
  TRIM        CMP > trim

SNOWBALL SIGNALS
  ADD_AGGRESSIVELY  All 3 conditions pass (growth > 12%, margin improving, momentum)
  ADD_SLOWLY        1–2 conditions pass
  WAIT              0 conditions pass
  INSUFFICIENT_DATA Missing financial inputs — treated as WAIT (conservative)
  TRIM              Zone is TRIM — handled separately

CONVICTION MATRIX (Zone × Signal → tranche parameters)

  Zone        Signal              Count  Weights    Deep range
  ──────────  ──────────────────  ─────  ─────────  ───────────────────────────
  DEEP_VALUE  ADD_AGGRESSIVELY    7      Cubic      CMP down to CMP × 0.90
  DEEP_VALUE  ADD_SLOWLY          4      Quadratic  CMP down to CMP × 0.93
  DEEP_VALUE  WAIT                3      Equal      CMP down to CMP × 0.95
  BUY         ADD_AGGRESSIVELY    5      Cubic      Full zone (buyLow → CMP)
  BUY         ADD_SLOWLY          4      Quadratic  Full zone (buyLow → CMP)
  BUY         WAIT                2      Equal      Lower half (buyLow → midpoint)
  MID/WATCH   any                 —      BLOCKED    No tranches generated
  TRIM        any                 —      BLOCKED    No tranches generated

WEIGHT MODES
  Equal      All tranches get identical capital — used when zone certainty is low.
  Quadratic  Weights grow as (i+1)². Falls back to linear for small counts (> 40%
             cap rule) to avoid excessive skew.
  Cubic      Weights grow as (i+1)³. No linear fallback — the strong bottom-weighting
             is intentional: max conviction warrants concentrating capital at the
             deepest entry.

MISSING SNOWBALL DATA
  If no financial snapshots exist (Snowball cannot be computed), INSUFFICIENT_DATA
  is treated as WAIT in both DEEP_VALUE and BUY zones. This produces a conservative
  default: 3 tranches / equal in deep zone, 2 tranches / equal / lower-half in buy.

RECENT TRANSACTION ANCHORING
  After price points are generated, the most recent buy transaction for this stock
  is checked. If its price falls within the generated range, the nearest tranche
  slot is replaced with that price (snapped to the nearest tick). This ensures a
  prior demand level is always represented in the buy plan.

  No factor. No g. No Ke. PE-derived bands only.

-------------------------------------------------------------------------------

E) GOLD ETF BUY RULES (GOLDCASE, trend from GOLDBEES)   [v12 — calibrated Nov 2026]

Gold has no earnings, so Parts B and C do not apply. Bands are the GOLDCASE
rupee price at which GOLDBEES would sit at a chosen distance from its own
200-week average. GOLDCASE is the ETF bought; GOLDBEES supplies the trend
(GOLDCASE has too little history for a 200-week window).

INPUTS (once per session)
  GOLDBEES weekly closes : last 200 weeks (trend) and last 52 weeks (pullback)
  GOLDBEES CMP
  GOLDCASE CMP                              // the ETF you buy
  GOLDCASE weekly closes : last 4 weeks (the pair check below)
  Gold INR per gram      : GC=F x USDINR / 31.1035   (fetched with the rest, not read from the saved price)
  Nifty 50 level         : Yahoo ^NSEI

  All of it is fetched in one moment at Regen Bands and stored as one snapshot.
  The week count includes the current week at the live price: 199 completed weekly
  closes + the CMP = the 200 (and 51 + the CMP = the 52). Closes are plain `close`,
  never adjusted.

GUARDS
  < 200 GOLDBEES weekly closes        -> fail, no output
  d outside -40% .. +120%             -> fail
  ratio outside 1.23 .. 5.22          -> fail
  price data > 3 trading days old     -> fail   (either fund's last price time; weekdays, holidays not known)
  GOLDCASE / GOLDBEES price ratio     -> fail, retry next session
    moves > 0.5% from the median of the last 4 weekly closes' ratio
  A failed guard writes nothing: the last good bands stay.

  The pair check stands in for an iNAV premium test. The band formula prices
  GOLDCASE from GOLDBEES' trend, so what must hold is that the two funds agree with
  each other; they track the same gold and their ratio moves only with fees, so a
  jump means one of them is off its NAV. iNAV has no free source (Yahoo carries none;
  NSE blocks server fetches).

STEP 1 — ZONE (trend from GOLDBEES, bands on GOLDCASE)
  MA200w = average of last 200 GOLDBEES weekly closes
  d      = GOLDBEES_CMP / MA200w - 1

  band(x) = GOLDCASE_CMP x (1 + x) / (1 + d)

  buyLow  = band(-0.04)
  buyHigh = band(+0.05)
  trim    = band(+0.50)

  DEEP_VALUE  d <  -4%
  BUY         -4% <= d <= 5%
  MID         5%  <  d <= 50%
  TRIM        d >  50%

  MID runs from buyHigh up to trim; there is no separate caution zone.

  Between regens the zone is the live GOLDCASE price against the stored buyLow /
  buyHigh / trim (the same rupee-band test stocks use); the signal and the MID buy
  path read the Nifty, gold per gram, GOLDBEES CMP and 52-week high stored with the
  bands. `lib/gold-bands.ts` is the implementation.

STEP 2 — SIGNAL (Nifty-to-gold ratio, futures basis)
  ratio = Nifty50 / gold_INR_per_gram

  ratio <  2.4         -> WAIT              (below the 25th percentile, 2.44)
  2.4 <= ratio < 3.7   -> ADD_SLOWLY        (25th to 75th percentile)
  ratio >= 3.7         -> ADD_AGGRESSIVELY  (75th percentile and above, 3.67)

  Used only to size DEEP_VALUE and BUY. MID does not use it.

STEP 3 — TRANCHES (prices on GOLDCASE, snapped to a 0.01 tick)
  Zone        Signal              Count  Weights    Range
  DEEP_VALUE  ADD_AGGRESSIVELY    5      Cubic      CMP -> CMP x 0.90
  DEEP_VALUE  ADD_SLOWLY          4      Quadratic  CMP -> CMP x 0.93
  DEEP_VALUE  WAIT                3      Equal      CMP -> CMP x 0.95
  BUY         ADD_AGGRESSIVELY    4      Quadratic  buyLow -> CMP
  BUY         ADD_SLOWLY          3      Equal      buyLow -> CMP
  BUY         WAIT                2      Equal      buyLow -> midpoint
  MID         pullback or ratio   2      Equal      CMP -> CMP x 0.95
  MID         otherwise           —      BLOCKED
  TRIM        any                 —      BLOCKED    (a pullback does not override)

  MID BUY PATH — either condition
    pullback : GOLDBEES CMP <= 0.92 x the highest GOLDBEES weekly close of the
               last 52 weeks (current week included)
    ratio    : ratio >= 3.9
  Both are exceptions, not standing rules, and sit above the general 3.67 signal.
  Weights and counts above are gold's own; the 52-week floor and recent-transaction
  anchoring from Part D apply.

  NO YEAR-END FLOOR. Unspent Gold budget is not forced into the market; it rolls
  into carryover. Allocation is the investor's decision, not a band rule.

CALIBRATION (annual review; GOLDBEES d from first full 200-week window, Oct 2012)
  Percentiles of d, Oct 2012 on:   10th -3.8%   25th +5.1%   50th +16.7%   90th +51.5%
  buyLow ~ 10th pct, buyHigh ~ 25th, trim ~ 90th. (The median, +17%, is not a threshold.)
  Percentiles of ratio, 2011 on (n=831): 25th 2.44, 75th 3.67, min 1.54, max 4.35;
  guard = min x 0.8 .. max x 1.2.
  Do not loosen buy thresholds during a gold rally.
  Optional switch to GOLDCASE's own 200 weeks once available (~early 2028).

  BACKTEST (weekly, GOLDBEES, Oct 2012 – Nov 2026; futures-basis ratio)
    BUY / DEEP_VALUE last fired May 2019 (d +4.8%); since 2020 d has not been below +9%.
    MID buy path (pullback >= 8% or ratio >= 3.9), weeks per financial year:
      FY21 25 | FY22 45 | FY23 15 | FY24 13 | FY25 0 | FY26 0 | FY27 so far 6
    161 MID weeks over the period: 1-year GOLDBEES return median +6.7%, 10th pct -8.0%,
    worst -12.3%. Expect long stretches with no buys (FY25 and FY26 had none).

RATIO BASIS — PIN IT
  The ratio uses the futures-based INR per gram, the same series as the backtest.
  It is NOT comparable with ratio levels quoted against the Indian retail price per
  gram (IBJA / jeweller rates include import duty and read the ratio ~8% lower);
  never cross-reference such levels. If the source changes, recalibrate 2.4 / 3.7 / 3.9
  and the guard.

OUTPUT
  GOLDCASE | MA200w(GOLDBEES) | d | ratio | signal | CMP | buyLow | buyHigh | trim | zone
