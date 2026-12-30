# tsx-etf-signal-notifier (ETF Tracker) — read this first, it is the map

TSX ETF tracker at invest.imetrobert.com / etf.imetrobert.com. React + Vite on GitHub
Pages; Supabase shared project (`etf_*` tables); a weekday GitHub Actions job computes
buy/sell signals and emails them via EmailJS (Brevo). Maintenance steps: `RUNBOOK.md`.
Full detail: `README.md` (sections: How signals work, Repo structure, Supabase tables,
Actions secrets, Phone-only maintenance, Custom domain) — read only the section needed.

## Rules (non-negotiable)
- Free tier only; no paid services. Never commit secrets (service-role key and EmailJS
  keys live only in GitHub Actions secrets).
- New Supabase tables: `etf_` prefix, explicit Data API grants in the same migration,
  RLS gated by `has_app_access('etf')`. `supabase/schema.sql` must stay idempotent
  (it auto-applies on push to main via apply-schema.yml).
- Pages source must stay "GitHub Actions" (Settings → Pages).
- Alerts dedupe through `etf_signal_state`; do not remove that when editing the engine.

## Where things are
- Signal engine: `scripts/run-signals.js`; thresholds and hysteresis (`STRETCH_PCT`, `STRETCH_EXIT_PCT`, `TREND_BAND_PCT`) and the market-regime rule in `src/lib/signalRules.js` (tested by `scripts/test-signal-rules.mjs`, part of `npm test`)
- UI: `src/components/*` (Dashboard, Watchlist, SignalHistory, ImportHoldings, Pension, Settings)
- Holding Details (one-year chart `PriceChart.jsx` from table `etf_price_history`, "Why no alert?" `src/lib/whyNoAlert.js`, mix type) in `HoldingDetails.jsx`; Target mix card `TargetMix.jsx` with `src/lib/assetMix.js` (table `etf_targets`, column `etf_holdings.asset_class`). Tests `scripts/test-insights.mjs` (in `npm test`)
- Helpers: `src/lib/*` (funds, tickers, holdingsExport, returns, portfolioVol, bellPension)
- DB: `supabase/schema.sql`; price refresh function `supabase/functions/refresh-prices/`
- Workflows: `daily-signals.yml` (starts hourly on weekdays; the 21:30 UTC run does the work and an hourly run only as a catch-up when that run never happened, see `src/lib/runWindow.js`), `deploy.yml`,
  `apply-schema.yml` (when schema.sql changes)
- Tests: `npm test` (holdings import, signal rules, last-updated banner); `node scripts/test-job.mjs` (whole job, simulated)

## Cheap-change guide
- Step-by-step recipes for the usual edits: `docs/common-edits.md` (open it first).
- Holdings/watchlist changes: in the app, never in code.
- Alert sensitivity: edit one constant in `src/lib/signalRules.js` (`STRETCH_PCT`, keep `STRETCH_EXIT_PCT` about 2 below it), run `npm test`, commit to main.
- Schedule: which run works is `EVENING_CRON` in `src/lib/runWindow.js` (UTC), and an hourly run catches up when the evening
  run due 3 hours earlier never happened (`CATCHUP_GRACE_MS`); every decision is written to `etf_signal_state` as the row
  `_LAST_RUN`, which the dashboard shows when an update is missing. Keep it in step with
  `src/lib/runFreshness.js` and the dashboard wording; the `cron:` lines in `daily-signals.yml` only decide
  when GitHub starts a run, and editing them needs a hand edit (the change-file robot refuses workflow files).
- Copy/text: edit the one component; Pages redeploys on push.

If something breaks (red check, failed run, no access): `docs/if-something-breaks.md` (open it first).

Decisions and history (why things are the way they are; read only when asked why or before reversing a decision): `docs/HISTORY.md`.

## Free Claude (raw links only)
Big files are cut into ~25 KB pieces in `docs/chunks/` (index: `docs/chunks/INDEX.md`, rebuilt on every push by the "Chunks for free Claude" workflow). Never fetch a file over 30 KB whole: open the index, then only the piece you need. Edit the real file, never `docs/chunks/`.

## Handing Robert a fix (change files)
Never ask Robert to hand-edit a file on his iPhone. Give the fix as ONE change file (format and rules:
https://raw.githubusercontent.com/imetrobert/aiwithrobert-root/main/docs/CHANGE-FILES.md) and tell him to create it in this
repo as `changes/SHORT-NAME.txt`. The "Apply change file" workflow applies it all-or-nothing, runs this repo's checks
(`npm test`), commits and restarts the build. Copy FIND text from the current file (or its docs/chunks piece), never from memory.
