// Signal rules used by scripts/run-signals.js, kept here so they can be tested on their own
// (scripts/test-signal-rules.mjs, part of `npm test`).
//
// Hysteresis (2026-12-02): each run prices on the live price (hourly through the trading day when this
// was written, one evening run since 2026-12-30), so a price sitting right at a threshold used to flip in
// and out of a state and send the same alert again and again. A state is now entered at the threshold but
// only left once the price is clearly past it.

export const STRETCH_PCT = 10      // enter a dip (LOW) or stretched (HIGH) state at this % from the 200-day MA
export const STRETCH_EXIT_PCT = 8  // ...and leave it only once back inside this %
export const TREND_BAND_PCT = 0.25 // the 50-day must cross the 200-day by this % to flip the trend

export function sma(values, n, endIdx) {
  if (endIdx + 1 < n) return null
  let s = 0
  for (let i = endIdx - n + 1; i <= endIdx; i++) s += values[i]
  return s / n
}

// prevState is the stored "TREND|STRETCH" key (or null on the first run).
export function computeIndicators(series, prevState = null) {
  const closes = series.map(d => d.close)
  const last = closes.length - 1
  const price = closes[last]
  const ma50 = sma(closes, 50, last)
  const ma200 = sma(closes, 200, last)
  const pctVsMa200 = (price / ma200 - 1) * 100
  const [prevTrend, prevStretch] = prevState ? prevState.split('|') : [null, null]

  const gap = (ma50 / ma200 - 1) * 100
  let trend
  if (gap >= TREND_BAND_PCT) trend = 'GOLDEN'
  else if (gap <= -TREND_BAND_PCT) trend = 'DEATH'
  else trend = prevTrend === 'GOLDEN' || prevTrend === 'DEATH' ? prevTrend : (ma50 >= ma200 ? 'GOLDEN' : 'DEATH')

  let stretch
  if (pctVsMa200 <= -STRETCH_PCT) stretch = 'LOW'
  else if (pctVsMa200 >= STRETCH_PCT) stretch = 'HIGH'
  else if (prevStretch === 'LOW' && pctVsMa200 <= -STRETCH_EXIT_PCT) stretch = 'LOW'
  else if (prevStretch === 'HIGH' && pctVsMa200 >= STRETCH_EXIT_PCT) stretch = 'HIGH'
  else stretch = 'NONE'

  return { price, ma50, ma200, pctVsMa200, trend, stretch, priceDate: series[last].date }
}

// Market regime from the three gauges. A gauge whose feed failed is "unknown", not "calm": if any is
// unknown, the stored level is kept, so a temporary outage can't send a false "regime changed" email.
export function settleRegime(gauges, priorLevel) {
  const flags = gauges.filter(g => g.warn).length
  const measured = flags >= 2 ? 'CAUTION' : flags === 1 ? 'WATCH' : 'NORMAL'
  const unknown = gauges.some(g => g.value === 'unavailable')
  if (unknown && priorLevel) {
    // A flashing gauge can still raise the level; missing data never lowers it.
    const rank = { NORMAL: 0, WATCH: 1, CAUTION: 2 }
    const level = (rank[measured] ?? 0) > (rank[priorLevel] ?? 0) ? measured : priorLevel
    return { level, flags, partial: true }
  }
  return { level: measured, flags, partial: unknown }
}

// Last numeric value of a FRED CSV, or an error (FRED answers with an HTML page when it is down).
export function lastFredValue(csv, back = 0) {
  const rows = csv.trim().split('\n').slice(1).map(l => l.split(',')).filter(r => r[1] && r[1] !== '.')
  const row = rows[Math.max(0, rows.length - 1 - back)]
  const v = row ? parseFloat(row[1]) : NaN
  if (!Number.isFinite(v)) throw new Error('no usable number in the FRED answer')
  return v
}

// The last ~year of trading days for the chart: dates, closes and the 50/200-day averages (rolling sums).
export function chartPoints(series, days = 252) {
  const closes = series.map(d => d.close)
  const start = Math.max(0, closes.length - days)
  const out = { d: [], c: [], m50: [], m200: [] }
  let s50 = 0, s200 = 0
  for (let i = 0; i < closes.length; i++) {
    s50 += closes[i]; s200 += closes[i]
    if (i >= 50) s50 -= closes[i - 50]
    if (i >= 200) s200 -= closes[i - 200]
    if (i < start) continue
    const r = v => Math.round(v * 100) / 100
    out.d.push(new Date(series[i].date).toISOString().slice(0, 10))
    out.c.push(r(closes[i]))
    out.m50.push(i >= 49 ? r(s50 / 50) : null)
    out.m200.push(i >= 199 ? r(s200 / 200) : null)
  }
  return out
}
