// Region of a mutual fund: US when its scheme name says so (same keyword-on-name approach as `mfAssetClass`).
// Pure. Region only varies inside Equity (lib/portfolio-scope.ts): stocks carry the region of their `stocks`
// master row instead, never inferred from a name; gold, PPF, EPF and debt funds have none.
import type { MFund } from './portfolio-types'
import type { Region } from './portfolio-scope'

// Whole-word "US" / "U.S." (so Focus, Plus, Bonus never match), "S&P" with its spellings
// (S&P, S & P, S&amp;P, S and P, SnP; the 500 may follow with no space), and "Nasdaq".
const US_NAME = /(?<![a-z0-9])u\.?s\.?(?![a-z0-9])|(?<![a-z])s\s*(?:&amp;|&|and|n)\s*p(?![a-z])|nasdaq/

export function mfRegion(fund: Pick<MFund, 'scheme_name'>): Region {
  return US_NAME.test(fund.scheme_name.toLowerCase()) ? 'us' : 'india'
}
