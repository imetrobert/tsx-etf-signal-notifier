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
