// Which scheduled run does the work? (2026-12-30)
//
// Robert chose one check a day, in the evening, after the TSX close. The workflow still starts this job on its
// hourly cron and on its 21:30 UTC cron, because a workflow file can only be edited by hand; the job decides.
// The cron string comes from the event payload, so a run GitHub starts hours late (even after midnight UTC) is
// still the run it was scheduled to be: the evening run works whenever it actually starts, and a late hourly run
// still skips. A manual run from the Actions tab has no schedule in its payload, so it always does the work.
// Test: scripts/test-signal-rules.mjs.
export const EVENING_CRON = '30 21 * * 1-5'

export function shouldRun(event) {
  const cron = event && typeof event.schedule === 'string' ? event.schedule.trim().replace(/\s+/g, ' ') : null
  if (!cron) return { run: true, why: event ? 'a manual run' : 'no event payload, treated as a manual run' }
  const [minute, hour] = cron.split(' ')
  if (minute === '30' && hour === '21') return { run: true, why: `the evening run (${cron})` }
  return { run: false, why: `scheduled run ${cron} is not the evening one` }
}
