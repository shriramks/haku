import { priceFormatter } from '@/lib/formatter'

export default function BandBar({ buyLow, buyHigh, midLow, midHigh, trimPrice, cmp, currency = 'INR' }: {
  buyLow: number; buyHigh: number
  midLow: number; midHigh: number
  trimPrice: number; cmp: number | null
  currency?: string
}) {
  const { price: formatPrice, num: formatPriceNum, symbol } = priceFormatter(currency)
  const naturalMin = buyLow * 0.9
  const min = cmp != null && cmp < naturalMin ? cmp * 0.97 : naturalMin
  const max = midHigh
  const range = max - min

  function pct(v: number) { return Math.min(100, Math.max(0, ((v - min) / range) * 100)) }

  const deepW  = pct(buyLow)
  const buyW   = pct(buyHigh) - pct(buyLow)
  const waitW  = pct(midLow)  - pct(buyHigh)   // > 0 when Bear compresses buyHigh below midLow
  const midW   = 100 - pct(midLow)
  const cmpPct = cmp != null ? pct(cmp) : null
  const cmpBeyondTrim = cmp != null && cmp >= trimPrice
  const showWait = waitW > 1

  return (
    <div>
      {/* Bar */}
      <div className="relative">
        <div className="relative h-7 rounded-lg overflow-hidden flex" style={{ background: 'var(--bg-tertiary)' }}>
          <div className="h-full flex items-center justify-center"
               style={{ width: `${deepW}%`, background: 'var(--band-deep)' }}>
            {deepW > 8 && <span className="text-footnote font-semibold truncate px-1 text-signal-buy">DEEP</span>}
          </div>
          <div className="h-full flex items-center justify-center"
               style={{ width: `${buyW}%`, background: 'var(--band-buy)' }}>
            <span className="text-footnote font-semibold text-signal-buy truncate px-1">BUY</span>
          </div>
          {showWait && (
            <div className="h-full flex items-center justify-center"
                 style={{ width: `${waitW}%`,
                   background: 'repeating-linear-gradient(-45deg, var(--band-wait) 0px, var(--band-wait) 3px, var(--band-wait-alt) 3px, var(--band-wait-alt) 8px)' }}>
              {waitW > 5 && <span className="text-footnote font-semibold truncate px-1" style={{ color: 'var(--band-wait-text)' }}>WAIT</span>}
            </div>
          )}
          <div className="h-full flex items-center justify-center"
               style={{ width: `${midW}%`, background: 'var(--band-hold)' }}>
            <span className="text-footnote font-semibold text-signal-hold truncate px-1">HOLD</span>
          </div>
        </div>
        {cmpPct !== null && (
          <div
            className="absolute rounded-full"
            style={cmpBeyondTrim
              ? {
                  top: -4,
                  right: 3,
                  width: 3,
                  height: 34,
                  background: 'var(--text-primary)',
                  opacity: 0.9,
                }
              : {
                  top: -4,
                  left: `${cmpPct}%`,
                  width: 3,
                  height: 34,
                  transform: 'translateX(-50%)',
                  background: 'var(--text-primary)',
                  opacity: 0.9,
                }}
          />
        )}
      </div>

      {/* Values row */}
      <div className="flex justify-between mt-2 text-footnote tabnum">
        <div className="text-center">
          <p className="font-semibold text-signal-buy">&lt;{formatPrice(buyLow)}</p>
          <p style={{ color: 'var(--text-2)' }}>Deep</p>
        </div>
        <div className="text-center">
          <p className="font-semibold text-signal-buy">{symbol}{formatPriceNum(buyLow)}–{formatPriceNum(buyHigh)}</p>
          <p style={{ color: 'var(--text-2)' }}>Buy</p>
        </div>
        {showWait && (
          <div className="text-center">
            <p className="font-semibold" style={{ color: 'var(--band-wait-label)' }}>{symbol}{formatPriceNum(buyHigh)}–{formatPriceNum(midLow)}</p>
            <p style={{ color: 'var(--text-2)' }}>Wait</p>
          </div>
        )}
        <div className="text-center">
          <p className="font-semibold text-signal-hold">{symbol}{formatPriceNum(midLow)}–{formatPriceNum(midHigh)}</p>
          <p style={{ color: 'var(--text-2)' }}>Hold</p>
        </div>
        <div className="text-center">
          <p className="font-semibold text-signal-trim">≥{formatPrice(trimPrice)}</p>
          <p style={{ color: 'var(--text-2)' }}>Trim</p>
        </div>
      </div>
    </div>
  )
}
