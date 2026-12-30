// Tests for src/lib/signalRules.js (hysteresis, market regime, FRED parsing). Part of `npm test`.
import { isRunStale } from '../src/lib/runFreshness.js'
import { shouldRun } from '../src/lib/runWindow.js'
import { computeIndicators, settleRegime, lastFredValue, STRETCH_PCT, STRETCH_EXIT_PCT } from '../src/lib/signalRules.js'
let fails = 0
const ok = (name, cond) => { if (!cond) { fails++; console.log('  FAIL ' + name) } else console.log('  ok   ' + name) }

// 260 flat days at 100, then a last price chosen to sit a given % from the 200-day average.
const series = (lastPct, ma50Shift = 0) => {
  const s = []
  for (let i = 0; i < 259; i++) s.push({ date: new Date(2026, 0, 1 + i), close: 100 + (i >= 209 ? ma50Shift : 0) })
  const ma200 = s.slice(-199).reduce((a, d) => a + d.close, 0)
  // solve last close x so that x / ((ma200 + x) / 200) - 1 = lastPct/100
  const r = 1 + lastPct / 100
  const x = r * ma200 / (200 - r)
  s.push({ date: new Date(2026, 9, 1), close: x })
  return s
}

ok('enters LOW at the threshold', computeIndicators(series(-STRETCH_PCT - 0.5), 'GOLDEN|NONE').stretch === 'LOW')
ok('stays LOW just inside the threshold (no repeat alert)', computeIndicators(series(-STRETCH_PCT + 1), 'GOLDEN|LOW').stretch === 'LOW')
ok('leaves LOW once clearly recovered', computeIndicators(series(-STRETCH_EXIT_PCT + 1), 'GOLDEN|LOW').stretch === 'NONE')
ok('does not enter LOW just inside the threshold', computeIndicators(series(-STRETCH_PCT + 1), 'GOLDEN|NONE').stretch === 'NONE')
ok('stays HIGH just inside the threshold', computeIndicators(series(STRETCH_PCT - 1), 'GOLDEN|HIGH').stretch === 'HIGH')
ok('leaves HIGH once clearly back', computeIndicators(series(STRETCH_EXIT_PCT - 1), 'GOLDEN|HIGH').stretch === 'NONE')
ok('first run (no state) uses the plain rule', computeIndicators(series(-STRETCH_PCT + 1), null).stretch === 'NONE')

// Trend: a 50-day barely above the 200-day keeps the previous trend; clearly above flips it.
ok('a hair above keeps DEATH', computeIndicators(series(0, 0.05), 'DEATH|NONE').trend === 'DEATH')
ok('clearly above turns GOLDEN', computeIndicators(series(0, 2), 'DEATH|NONE').trend === 'GOLDEN')
ok('clearly below turns DEATH', computeIndicators(series(0, -2), 'GOLDEN|NONE').trend === 'DEATH')

const g = (warn, value = 'x') => ({ warn, value })
ok('two flags is CAUTION', settleRegime([g(true), g(true), g(false)], 'NORMAL').level === 'CAUTION')
ok('one flag is WATCH', settleRegime([g(true), g(false), g(false)], null).level === 'WATCH')
ok('an outage never lowers CAUTION', settleRegime([g(true), g(false, 'unavailable'), g(false)], 'CAUTION').level === 'CAUTION')
ok('an outage can still raise the level', settleRegime([g(true), g(true), g(false, 'unavailable')], 'NORMAL').level === 'CAUTION')
ok('all feeds fine and calm lowers to NORMAL', settleRegime([g(false), g(false), g(false)], 'CAUTION').level === 'NORMAL')

ok('FRED value parsed', lastFredValue('DATE,V\n2026-01-01,3.1\n2026-01-02,.\n2026-01-03,3.4\n') === 3.4)
ok('FRED value back n rows', lastFredValue('DATE,V\n2026-01-01,3.1\n2026-01-03,3.4\n', 1) === 3.1)
let threw = false; try { lastFredValue('<html>down</html>') } catch { threw = true }
ok('FRED outage page is an error, not NaN', threw)

// Last-updated banner: Wed 2026-12-02 15:00 UTC (10 am Toronto) etc.
const at = s => new Date(s)
// Which run works (one a day, in the evening since 2026-12-30; an hourly run only as a catch-up when the evening run
// that was due never happened, because GitHub drops and delays scheduled runs).
const wedNoon = new Date('2026-12-02T15:00:00Z')   // Wednesday 10am Toronto: no evening run due yet
const wedLate = new Date('2026-12-02T23:00:00Z')   // Wednesday 6pm: the 21:30 slot is 1.5h past, inside the grace
const thuNoon = new Date('2026-12-03T15:00:00Z')   // Thursday 10am: Wednesday's evening run is 17.5h past
const afterWed = '2026-12-02T21:35:00Z'            // the check Wednesday's evening run would have written
const beforeWed = '2026-12-01T21:35:00Z'           // the check from Tuesday's evening run
ok('the evening cron does the work', shouldRun({ schedule: '30 21 * * 1-5' }).run === true)
ok('an hourly cron skips when the evening run already happened', shouldRun({ schedule: '0 13-21 * * 1-5' }, { lastCheckIso: afterWed, now: thuNoon }).run === false)
ok('an hourly cron skips while no evening run is due yet', shouldRun({ schedule: '0 13-21 * * 1-5' }, { lastCheckIso: beforeWed, now: wedNoon }).run === false)
ok('an hourly cron does not race a late evening run', shouldRun({ schedule: '0 13-21 * * 1-5' }, { lastCheckIso: beforeWed, now: wedLate }).run === false)
ok('an hourly cron catches up when the evening run was missed', shouldRun({ schedule: '0 13-21 * * 1-5' }, { lastCheckIso: beforeWed, now: thuNoon }).run === true)
ok('an unknown last check counts as a catch-up', shouldRun({ schedule: '0 13-21 * * 1-5' }, { now: thuNoon }).run === true)
ok('any other schedule skips', shouldRun({ schedule: '0 8 1,15 * *' }, { lastCheckIso: afterWed, now: thuNoon }).run === false)
ok('extra spaces in the cron still count', shouldRun({ schedule: ' 30  21  * * 1-5 ' }).run === true)
ok('a manual run does the work', shouldRun({}).run === true)
ok('no payload at all does the work', shouldRun(null).run === true)

// One run a day, 21:30 UTC on weekdays, with a 6-hour grace.
ok('not stale during the trading day: nothing is due yet', !isRunStale('2026-12-02T21:33:00Z', at('2026-12-03T15:00:00Z')))
ok('not stale the next morning after the 21:30 run', !isRunStale('2026-12-02T21:33:00Z', at('2026-12-03T09:00:00Z')))
ok('a run GitHub started four hours late is not stale yet', !isRunStale('2026-12-01T21:33:00Z', at('2026-12-02T01:00:00Z')))
ok('an evening run that slipped past midnight still counts', !isRunStale('2026-12-02T01:10:00Z', at('2026-12-02T06:00:00Z')))
ok('stale when the evening run never came', isRunStale('2026-11-30T21:33:00Z', at('2026-12-02T04:00:00Z')))
ok('stale Tuesday morning if Monday evening never ran', isRunStale('2026-12-04T21:34:00Z', at('2026-12-08T13:00:00Z')))
ok('not stale on a weekend after Friday 21:30', !isRunStale('2026-12-04T21:34:00Z', at('2026-12-06T18:00:00Z')))
ok('not stale Monday afternoon: no weekend run was due', !isRunStale('2026-12-04T21:34:00Z', at('2026-12-07T17:00:00Z')))

if (fails) { console.log(`\n${fails} signal-rule check(s) failed`); process.exit(1) }
console.log('\nAll signal-rule checks passed')
