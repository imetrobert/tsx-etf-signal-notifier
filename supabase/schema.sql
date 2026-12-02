-- TSX ETF Signal Notifier — schema
-- Paste this whole file into the Supabase SQL editor of the shared project
-- (same project as the invoicing app). Safe to re-run: everything is
-- IF NOT EXISTS / ON CONFLICT DO NOTHING. Table names are prefixed etf_
-- so they can't collide with the invoicing tables.

create table if not exists etf_holdings (
  id uuid primary key default gen_random_uuid(),
  ticker text not null,
  shares numeric not null check (shares > 0),
  account text not null default 'NON_REG'
    constraint etf_holdings_account_chk check (account in ('RRSP','TFSA','NON_REG','LIRA')),
  institution text not null default 'WEALTHSIMPLE'
    constraint etf_holdings_institution_chk check (institution in ('WEALTHSIMPLE','MANULIFE')),
  fund_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint etf_holdings_ticker_acct_inst_key unique (ticker, account, institution)
);
alter table etf_holdings add column if not exists fund_name text;

-- Cost basis (ACB / book cost) for gain-and-loss tracking. book_cost is the
-- total for the whole position, in the security's own trading currency.
-- cost_source says how trustworthy it is: 'statement' (a Manulife statement's
-- Cost column), 'export' (Wealthsimple's book value) or 'estimated' (rolled
-- forward from a known cost after units were added). Existing table, so the
-- grants and RLS policy already cover the new columns.
alter table etf_holdings add column if not exists book_cost numeric;
alter table etf_holdings add column if not exists book_cost_date date;
alter table etf_holdings add column if not exists cost_source text;
-- The same cost in Canadian dollars — the figure tax is worked out on. For a
-- CAD holding it equals book_cost; for a US-listed one it differs by the
-- exchange rate at purchase.
alter table etf_holdings add column if not exists book_cost_cad numeric;
-- When the position was bought (the average date, if it was added to over time),
-- entered by hand: neither broker's export carries it. With the cost, it gives
-- years held and an annualized rate of return.
alter table etf_holdings add column if not exists held_since date;
do $$ begin
  alter table etf_holdings add constraint etf_holdings_cost_source_chk
    check (cost_source in ('statement','export','estimated'));
exception when duplicate_object then null; end $$;

-- Migration for installs created before per-account / per-institution
-- holdings existed: add the columns, move uniqueness to
-- (ticker, account, institution), and add the signal advice column.
alter table etf_holdings add column if not exists account text not null default 'NON_REG';
alter table etf_holdings drop constraint if exists etf_holdings_account_chk;
alter table etf_holdings add constraint etf_holdings_account_chk
  check (account in ('RRSP','TFSA','NON_REG','LIRA'));
alter table etf_holdings add column if not exists institution text not null default 'WEALTHSIMPLE';
do $$ begin
  alter table etf_holdings add constraint etf_holdings_institution_chk
    check (institution in ('WEALTHSIMPLE','MANULIFE'));
exception when duplicate_object then null; end $$;
alter table etf_holdings drop constraint if exists etf_holdings_ticker_key;
alter table etf_holdings drop constraint if exists etf_holdings_ticker_account_key;
drop index if exists etf_holdings_ticker_account_key;
create unique index if not exists etf_holdings_ticker_acct_inst_key
  on etf_holdings (ticker, account, institution);

create table if not exists etf_watchlist (
  id uuid primary key default gen_random_uuid(),
  ticker text not null unique,
  source text not null default 'MANUAL'
    constraint etf_watchlist_source_chk check (source in ('MANUAL','AUTO')),
  auto_reason text,
  created_at timestamptz not null default now()
);
-- Auto-curation: the daily job scans a fixed universe of diverse TSX ETFs
-- (not just holdings/watchlist) and adds ones showing a fresh golden-cross
-- or dip signal here, with the reason recorded — no manual upkeep needed.
alter table etf_watchlist add column if not exists source text not null default 'MANUAL';
do $$ begin
  alter table etf_watchlist add constraint etf_watchlist_source_chk
    check (source in ('MANUAL','AUTO'));
exception when duplicate_object then null; end $$;
alter table etf_watchlist add column if not exists auto_reason text;

-- Latest market snapshot per ticker, refreshed by the daily signal job.
create table if not exists etf_prices (
  ticker text primary key,
  price numeric,
  currency text default 'CAD',
  price_date date,
  ma50 numeric,
  ma200 numeric,
  pct_vs_ma200 numeric,
  updated_at timestamptz not null default now()
);

-- Every alert that fired (what the notification emails contain).
create table if not exists etf_signals (
  id uuid primary key default gen_random_uuid(),
  ticker text not null,
  asset_name text,
  signal text not null check (signal in ('BUY','SELL')),
  reasons text not null,
  est_recovery_text text,
  account_advice text,
  price numeric,
  created_at timestamptz not null default now()
);
alter table etf_signals add column if not exists account_advice text;
-- Human-readable name captured when the signal fired: the holding's nickname
-- (etf_holdings.fund_name) if set, else the fund name Yahoo reports.
alter table etf_signals add column if not exists asset_name text;
-- Institution(s) holding this ticker when the signal fired (comma-joined,
-- e.g. 'MANULIFE' or 'WEALTHSIMPLE'), captured the same way and for the same
-- reason as asset_name: a later ticker rename or holding edit must not break
-- which institution a past signal belongs to.
alter table etf_signals add column if not exists institutions text;

-- Per-ticker signal state so the same condition never emails twice in a row.
create table if not exists etf_signal_state (
  ticker text primary key,
  last_state text not null,
  updated_at timestamptz not null default now()
);

-- Row level security: the logged-in user (any authenticated user of this
-- project) gets full access from the app; the daily job uses the service
-- role key, which bypasses RLS.
alter table etf_holdings enable row level security;
alter table etf_watchlist enable row level security;
alter table etf_prices enable row level security;
alter table etf_signals enable row level security;
alter table etf_signal_state enable row level security;

-- Gated by the app-access check (was open to every signed-in user: "etf_holdings_auth").
drop policy if exists "etf_holdings_auth" on etf_holdings;
drop policy if exists "etf_holdings all (etf)" on etf_holdings;
create policy "etf_holdings all (etf)" on etf_holdings
  for all to authenticated using (public.has_app_access('etf')) with check (public.has_app_access('etf'));

-- Gated by the app-access check (was open to every signed-in user: "etf_watchlist_auth").
drop policy if exists "etf_watchlist_auth" on etf_watchlist;
drop policy if exists "etf_watchlist all (etf)" on etf_watchlist;
create policy "etf_watchlist all (etf)" on etf_watchlist
  for all to authenticated using (public.has_app_access('etf')) with check (public.has_app_access('etf'));

-- Gated by the app-access check (was open to every signed-in user: "etf_prices_read").
drop policy if exists "etf_prices_read" on etf_prices;
drop policy if exists "etf_prices select (etf)" on etf_prices;
create policy "etf_prices select (etf)" on etf_prices
  for select to authenticated using (public.has_app_access('etf'));

-- Gated by the app-access check (was open to every signed-in user: "etf_signals_read").
drop policy if exists "etf_signals_read" on etf_signals;
drop policy if exists "etf_signals select (etf)" on etf_signals;
create policy "etf_signals select (etf)" on etf_signals
  for select to authenticated using (public.has_app_access('etf'));

-- Gated by the app-access check (was open to every signed-in user: "etf_signal_state_read").
drop policy if exists "etf_signal_state_read" on etf_signal_state;
drop policy if exists "etf_signal_state select (etf)" on etf_signal_state;
create policy "etf_signal_state select (etf)" on etf_signal_state
  for select to authenticated using (public.has_app_access('etf'));

-- Maps a fund name as printed on a Manulife statement to the ticker this app
-- tracks it under, so importing next month's statement recognizes it without
-- asking again. norm_name is the name uppercased with punctuation stripped.
create table if not exists etf_fund_map (
  norm_name text primary key,
  statement_name text not null,
  ticker text not null,
  fund_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table etf_fund_map enable row level security;
-- Gated by the app-access check (was open to every signed-in user: "etf_fund_map_auth").
drop policy if exists "etf_fund_map_auth" on etf_fund_map;
drop policy if exists "etf_fund_map all (etf)" on etf_fund_map;
create policy "etf_fund_map all (etf)" on etf_fund_map
  for all to authenticated using (public.has_app_access('etf')) with check (public.has_app_access('etf'));

-- Fund codes already identified for the Manulife Wealth statement, so the
-- import recognizes them without asking. Statements print no tickers, and a
-- FundSERV code prices through the Globe and Mail fallback (current price
-- only); an exchange ticker or Yahoo 0P id also carries history, so it
-- generates signals. See docs/manulife-fund-codes.md for how each was
-- identified. Funds whose series or variant is ambiguous are deliberately
-- absent — better to be asked than to silently track the wrong one.
insert into etf_fund_map (norm_name, statement_name, ticker, fund_name) values
  ('CIG GLB EQ CC CL F NL', 'CIG GLB EQ CC CL F -NL', 'CIG4323', 'CI Global Equity Corporate Class F'),
  ('FDLTY GLB INC CL PORT SR F NL', 'FDLTY GLB INC CL PORT SR F -NL', 'FID2682', 'Fidelity Global Income Class Portfolio Series F'),
  ('GOC AA PRT CLS SR F NL', 'GOC AA PRT CLS SR F -NL', 'GOC303', 'Canoe Asset Allocation Portfolio Class Series F'),
  ('FIDELITY ALL IN ONE BAL ETF', 'FIDELITY ALL IN ONE BAL ETF', 'FBAL.NE', 'Fidelity All-in-One Balanced ETF'),
  ('VANGUARD GLOBAL VALUE ETF UN', 'VANGUARD GLOBAL VALUE ETF UN', 'VVL.TO', 'Vanguard Global Value Factor ETF'),
  ('BMO TACT GLB EQ ETF NL', 'BMO TACT GLB EQ ETF -NL', 'BMO68217', 'BMO Tactical Global Equity ETF Fund Series F'),
  ('CI PREC MTL FD CL F NL', 'CI PREC MTL FD CL F -NL', 'CIG54203', 'CI Precious Metals Fund Series F'),
  ('DYNAMIC PREM BAL PP CL F NL', 'DYNAMIC PREM BAL PP CL F -NL', 'DYN3915', 'Dynamic Premium Balanced Private Pool Class F'),
  ('FDLTY GLOBAL EQUITY SR F NL', 'FDLTY GLOBAL EQUITY+ SR F -NL', 'FID7648', 'Fidelity Global Equity+ Fund Series F'),
  ('FDLTY INSIG CL SR F NL', 'FDLTY INSIG CL SR F -NL', 'FID5494', 'Fidelity Insights Class Series F'),
  ('TDB US DISP E ALPHA SR F NL', 'TDB US DISP E ALPHA SR F -NL', 'TDB3173', 'TD U.S. Disciplined Equity Alpha Fund Series F')
on conflict (norm_name) do nothing;

-- Audit trail of applied statement imports, so a statement that has already
-- been applied can be flagged instead of silently double-counted.
create table if not exists etf_statement_imports (
  id uuid primary key default gen_random_uuid(),
  statement_date date,
  account_number text,
  account_type text,
  institution text not null default 'MANULIFE',
  file_name text,
  summary jsonb,
  created_at timestamptz not null default now()
);
alter table etf_statement_imports enable row level security;
-- Gated by the app-access check (was open to every signed-in user: "etf_statement_imports_auth").
drop policy if exists "etf_statement_imports_auth" on etf_statement_imports;
drop policy if exists "etf_statement_imports all (etf)" on etf_statement_imports;
create policy "etf_statement_imports all (etf)" on etf_statement_imports
  for all to authenticated using (public.has_app_access('etf')) with check (public.has_app_access('etf'));

-- Taxable income a non-registered account has thrown off, read from a Manulife
-- statement's Income Summary. Year-to-date at the statement's period end; the
-- retirement-planner export scales it to a full year to estimate the planner's
-- "taxable income each year" yield. One row per account per statement.
create table if not exists etf_income_snapshots (
  id uuid primary key default gen_random_uuid(),
  institution text not null default 'MANULIFE',
  account_type text not null,
  period_end date not null,
  dividends_ytd numeric not null default 0,
  interest_ytd numeric not null default 0,
  file_name text,
  created_at timestamptz not null default now(),
  unique (institution, account_type, period_end)
);
alter table etf_income_snapshots enable row level security;
-- Gated by the app-access check (was open to every signed-in user: "etf_income_snapshots_auth").
drop policy if exists "etf_income_snapshots_auth" on etf_income_snapshots;
drop policy if exists "etf_income_snapshots all (etf)" on etf_income_snapshots;
create policy "etf_income_snapshots all (etf)" on etf_income_snapshots
  for all to authenticated using (public.has_app_access('etf')) with check (public.has_app_access('etf'));
-- Supabase no longer grants Data API access to new public tables on its own.
grant select, insert, update, delete on public.etf_income_snapshots to authenticated;
grant all on public.etf_income_snapshots to service_role;

-- How much the whole portfolio actually swings, measured nightly from the price
-- history of what is held (see src/lib/portfolioVol.js). Single row. Feeds the
-- retirement planner's Monte Carlo volatility.
create table if not exists etf_portfolio_stats (
  id int primary key default 1 check (id = 1),
  annual_vol numeric not null,          -- annualized standard deviation, e.g. 0.087 = 8.7%
  months int not null,                  -- monthly returns the figure is based on
  window_start text,
  window_end text,
  coverage numeric,                     -- share of portfolio value that could be measured (0–1)
  worst_12m numeric,                    -- worst rolling 12-month return in the window
  details jsonb,
  updated_at timestamptz not null default now()
);
alter table etf_portfolio_stats enable row level security;
-- Gated by the app-access check (was open to every signed-in user: "etf_portfolio_stats_read").
drop policy if exists "etf_portfolio_stats_read" on etf_portfolio_stats;
drop policy if exists "etf_portfolio_stats select (etf)" on etf_portfolio_stats;
create policy "etf_portfolio_stats select (etf)" on etf_portfolio_stats
  for select to authenticated using (public.has_app_access('etf'));
-- Supabase no longer grants Data API access to new public tables on its own.
grant select on public.etf_portfolio_stats to authenticated;
grant all on public.etf_portfolio_stats to service_role;

-- Snapshots of a workplace defined-contribution pension (Bell Canada), read
-- once in a while from the plan's website (see src/lib/bellPension.js). One row
-- per snapshot date. types holds the contribution-type split, e.g.
-- [{ label, units, marketValue, opening, contributions, earnings }], where
-- opening + contributions + earnings = marketValue over the period that starts
-- at period_start. Feeds the retirement planner's Bell DC pension entry.
create table if not exists etf_pension_snapshots (
  id uuid primary key default gen_random_uuid(),
  plan text not null default 'BELL_DC',
  snapshot_date date not null,
  period_start date,
  fund_name text,
  total_value numeric not null,
  total_units numeric,
  types jsonb not null default '[]'::jsonb,
  source text,                       -- 'screenshot' | 'paste' | 'manual'
  created_at timestamptz not null default now(),
  unique (plan, snapshot_date)
);
alter table etf_pension_snapshots enable row level security;
-- Gated by the app-access check (was open to every signed-in user: "etf_pension_snapshots_auth").
drop policy if exists "etf_pension_snapshots_auth" on etf_pension_snapshots;
drop policy if exists "etf_pension_snapshots all (etf)" on etf_pension_snapshots;
create policy "etf_pension_snapshots all (etf)" on etf_pension_snapshots
  for all to authenticated using (public.has_app_access('etf')) with check (public.has_app_access('etf'));
-- Supabase no longer grants Data API access to new public tables on its own.
grant select, insert, update, delete on public.etf_pension_snapshots to authenticated;
grant all on public.etf_pension_snapshots to service_role;

-- Macro market-regime snapshot (yield curve, credit spreads, Sahm rule),
-- refreshed by the signal job. Single row.
create table if not exists etf_market_regime (
  id int primary key default 1 check (id = 1),
  level text not null,
  gauges jsonb,
  updated_at timestamptz not null default now()
);
alter table etf_market_regime enable row level security;
-- Gated by the app-access check (was open to every signed-in user: "etf_regime_read").
drop policy if exists "etf_regime_read" on etf_market_regime;
drop policy if exists "etf_market_regime select (etf)" on etf_market_regime;
create policy "etf_market_regime select (etf)" on etf_market_regime
  for select to authenticated using (public.has_app_access('etf'));

-- Starter watchlist of popular TSX ETFs (editable in the app).
insert into etf_watchlist (ticker) values
  ('XEQT.TO'), ('VEQT.TO'), ('XIC.TO'), ('VFV.TO'),
  ('ZSP.TO'), ('XIU.TO'), ('ZAG.TO'), ('VGRO.TO')
on conflict (ticker) do nothing;

-- Last year of daily closes with the 50- and 200-day averages, one row per ticker, written by the
-- signal job (scripts/run-signals.js) for the price chart under each holding. points =
-- { d: [dates], c: [closes], m50: [...], m200: [...] }. Kept out of etf_prices so the dashboard
-- does not load every chart; a chart is fetched only when a holding's details are opened.
create table if not exists etf_price_history (
  ticker text primary key,
  points jsonb not null,
  updated_at timestamptz not null default now()
);
alter table etf_price_history enable row level security;
drop policy if exists "etf_price_history select (etf)" on etf_price_history;
create policy "etf_price_history select (etf)" on etf_price_history
  for select to authenticated using (public.has_app_access('etf'));
grant select on public.etf_price_history to authenticated;
grant all on public.etf_price_history to service_role;

-- Target mix (percent of the account in each asset class) per account, set on the dashboard's
-- "Target mix" card. account is RRSP, TFSA, LIRA or NON_REG. See src/lib/assetMix.js.
create table if not exists etf_targets (
  account text primary key,
  stocks numeric not null default 0,
  bonds numeric not null default 0,
  cash numeric not null default 0,
  other numeric not null default 0,
  updated_at timestamptz not null default now()
);
alter table etf_targets enable row level security;
drop policy if exists "etf_targets all (etf)" on etf_targets;
create policy "etf_targets all (etf)" on etf_targets
  for all to authenticated using (public.has_app_access('etf')) with check (public.has_app_access('etf'));
grant select, insert, update, delete on public.etf_targets to authenticated;
grant all on public.etf_targets to service_role;

-- What a holding counts as in the target mix, when the automatic guess from its name is wrong:
-- STOCKS, BONDS, CASH, BALANCED (60/40), GROWTH (80/20), CONSERVATIVE (40/60) or OTHER. Null = automatic.
alter table etf_holdings add column if not exists asset_class text;
