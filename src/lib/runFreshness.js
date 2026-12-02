// Is the "last updated" time older than it should be? (Dashboard banner, 2026-12-02)
// The job runs at the top of every hour 13:00-21:00 UTC and at 21:30 UTC on weekdays (daily-signals.yml).
// Stale = a run was due more than 90 minutes ago (GitHub can start schedules late) and nothing arrived
// since that run's time. Weekends and nights are never stale. Test: scripts/test-signal-rules.mjs.
const STEP = 30 * 60 * 1000
const GRACE = 90 * 60 * 1000

function isScheduled(t) {
  const d = new Date(t), day = d.getUTCDay(), h = d.getUTCHours(), m = d.getUTCMinutes()
  return day >= 1 && day <= 5 && ((m === 0 && h >= 13 && h <= 21) || (m === 30 && h === 21))
}

export function isRunStale(lastIso, now = new Date()) {
  const last = new Date(lastIso).getTime(), nowMs = now.getTime()
  for (let t = Math.floor(nowMs / STEP) * STEP, i = 0; i < 4 * 48; i++, t -= STEP) {
    if (isScheduled(t) && nowMs - t > GRACE) return last < t - 5 * 60 * 1000
  }
  return false
}
