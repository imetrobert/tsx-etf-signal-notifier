// Is the "last updated" time older than it should be? (Dashboard banner, 2026-12-02; one evening run since 2026-12-30)
// The job does its work on one run a weekday evening at 21:30 UTC (about 4:30pm EST / 5:30pm EDT), after the TSX
// close (daily-signals.yml + src/lib/runWindow.js). Stale = that evening's run was due more than GRACE ago and
// nothing has arrived since. GitHub can start schedules hours late, and an evening run can slip past midnight UTC,
// so the grace is generous: a warning means the evening update is really missing, not merely running late.
// Weekends and the rest of the day are never stale. Test: scripts/test-signal-rules.mjs.
const STEP = 30 * 60 * 1000
const GRACE = 6 * 60 * 60 * 1000

function isScheduled(t) {
  const d = new Date(t)
  return d.getUTCDay() >= 1 && d.getUTCDay() <= 5 && d.getUTCHours() === 21 && d.getUTCMinutes() === 30
}

export function isRunStale(lastIso, now = new Date()) {
  const last = new Date(lastIso).getTime(), nowMs = now.getTime()
  for (let t = Math.floor(nowMs / STEP) * STEP, i = 0; i < 4 * 48; i++, t -= STEP) {
    if (isScheduled(t) && nowMs - t > GRACE) return last < t - 5 * 60 * 1000
  }
  return false
}
