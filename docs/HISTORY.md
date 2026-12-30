# History and decisions (for free Claude)

Read this only to learn WHY something is the way it is, or before reversing a decision. The current rules and recipes are in `CLAUDE.md` and `docs/common-edits.md`; always open the real file before editing. Condensed on 2026-12-01 from Robert's working notes. This repo is public, so no personal, financial or account details are kept here. When a significant change is made, add one dated line at the end.

## What this is
invest.imetrobert.com (repo tsx-etf-signal-notifier; NOT etf.imetrobert.com): TSX ETF tracker. A weekday GitHub Actions job (scripts/run-signals.js) evaluates holdings, watchlist and candidates via Yahoo Finance, writes etf_ tables in the shared Supabase project and emails buy/sell alerts through EmailJS. Notification only: no auto-execution (Canadian brokers do not allow it). Goal: maximise return over a 5-year window, with the reasoning and an estimated hold period in each alert.

## Decisions and why
- Alerts dedupe through etf_signal_state; do not remove. Alert sensitivity is one constant (STRETCH_PCT) at the top of run-signals.js.
- Settings tab has an email-alerts switch (table etf_settings); prices still refresh when it is off. etf_settings lives in the live database only (not in schema.sql).
- Import tab accepts Manulife and Wealthsimple exports and statement PDFs (statementCost.js, wsStatement.js, holdingsExport.js; detects institution; removals never pre-selected for PDFs; new Manulife funds need a ticker). Tests use fake figures only. Cost basis (ACB) gives gain/loss; USD holdings are excluded from CAD totals.
- Dashboard "Send to retirement planner" exports account-type totals, gain %, income % and measured volatility as JSON (src/lib/plannerExport.js, portfolioVol.js).
- Security fix 2026-11-14: every etf_ table had an open "any signed-in user" policy next to has_app_access('etf'); the 12 open policies were dropped and schema.sql was rewritten to use has_app_access('etf') only. schema.sql auto-applies on push (apply-schema.yml) and must stay idempotent.
- Upgraded 2026-11-28 to React 19, Vite 8, pdfjs-dist 6, tesseract.js 7. npm test has one timezone-dependent failure in Toronto time only (passes in UTC and CI).
- run-signals.js fails with a clear message naming SUPABASE_SERVICE_ROLE_KEY if the key is rejected. Its schedule also keeps the shared Supabase project busy (the claims app has no keep-alive for this reason).

## 2026-12-30: one run a day, in the evening
- Why: GitHub starts scheduled runs hours late, so an hourly job was reaching Robert hours after the signal it described. He chose a single evening run over an outside trigger, and he does not hand-edit workflow files, so the change had to arrive as one change-file upload with `.github/workflows/` untouched.
- `src/lib/runWindow.js`: the job itself picks which run works. The workflow still starts it on the hourly cron and on the 21:30 UTC cron; every other scheduled run exits at the top of `scripts/run-signals.js`, before any fetch or write. The cron string comes from the event payload, so a late start (even after midnight UTC) does not change which run works: the evening run works whenever it actually starts, and a late hourly run still skips. A manual run from the Actions tab always works.
- `src/lib/runFreshness.js`: one scheduled time, weekdays 21:30 UTC, and a 6-hour grace, so ordinary GitHub lateness and an evening run that slips past midnight are not reported as a problem. Dashboard and empty-chart wording now say once each weekday evening. Tests in `scripts/test-signal-rules.mjs` cover the new cases, including the late-start and past-midnight ones.
- Nothing else changed: the signal rules, hysteresis, dedupe and alert emails are untouched, so a second run cannot repeat an alert. A day's prices are end-of-day figures anyway, so one run reads the same closes the hourly runs did.

## 2026-12-02: audit fixes
- Repeat alerts: the job runs hourly on the live price, so a price sitting at the 10% line or a 50/200-day cross flipped in and out and re-sent the same alert. Hysteresis added in `src/lib/signalRules.js`: a dip or stretched state starts at 10% and ends only back inside 8%; the trend flips only when the 50-day crosses the 200-day by 0.25%.
- False "market regime changed" emails: a gauge whose feed was down counted as calm and could lower the level. Missing data now never lowers it (`settleRegime`), and a FRED or Bank of Canada outage page is an error instead of NaN.
- Alert emails show the security's own currency (US-listed holdings said CAD).
- Hourly runs can no longer overlap (concurrency in `daily-signals.yml`).
- Dashboard: a clear "Last updated <day, date, time> (Toronto time)" banner at the top, which turns into a warning when an hourly run is more than 90 minutes overdue on a weekday (`src/lib/runFreshness.js`).
- Tests: `scripts/test-signal-rules.mjs` added to `npm test`.

## 2026-12-02: holding details and target mix
- Each holding has a Details button: a one-year price chart with the 50- and 200-day averages (new table etf_price_history, written by the job), a "Why no alert?" list showing how far it is from each alert, and what it counts as in the target mix.
- New "Target mix" card: stocks / bonds / cash / other per account against a target he sets (new table etf_targets), with a plain hint when off by more than 5 points (tax note for non-registered).
- New column etf_holdings.asset_class. All in supabase/schema.sql with grants and has_app_access(etf) policies; applied by the Apply Supabase schema workflow on merge.

## 2026-12-02: change-file robot
- Fixes from free Claude now arrive as change files pasted into changes/ (guide: docs/CHANGE-FILES.md in aiwithrobert-root). .github/workflows/apply-changes.yml calls the shared robot, which runs this repo's checks and restarts its build/deploy workflows. Robert never hand-edits code on the iPhone.
- 2026-12-02: change-file robot live test in this repo (line added by the robot).

## 2026-12-03: holdings fit the phone without sideways scrolling
The 7-column holdings table forced a sideways scroll on phones. At 640px and under it now shows one card per holding (name and value on top, account and institution tags, shares at price, then Edit / remove / Details buttons). CSS only in the last block of src/index.css (class `holdings` on the Dashboard table, `details-row` on the Details row); the table is unchanged on wider screens. Holding Details no longer needs its old sticky-width workaround.

## 2026-12-03: "no access" screen
- An account signed in without a grant for this app used to see an empty app (the database already hid all data through has_app_access). The app now checks has_app_access on sign-in and shows a "no access" message with Sign out instead (React apps: src/components/AccessGate.jsx wrapping the signed-in routes; Claims: enterApp() in index.html). The public invoice link stays open. Found when the separate administrator login (platform admin only, no app grants) opened the ETF app empty.
- 2026-12-03: new .github/workflows/red-log.yml: when any workflow here fails, the shared robot in aiwithrobert-root writes its error lines to docs/LAST-RED-RUN.md (free Claude reads that instead of Robert copying logs). Change files may use REPLACE ALL IN (same text in many files). The robot now builds the app (vite build) before keeping a change, so a broken quote or import is refused.
- 2026-12-04: Pages deploy tries a second time after 30 s when GitHub cannot see the uploaded site yet ("No artifacts named github-pages", seen twice in the marketplace repo).
- 2026-12-05: scripts/test-insights.mjs computed nothing from the alert setting: it expected "6.0" and "14.0 points to go", so recipe 2 (make alerts more or less sensitive) could never pass the robot. The expected distances now follow STRETCH_PCT (checked at 10 and 12).
- 2026-12-05: "Clean merged branches" now also runs by itself every Sunday (same file in every repo) and never deletes restore/* branches; before, it only ran when tapped, so about 30 merged branches had piled up across the repos.
- 2026-12-30 [Instinct]: a missed evening run no longer means no check at all (change file run-catchup-01). GitHub fires only a fraction of this workflow's crons and hours late (12 runs over six days, none of them at the 21:30 slot), so with the evening-only guard an evening fire that never came left the app with no update at all. Now an hourly run does the work as a catch-up when the evening run due three hours earlier never happened (`lastDueEvening` and `CATCHUP_GRACE_MS` in `src/lib/runWindow.js`), the decision is made after the client exists because it reads the last real check from `etf_market_regime.updated_at`, and every decision is recorded as the `_LAST_RUN` row in `etf_signal_state` so a skipped run is visible: the dashboard names the last attempt when the update is stale. Tests: six new cases in `scripts/test-signal-rules.mjs` (due/not due, late evening run, missed evening run, unknown last check). No workflow file touched.
