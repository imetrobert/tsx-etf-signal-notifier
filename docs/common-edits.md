# Common edits — recipes (ETF Tracker, invest.imetrobert.com)

Edit the one file named and commit to main. The site deploys on push (Actions → Deploy to GitHub Pages). Never
commit a secret (service-role key and EmailJS keys live in Actions secrets). Free tier only.
`supabase/schema.sql` auto-applies on push to main (apply-schema.yml) so it must stay idempotent.

## 1. Add or remove holdings or watchlist tickers
No code. In the app: Import tab (Manulife or Wealthsimple export) or Watchlist tab.

## 2. Make alerts more or less sensitive
`src/lib/signalRules.js`: `STRETCH_PCT` (alert when price is this % above or below its 200-day
average; default 10). Smaller = more alerts. `STRETCH_EXIT_PCT` (default 8) is where the alert state
ends again: keep it about 2 below `STRETCH_PCT`, or a price sitting at the line repeats the same alert
every hour. `TREND_BAND_PCT` (0.25) does the same for the golden/death cross. Run `npm test` after a
change. Dedupe goes through `etf_signal_state`; do not remove that.

## 3. Add or remove ETFs the daily job scans for new ideas
`scripts/run-signals.js`: the `CANDIDATE_UNIVERSE` array (Yahoo symbols like `XIC.TO`). A candidate
with a fresh signal is added to the watchlist automatically.

## 4. Change when the job runs
`src/lib/runWindow.js`: `EVENING_CRON` (UTC; the 21:30 weekday run, after the close). The workflow still
starts the job hourly, but every run that is not that one exits at the top of `scripts/run-signals.js`
before it fetches anything, so there is one check a day. The decision comes from the cron string in the
event payload, which is why a run GitHub starts hours late still counts as the run it was scheduled to
be. `src/lib/runFreshness.js` has the same time, for the dashboard's "last updated" warning: keep the two
in step. The `cron:` lines in `.github/workflows/daily-signals.yml` only decide when GitHub starts a run,
and editing them needs a hand edit (the change-file robot refuses workflow files).
GitHub pauses schedules after 60 days of no repo activity: Actions → Daily ETF signals → Enable workflow.

## 5. Turn email alerts on or off
No code. App → Settings tab toggle (stored in `etf_settings`). Prices still update when off.

## 6. Alert emails stopped
RUNBOOK.md section "No alert emails". Secrets: `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID`,
`EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY`, `NOTIFY_EMAIL`. Rotate by replacing the secret then run
Daily ETF signals manually.

## 7. A new fund shows the wrong name or ticker after import
`src/lib/funds.js` (name cleanup and matching) and `src/lib/fundProxies.js` (stand-in tickers for
funds with no price feed). Keep `scripts/test-holdings-import.mjs` passing (`npm test`).

## 8. Support a new account export or statement format
`src/lib/holdingsExport.js` (detects the institution from the header row and parses the file),
`src/lib/statementCost.js` (Manulife PDF statement cost parser), tested by
`scripts/test-holdings-import.mjs`. Add a sample row to that test for the new format.

## 9. Change what a page shows
`src/components/`: Dashboard, Watchlist, SignalHistory, ImportHoldings, Pension, Settings, Navbar.
Routes are in `src/App.jsx` (`HashRouter`). A new page = new component + a `<Route>` + a link in
`Navbar.jsx`.

## 10. Add a database table or column
Add it to `supabase/schema.sql` (idempotent: `create table if not exists`, `add column if not
exists`). Table names start `etf_`. In the same block: `enable row level security`, a policy using
`has_app_access('etf')`, and explicit grants to `authenticated`. Pushing to main applies it
(apply-schema.yml, needs secret `SUPABASE_DB_URL`). Check the run is green.

## 11. Planner export (feeds the retirement planner)
`src/lib/plannerExport.js` builds the JSON from holdings, `portfolioVol.js` measures volatility.
Field names must stay equal to what the retirement planner import expects.

## 12. Check it works after any change
Actions: Deploy and Daily ETF signals are green; invest.imetrobert.com loads, Dashboard shows today's
prices; `npm test` passes if a terminal is available.

## Import a Manulife statement PDF in one step (added 2026-11-28)
The Import page's single file box takes a Wealthsimple or Manulife holdings export (CSV) **or** a Manulife Statement of Account (PDF).
A PDF goes through `readStatementFile()` in `src/components/ImportHoldings.jsx`: `readStatementPdf` and `parseStatementLines` (`src/lib/statementCost.js`) read it on the device,
`statementToExportAccounts` gives it the same shape as an export, and `buildSections(..., fromStatement = true)` builds the review. A statement has no tickers, so funds already on file
(or remembered in `etf_fund_map`) match by name and new funds need a ticker (Find ticker). Removals are never pre-selected for a statement import (`include` is false for `remove` rows),
because a missing name there is not proof of a sale (USD accounts are skipped). A Wealthsimple statement PDF is read by `src/lib/wsStatement.js` (one account per statement, Portfolio Assets table; symbols get `.TO` unless the holding on file has another exchange; a US holding has no CAD cost on the statement). Tests: `npm test`
(`statementToExportAccounts` cases). The separate "attach statement" box under the cost notice still works for adding cost to an export.

## Holding details, "Why no alert?" and Target mix (added 2026-12-02)
- Chart: the job saves one year of closes and 50/200-day averages per ticker in `etf_price_history`
  (`chartPoints` in `src/lib/signalRules.js`); `src/components/PriceChart.jsx` draws it. Longer chart:
  change `days` in `chartPoints` (252 = one year).
- "Why no alert?" wording: `src/lib/whyNoAlert.js` (uses the same thresholds as the job).
- Target mix: `src/lib/assetMix.js`. A fund guessed wrong: tap Details on the holding and pick what it
  counts as (saved in `etf_holdings.asset_class`), or add its symbol to `TICKERS` in `assetMix.js`.
  Drift band (5 points) is the `band` default in `rebalanceHints`. Targets live in table `etf_targets`.
- After any change: `npm test`.
