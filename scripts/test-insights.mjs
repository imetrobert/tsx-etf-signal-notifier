// Tests for the dashboard insights: target mix and rebalancing (src/lib/assetMix.js), "Why no alert?"
// (src/lib/whyNoAlert.js) and the chart points the job saves (chartPoints). Part of `npm test`.
import { assetClassOf, currentMix, rebalanceHints } from '../src/lib/assetMix.js'
import { whyNoAlert } from '../src/lib/whyNoAlert.js'
import { chartPoints, STRETCH_PCT } from '../src/lib/signalRules.js'
let fails = 0
const ok = (name, cond) => { if (!cond) { fails++; console.log('  FAIL ' + name) } else console.log('  ok   ' + name) }

ok('ZAG is bonds', assetClassOf({ ticker: 'ZAG.TO' }).code === 'BONDS')
ok('VGRO is growth', assetClassOf({ ticker: 'VGRO.TO' }).code === 'GROWTH')
ok('a balanced fund by name', assetClassOf({ ticker: 'X1', fund_name: 'RBC Select Balanced' }).code === 'BALANCED')
ok('unknown defaults to stocks', assetClassOf({ ticker: 'XIC.TO' }).code === 'STOCKS')
ok('override wins', assetClassOf({ ticker: 'XIC.TO', asset_class: 'BONDS' }).code === 'BONDS')

const mix = currentMix([{ ticker: 'XIC.TO', value: 6000 }, { ticker: 'VBAL.TO', value: 2000 }, { ticker: 'ZAG.TO', value: 2000 }])
ok('mix adds up', Math.round(mix.pct.stocks) === 72 && Math.round(mix.pct.bonds) === 28)
const hints = rebalanceHints(mix, { stocks: 60, bonds: 40, cash: 0, other: 0 }, 'RRSP')
ok('hint moves stocks to bonds', /from stocks to bonds/.test(hints[0] || '') && /\$1,200/.test(hints[0]))
ok('RRSP note', /no tax cost/.test(hints[1] || ''))
ok('within the band, no hint', rebalanceHints(mix, { stocks: 70, bonds: 30, cash: 0, other: 0 }, 'TFSA').length === 0)
ok('target not 100%', /not 100%/.test(rebalanceHints(mix, { stocks: 50, bonds: 30 }, 'TFSA')[0]))
ok('non-registered tax note', rebalanceHints(mix, { stocks: 40, bonds: 60, cash: 0, other: 0 }, 'NON_REG').some(l => /capital-gains/.test(l)))

const p = { ma50: 103, ma200: 100, pct_vs_ma200: -4 }
const w = whyNoAlert(p, 'GOLDEN|NONE', true)
// Expected distances follow the alert setting, so changing STRETCH_PCT (recipe 2) keeps this test valid.
ok('distance to dip alert', w.some(l => l.includes(`below the average: ${(STRETCH_PCT - 4).toFixed(1)} points to go`)))
ok('distance to trim alert', w.some(l => l.includes(`above the average: ${(STRETCH_PCT + 4).toFixed(1)} points to go`)))
ok('trend explained', w.some(l => /Trend is up/.test(l)))
ok('watchlist never trims', whyNoAlert(p, 'GOLDEN|NONE', false).some(l => /never gets a trim/.test(l)))
ok('dip already sent', whyNoAlert({ ma50: 90, ma200: 100, pct_vs_ma200: -11 }, 'DEATH|LOW', true).some(l => /already sent/.test(l)))
ok('no history', /no price history/.test(whyNoAlert({ ma200: null }, null, true)[0]))

const series = Array.from({ length: 400 }, (_, i) => ({ date: new Date(Date.UTC(2025, 0, 1) + i * 86400000), close: 100 + i }))
const cp = chartPoints(series)
ok('a year of points', cp.c.length === 252 && cp.d.length === 252)
ok('50-day average right', cp.m50[cp.m50.length - 1] === 100 + 399 - 24.5)
ok('200-day average right', cp.m200[cp.m200.length - 1] === 100 + 399 - 99.5)

if (fails) { console.log(`\n${fails} insight check(s) failed`); process.exit(1) }
console.log('\nAll insight checks passed')
