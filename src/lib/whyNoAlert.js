// "Why no alert?" for one ticker (2026-12-02): how far it is from each alert, in plain words.
// Uses the same thresholds as the job (src/lib/signalRules.js). Tested by scripts/test-insights.mjs.
import { STRETCH_PCT, STRETCH_EXIT_PCT, TREND_BAND_PCT } from './signalRules.js'

// price: an etf_prices row; state: the stored "TREND|STRETCH" key or null; held: whether it is owned
// (only owned things get SELL/trim alerts).
export function whyNoAlert(price, state, held) {
  if (!price || price.ma200 == null || price.ma50 == null || price.pct_vs_ma200 == null) {
    return ['This one has no price history to measure, so it can\'t send alerts (its value is still tracked).']
  }
  const pct = Number(price.pct_vs_ma200), gap = (Number(price.ma50) / Number(price.ma200) - 1) * 100
  const [trend, stretch] = state ? state.split('|') : [gap >= 0 ? 'GOLDEN' : 'DEATH', 'NONE']
  const f = v => Math.abs(v).toFixed(1)
  const lines = []
  lines.push(`Price is ${f(pct)}% ${pct >= 0 ? 'above' : 'below'} its 200-day average.`)

  if (stretch === 'LOW') lines.push(`Dip alert already sent (it fell ${STRETCH_PCT}% below). A new one needs the price back within ${STRETCH_EXIT_PCT}% of the average first.`)
  else lines.push(`Dip (BUY) alert at ${STRETCH_PCT}% below the average: ${f(pct + STRETCH_PCT)} points to go.`)

  if (held) {
    if (stretch === 'HIGH') lines.push(`Stretched alert already sent (it rose ${STRETCH_PCT}% above). A new one needs the price back within ${STRETCH_EXIT_PCT}% of the average first.`)
    else lines.push(`Stretched (TRIM) alert at ${STRETCH_PCT}% above the average: ${f(STRETCH_PCT - pct)} points to go.`)
  } else lines.push('Not owned, so it never gets a trim alert.')

  if (trend === 'GOLDEN') {
    lines.push(`Trend is up: the 50-day average is ${f(gap)}% ${gap >= 0 ? 'above' : 'below'} the 200-day.${held ? ` A downturn (SELL) alert would come if it fell ${TREND_BAND_PCT}% below it.` : ''}`)
  } else {
    lines.push(`Trend is down: the 50-day average is ${f(gap)}% ${gap >= 0 ? 'above' : 'below'} the 200-day. An upturn (BUY) alert would come if it rose ${TREND_BAND_PCT}% above it.`)
  }
  return lines
}
