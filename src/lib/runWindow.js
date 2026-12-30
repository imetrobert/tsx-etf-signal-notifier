// Which scheduled run does the work? (2026-12-30)
//
// Robert chose one check a day, in the evening, after the TSX close. The workflow still starts this job on its
// hourly cron and on its 21:30 UTC cron, because a workflow file can only be edited by hand; the job decides.
// The cron string comes from the event payload, so a run GitHub starts hours late (even after midnight UTC) is
// still the run it was scheduled to be: the evening run works whenever it actually starts, and a late hourly run
// still skips. A manual run from the Actions tab has no schedule in its payload, so it always does the work.
// Test: scripts/test-signal-rules.mjs.
export const EVENING_CRON = '30 21 * * 1-5'
// GitHub delays and drops scheduled runs, so the evening run may start hours late or not at all. Until this long after
// a due evening slot, an hourly run keeps out of the way instead of racing it.
export const CATCHUP_GRACE_MS = 3 * 60 * 60 * 1000

// The most recent evening slot that is already well past, or null when none is due yet.
export function lastDueEvening(now = new Date()) {
  const STEP = 30 * 60 * 1000, nowMs = now.getTime()
  for (let t = Math.floor(nowMs / STEP) * STEP, i = 0; i < 4 * 48; i++, t -= STEP) {
    const d = new Date(t), day = d.getUTCDay()
    if (day >= 1 && day <= 5 && d.getUTCHours() === 21 && d.getUTCMinutes() === 30 && nowMs - t > CATCHUP_GRACE_MS) return t
  }
  return null
}

// Which run does the work? The evening run, a manual run, and, since a scheduled run can go missing entirely, an hourly
// run as a catch-up when the evening run that was due never happened. lastCheckIso is when the job last really ran (the
// market regime row it writes); an unknown last check counts as a catch-up, because checking beats skipping.
export function shouldRun(event, opts = {}) {
  const cron = event && typeof event.schedule === 'string' ? event.schedule.trim().replace(/\s+/g, ' ') : null
  if (!cron) return { run: true, why: event ? 'a manual run' : 'no event payload, treated as a manual run' }
  const [minute, hour] = cron.split(' ')
  if (minute === '30' && hour === '21') return { run: true, why: `the evening run (${cron})` }
  const due = lastDueEvening(opts.now ? new Date(opts.now) : new Date())
  if (due === null) return { run: false, why: `scheduled run ${cron} is not the evening one, and no evening run is due yet` }
  const dueIso = new Date(due).toISOString()
  const last = opts.lastCheckIso ? new Date(opts.lastCheckIso).getTime() : null
  if (last === null) return { run: true, why: `a catch-up: there is no record of a check, and the evening run due at ${dueIso} has not happened` }
  if (last < due) return { run: true, why: `a catch-up: the last check was ${new Date(last).toISOString()} and the evening run due at ${dueIso} has not happened` }
  return { run: false, why: `scheduled run ${cron} is not the evening one, and the evening run due at ${dueIso} has already happened` }
}
