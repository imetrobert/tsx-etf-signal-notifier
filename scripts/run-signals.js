// Daily TSX ETF signal engine.
// Fetches price history from Yahoo Finance, computes trend (50/200-day MA)
// and valuation-stretch indicators, writes a price snapshot and any fired
// signals to Supabase, and (when EmailJS is configured) emails alerts.
//
// Notification-only: this never places trades.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (required)
//      EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY,
//      EMAILJS_PRIVATE_KEY, NOTIFY_EMAIL (optional — email is skipped if absent)

import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { portfolioVolatility, volatilityItems } from '../src/lib/portfolioVol.js'
import { proxyFor } from '../src/lib/fundProxies.js'
import { STRETCH_PCT, sma, computeIndicators, settleRegime, lastFredValue, chartPoints } from '../src/lib/signalRules.js'
import { shouldRun } from '../src/lib/runWindow.js'
// Thresholds (STRETCH_PCT, STRETCH_EXIT_PCT, TREND_BAND_PCT) live in src/lib/signalRules.js.

// One run a day, in the evening (2026-12-30). The workflow starts on its hourly cron and on its 21:30 UTC cron, so the
// job decides which run does the work, from the cron string in the event payload (src/lib/runWindow.js). The decision
// needs one fact from the database — when the job last really ran — so it is made just below, once the client exists.
// A manual run from the Actions tab always does the work.
let event = null
try { if (process.env.GITHUB_EVENT_PATH) event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) } catch {}
let decision = null

// Fixed pool of diverse, liquid TSX ETFs the daily job scans in addition to
// holdings/watchlist. One showing a fresh golden-cross or dip signal gets
// auto-added to etf_watchlist (source 'AUTO', reason recorded) so it keeps
// being tracked from then on — no manual curation needed. Never shown to the
// user directly; it's just the pool candidates are drawn from.
const CANDIDATE_UNIVERSE = [
  // Broad market
  'XIC.TO', 'VCN.TO', 'ZCN.TO', 'VFV.TO', 'ZSP.TO', 'XUU.TO', 'VUN.TO',
  'XAW.TO', 'VXC.TO', 'XEF.TO', 'VIU.TO', 'XEC.TO',
  // Fixed income
  'XBB.TO', 'ZAG.TO', 'VAB.TO', 'XSB.TO', 'XSH.TO',
  // Sector
  'XFN.TO', 'ZEB.TO', 'XEG.TO', 'ZEO.TO', 'XIT.TO', 'ZQQ.TO', 'ZUT.TO',
  'XMA.TO', 'XGD.TO', 'XRE.TO', 'ZRE.TO', 'XHC.TO',
  // Dividend / factor
  'XDIV.TO', 'VDY.TO', 'ZDV.TO', 'XEI.TO', 'ZLB.TO', 'CDZ.TO',
  // Preferred shares
  'ZPR.TO', 'CPD.TO',
]

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

// Fail early, with the fix spelled out, if Supabase refuses the key.
{
  const r = await fetch(`${SUPABASE_URL}/rest/v1/`, { headers: { apikey: SUPABASE_SERVICE_ROLE_KEY } }).catch(() => null)
  if (r && (r.status === 401 || r.status === 403)) {
    console.error(
      '::error::Supabase rejected the secret key saved as SUPABASE_SERVICE_ROLE_KEY (it expired, was rotated or was deleted). To fix: ' +
        '1) Open https://supabase.com/dashboard/project/ipnajvgwtjrlecbqfwrh/settings/api-keys and create a new secret key (or copy the one made for this app). ' +
        '2) Open https://github.com/imetrobert/tsx-etf-signal-notifier/settings/secrets/actions, tap SUPABASE_SERVICE_ROLE_KEY, paste the new key, Update secret. ' +
        '3) Re-run the failed workflow from the Actions tab. 4) Delete the old key on the Supabase page.'
    )
    process.exit(1)
  }
}
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

// Which run does the work (2026-12-30). The last real check is the market regime row the job writes on every run that
// does the work, so a run GitHub never started leaves the answer "the evening run is still missing" and an hourly run
// catches up. Every decision is recorded as the row `_LAST_RUN` in etf_signal_state, so the app can say what happened
// and a skipped run is never invisible.
{
  const { data: regimeRow } = await db.from('etf_market_regime').select('updated_at').maybeSingle()
  decision = shouldRun(event, { lastCheckIso: regimeRow ? regimeRow.updated_at : null })
  const { error } = await db.from('etf_signal_state').upsert({
    ticker: '_LAST_RUN', last_state: `${decision.run ? 'ran' : 'skipped'}: ${decision.why}`, updated_at: new Date().toISOString(),
  })
  if (error) console.error(`could not record this run in etf_signal_state: ${error.message}`)
  if (!decision.run) {
    console.log(`Skipped: ${decision.why}. Nothing fetched; the evening run does the work.`)
    process.exit(0)
  }
  console.log(`Running: ${decision.why}.`)
}

// ---------- data fetch ----------

async function fetchHistory(ticker) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=10y&interval=1d`
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (etf-signal-notifier)' } })
  if (!res.ok) throw new Error(`Yahoo ${res.status} for ${ticker}`)
  const json = await res.json()
  const result = json?.chart?.result?.[0]
  if (!result) throw new Error(`No chart data for ${ticker}`)
  const ts = result.timestamp || []
  const closes = result.indicators?.quote?.[0]?.close || []
  // Adjusted for distributions, so a payout day isn't read as a price drop
  // when measuring volatility. Falls back to the plain close.
  const adjCloses = result.indicators?.adjclose?.[0]?.adjclose || []
  const series = []
  for (let i = 0; i < ts.length; i++) {
    if (closes[i] != null) series.push({ date: new Date(ts[i] * 1000), close: closes[i], adj: adjCloses[i] ?? closes[i] })
  }
  if (series.length < 210) throw new Error(`Insufficient history for ${ticker} (${series.length} days)`)
  return {
    series,
    currency: result.meta?.currency || 'CAD',
    // Yahoo's own name for the security — used when the holding has no nickname.
    name: result.meta?.longName || result.meta?.shortName || null,
  }
}

// ---------- naming ----------
// Codes like 0P0000768R.TO are unreadable in an alert, so every signal carries
// a human name: the nickname set on the holding, else Yahoo's fund name.

function displaySymbol(ticker) {
  return ticker.replace(/\.TO$/, '')
}

// "RBC Select Balanced (0P0000768R)" — or just the symbol when no name is known.
function assetLabel(ticker, name) {
  const sym = displaySymbol(ticker)
  return name && name !== sym ? `${name} (${sym})` : sym
}

// ---------- indicators ----------

// sma() and computeIndicators() are in src/lib/signalRules.js (tested by scripts/test-signal-rules.mjs).

// ---------- hold-time estimates ----------

// For dip buys: how long similar drawdowns from a running high took to fully
// recover, historically. Returns text or null when there aren't enough episodes.
function recoveryEstimate(series) {
  const closes = series.map(d => d.close)
  let runMax = closes[0]
  const dd = closes.map(c => { runMax = Math.max(runMax, c); return c / runMax - 1 })
  const currentDD = Math.abs(dd[dd.length - 1]) * 100
  const threshold = Math.max(5, Math.floor(currentDD / 5) * 5) / 100

  const durations = []
  let inEpisode = false, startIdx = 0
  for (let i = 0; i < dd.length; i++) {
    if (!inEpisode && dd[i] <= -threshold) { inEpisode = true; startIdx = i }
    else if (inEpisode && dd[i] >= 0) { durations.push(i - startIdx); inEpisode = false }
  }
  if (durations.length === 0) {
    return `No fully recovered dip of ${(threshold * 100).toFixed(0)}%+ in the last 10 years to compare against — treat the timeline as uncertain.`
  }
  durations.sort((a, b) => a - b)
  const median = durations[Math.floor(durations.length / 2)]
  const months = Math.max(1, Math.round(median / 21))
  return `Similar dips (${(threshold * 100).toFixed(0)}%+ below a recent high) fully recovered in a median of ~${months} month${months > 1 ? 's' : ''} across ${durations.length} past episode${durations.length > 1 ? 's' : ''} — expect roughly that holding window if you buy this dip.`
}

// For trims: how long stretches above the 200-day MA took to revert, historically.
function reversionEstimate(series) {
  const closes = series.map(d => d.close)
  const durations = []
  let inEpisode = false, startIdx = 0
  for (let i = 199; i < closes.length; i++) {
    const ma200 = sma(closes, 200, i)
    const above = closes[i] / ma200 - 1 >= STRETCH_PCT / 100
    const backAt = closes[i] <= ma200
    if (!inEpisode && above) { inEpisode = true; startIdx = i }
    else if (inEpisode && backAt) { durations.push(i - startIdx); inEpisode = false }
  }
  if (durations.length === 0) {
    return `This ETF has rarely been this far above its 200-day average in the last 10 years — no historical reversion pattern to lean on.`
  }
  durations.sort((a, b) => a - b)
  const median = durations[Math.floor(durations.length / 2)]
  const weeks = Math.max(1, Math.round(median / 5))
  return `Past stretches of ${STRETCH_PCT}%+ above the 200-day average took a median of ~${weeks} week${weeks > 1 ? 's' : ''} to revert to that average (${durations.length} episode${durations.length > 1 ? 's' : ''}) — no urgency, but upside has historically been limited from here.`
}

// ---------- signal evaluation ----------

function evaluate(ticker, label, ind, lastState, series) {
  const stateKey = `${ind.trend}|${ind.stretch}`
  if (lastState == null) return { stateKey, signal: null } // first run: baseline only
  if (stateKey === lastState) return { stateKey, signal: null }

  const [prevTrend, prevStretch] = lastState.split('|')
  const triggers = []
  if (ind.trend === 'GOLDEN' && prevTrend === 'DEATH') {
    triggers.push({ dir: 'BUY', text: `the 50-day moving average crossed above the 200-day (golden cross) — a long-term trend turning positive` })
  }
  if (ind.trend === 'DEATH' && prevTrend === 'GOLDEN') {
    triggers.push({ dir: 'SELL', text: `the 50-day moving average crossed below the 200-day (death cross) — the long-term trend has turned negative` })
  }
  if (ind.stretch === 'LOW' && prevStretch !== 'LOW') {
    triggers.push({ dir: 'BUY', text: `price is ${Math.abs(ind.pctVsMa200).toFixed(1)}% below its 200-day average — a meaningful dip for a long-horizon buyer` })
  }
  if (ind.stretch === 'HIGH' && prevStretch !== 'HIGH') {
    triggers.push({ dir: 'SELL', text: `price is ${ind.pctVsMa200.toFixed(1)}% above its 200-day average — stretched, consider trimming` })
  }
  if (triggers.length === 0) return { stateKey, signal: null } // e.g. stretch relaxed back to NONE

  const dirs = new Set(triggers.map(t => t.dir))
  if (dirs.size > 1) {
    console.log(`  ${ticker}: mixed triggers (${triggers.map(t => t.dir).join('/')}) — skipping alert`)
    return { stateKey, signal: null }
  }
  const dir = triggers[0].dir
  const reasons = `Signal for ${label}: ` + triggers.map(t => t.text).join('; ') + '.'
  const est = dir === 'BUY' ? recoveryEstimate(series) : reversionEstimate(series)
  return { stateKey, signal: { dir, reasons, est } }
}

// ---------- account-aware advice ----------
// The user's TFSA and RRSP are maxed out (no new contribution room), so any
// buy inside a registered account requires selling something there first.

const ACCOUNT_LABEL = { RRSP: 'RRSP', TFSA: 'TFSA', NON_REG: 'non-registered account', LIRA: 'locked-in RRSP' }

function accountAdvice(dir, accounts) {
  const held = [...new Set(accounts)]
  const heldText = held.length
    ? `You hold this ETF in your ${held.map(a => ACCOUNT_LABEL[a] || a).join(' and ')}.`
    : `You don't currently hold this ETF (watchlist signal).`

  if (dir === 'BUY') {
    let advice = `${heldText} Your TFSA and RRSP are maxed out — no new contribution room. ` +
      `To act on this buy inside a registered account, sell an existing TFSA/RRSP holding first ` +
      `(swaps inside a registered account have no tax impact), ideally one with a weaker outlook. ` +
      `Buying without selling means using your non-registered account, where dividends and future gains are taxable.`
    if (held.includes('LIRA')) {
      advice += ` The locked-in RRSP can never accept new money — a buy there can only be funded by selling another holding inside the LIRA.`
    }
    return advice
  }

  // SELL / trim: what selling means in each account where it's held.
  const parts = [heldText]
  if (held.includes('TFSA')) {
    parts.push(`TFSA: selling is tax-free — keep the cash inside the TFSA to redeploy on the next BUY signal ` +
      `(withdrawing it only restores contribution room next calendar year, and you can't re-contribute since you're maxed).`)
  }
  if (held.includes('RRSP')) {
    parts.push(`RRSP: selling has no immediate tax hit, but keep the proceeds inside the account — ` +
      `withdrawals are taxed as income and the contribution room is lost for good.`)
  }
  if (held.includes('LIRA')) {
    parts.push(`Locked-in RRSP: selling is tax-deferred with no immediate hit, and the cash is locked ` +
      `inside the account until retirement anyway — it becomes dry powder for the next BUY signal there.`)
  }
  if (held.includes('NON_REG')) {
    parts.push(`Non-registered: selling can realize capital gains tax — weigh the tax cost against the trim benefit.`)
  }
  if (!held.length) {
    parts.push(`No position to trim — no action needed.`)
  } else {
    parts.push(`Since your registered accounts are maxed, cash raised inside the TFSA/RRSP is your only way to fund future registered buys — a trim here creates that dry powder.`)
  }
  return parts.join(' ')
}

// ---------- market regime (macro layer) ----------
// Three free official gauges; each failure degrades gracefully to "unavailable".

async function fetchMarketRegime() {
  const gauges = []
  let flags = 0

  // 1. Canada yield curve: 10y minus 2y benchmark yields (Bank of Canada Valet API)
  try {
    const r = await fetch('https://www.bankofcanada.ca/valet/observations/BD.CDN.2YR.DQ.YLD,BD.CDN.10YR.DQ.YLD/json?recent=10')
    const j = await r.json()
    const obs = (j.observations || []).filter(o => o['BD.CDN.2YR.DQ.YLD']?.v && o['BD.CDN.10YR.DQ.YLD']?.v)
    const last = obs[obs.length - 1]
    const spread = parseFloat(last['BD.CDN.10YR.DQ.YLD'].v) - parseFloat(last['BD.CDN.2YR.DQ.YLD'].v)
    if (!Number.isFinite(spread)) throw new Error('no usable yields in the Bank of Canada answer')
    const inverted = spread < 0
    if (inverted) flags++
    gauges.push({
      name: 'Canada yield curve (10y−2y)',
      value: `${spread >= 0 ? '+' : ''}${spread.toFixed(2)} pts`,
      status: inverted ? 'INVERTED — has historically led recessions by 6–18 months' : 'normal shape',
      warn: inverted,
    })
  } catch (e) {
    gauges.push({ name: 'Canada yield curve (10y−2y)', value: 'unavailable', status: e.message, warn: false })
  }

  // 2. US high-yield credit spreads (FRED BAMLH0A0HYM2): stress when high or widening fast
  try {
    const csv = await (await fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2')).text()
    const latest = lastFredValue(csv)
    const threeMonthsAgo = lastFredValue(csv, 63)
    const elevated = latest >= 5
    const widening = latest - threeMonthsAgo >= 0.75
    if (elevated || widening) flags++
    gauges.push({
      name: 'US high-yield credit spreads',
      value: `${latest.toFixed(2)}%`,
      status: elevated ? 'ELEVATED — credit markets pricing meaningful stress'
        : widening ? `WIDENING fast (+${(latest - threeMonthsAgo).toFixed(2)} pts in ~3 months) — early risk-off tell`
        : 'calm',
      warn: elevated || widening,
    })
  } catch (e) {
    gauges.push({ name: 'US high-yield credit spreads', value: 'unavailable', status: e.message, warn: false })
  }

  // 3. Sahm Rule recession indicator (FRED SAHMREALTIME): triggered at >= 0.50
  try {
    const csv = await (await fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id=SAHMREALTIME')).text()
    const latest = lastFredValue(csv)
    const triggered = latest >= 0.5
    if (triggered) flags++
    gauges.push({
      name: 'Sahm Rule (US recession indicator)',
      value: latest.toFixed(2),
      status: triggered ? 'TRIGGERED — historically a reliable recession start marker' : 'not triggered',
      warn: triggered,
    })
  } catch (e) {
    gauges.push({ name: 'Sahm Rule (US recession indicator)', value: 'unavailable', status: e.message, warn: false })
  }

  return { flags, gauges }
}

function regimeNote(dir, level) {
  if (level === 'CAUTION') {
    return dir === 'BUY'
      ? 'Macro regime is CAUTION — dips can deepen in this environment; consider staging in rather than buying all at once.'
      : 'Macro regime is CAUTION — adds conviction to trimming.'
  }
  if (level === 'WATCH') {
    return dir === 'BUY'
      ? 'Macro regime is WATCH — one caution gauge is flashing; a somewhat riskier backdrop for dip-buying.'
      : 'Macro regime is WATCH — mildly supportive of trimming.'
  }
  return dir === 'BUY'
    ? 'Macro regime is NORMAL — supportive backdrop for buying this dip.'
    : 'Macro regime is NORMAL — no macro urgency behind this trim signal.'
}

function regimeHtml(regime) {
  const rows = regime.gauges.map(g =>
    `<li><strong>${g.name}</strong>: ${g.value} — ${g.warn ? '<span style="color:#b5502f">' + g.status + '</span>' : g.status}</li>`
  ).join('')
  return `<div style="margin-top:16px;padding-top:10px;border-top:1px solid #ddd">
    <strong>Market regime: ${regime.level}</strong>
    <ul style="margin:6px 0 0 18px;padding:0">${rows}</ul>
  </div>`
}

// ---------- email ----------

// Names come from user-entered nicknames and Yahoo, so escape before embedding.
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

async function sendEmail(signals, regime, regimeChange) {
  const { EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY, EMAILJS_PRIVATE_KEY, NOTIFY_EMAIL } = process.env
  if (!EMAILJS_SERVICE_ID || !EMAILJS_TEMPLATE_ID || !EMAILJS_PUBLIC_KEY || !EMAILJS_PRIVATE_KEY || !NOTIFY_EMAIL) {
    console.log('EmailJS not configured — skipping email (signals are still logged in the app).')
    return
  }
  const buys = signals.filter(s => s.dir === 'BUY').length
  const sells = signals.length - buys
  const parts = []
  if (buys) parts.push(`${buys} BUY`)
  if (sells) parts.push(`${sells} SELL/TRIM`)
  if (regimeChange) parts.push(`market regime now ${regimeChange.to}`)
  // Name the assets in the subject when there are only one or two, so the alert
  // is identifiable from a phone notification without opening it.
  const named = signals.slice(0, 2).map(s => s.name || displaySymbol(s.ticker))
  const subjectNames = signals.length && signals.length <= 2 ? ` — ${named.join(', ')}` : ''
  const subject = `ETF Signals: ${parts.join(', ')}${subjectNames}`

  const regimeChangeBlock = regimeChange
    ? `<div style="margin-bottom:18px">
        <strong>Market regime changed: ${regimeChange.from} → ${regimeChange.to}</strong><br/>
        The macro backdrop shifted (details below). ${regimeChange.to === 'NORMAL'
          ? 'Conditions have normalized.'
          : 'No action required — but treat new BUY-dip signals with extra care and SELL/trim signals with extra weight while this persists.'}
      </div>`
    : ''

  const content = regimeChangeBlock + signals.map(s =>
    `<div style="margin-bottom:18px">
      <strong>${esc(s.name || displaySymbol(s.ticker))} — ${s.dir === 'BUY' ? 'BUY' : 'SELL / TRIM'}</strong>
      (${s.price.toFixed(2)} ${s.currency || 'CAD'})<br/>
      ${s.name ? `<span style="color:#888;font-size:12px">${esc(s.ticker)}</span><br/>` : ''}
      ${esc(s.reasons)}<br/>
      <em>${s.est}</em><br/>
      ${s.advice ? `<span style="color:#2b4a4d">${s.advice}</span><br/>` : ''}
      <span style="color:#555">${regimeNote(s.dir, regime.level)}</span>
    </div>`
  ).join('') + regimeHtml(regime)
    + `<p style="color:#888;font-size:12px;margin-top:14px">Notification only — no trades are ever placed. Details: https://invest.imetrobert.com/</p>`

  const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      service_id: EMAILJS_SERVICE_ID,
      template_id: EMAILJS_TEMPLATE_ID,
      user_id: EMAILJS_PUBLIC_KEY,
      accessToken: EMAILJS_PRIVATE_KEY,
      template_params: { subject, content, to_email: NOTIFY_EMAIL },
    }),
  })
  if (!res.ok) throw new Error(`EmailJS ${res.status}: ${await res.text()}`)
  console.log(`Email sent: ${subject}`)
}

// ---------- main ----------

async function main() {
  const [holdings, watchlist, states] = await Promise.all([
    // shares is needed to weight each holding in the portfolio-volatility measure below.
    db.from('etf_holdings').select('ticker, account, institution, fund_name, shares'),
    db.from('etf_watchlist').select('ticker'),
    db.from('etf_signal_state').select('*'),
  ])
  for (const r of [holdings, watchlist, states]) if (r.error) throw new Error(r.error.message)

  const heldTickers = new Set(holdings.data.map(r => r.ticker))
  const heldOrWatchedTickers = new Set([...holdings.data, ...watchlist.data].map(r => r.ticker))
  // Scan the candidate universe too, minus anything already tracked, so a
  // fresh setup on one of them gets auto-added to the watchlist below.
  const tickers = [...new Set([...heldOrWatchedTickers, ...CANDIDATE_UNIVERSE])]
  const accountsByTicker = {}
  const nicknameByTicker = {}
  const institutionsByTicker = {}
  for (const r of holdings.data) {
    ;(accountsByTicker[r.ticker] ??= []).push(r.account || 'NON_REG')
    if (r.fund_name) nicknameByTicker[r.ticker] ??= r.fund_name
    const insts = (institutionsByTicker[r.ticker] ??= new Set())
    insts.add(r.institution || 'WEALTHSIMPLE')
  }
  const lastStates = Object.fromEntries(states.data.map(r => [r.ticker, r.last_state]))
  console.log(`Evaluating ${tickers.length} tickers: ${tickers.join(', ')}`)

  const priorRegime = lastStates['_MARKET_REGIME'] ?? null
  const measuredRegime = await fetchMarketRegime()
  const settled = settleRegime(measuredRegime.gauges, priorRegime)
  const regime = { ...measuredRegime, level: settled.level, flags: settled.flags }
  if (settled.partial) console.log('Market regime: a gauge was unavailable — missing data never lowers the level, so no false "regime changed" alert.')
  console.log(`Market regime: ${regime.level} (${regime.flags} caution flag(s))`)
  for (const g of regime.gauges) console.log(`  ${g.name}: ${g.value} — ${g.status}`)

  const regimeChange = priorRegime && priorRegime !== regime.level
    ? { from: priorRegime, to: regime.level }
    : null
  const { error: rStateErr } = await db.from('etf_signal_state').upsert({
    ticker: '_MARKET_REGIME', last_state: regime.level, updated_at: new Date().toISOString(),
  })
  if (rStateErr) console.error(`regime state save failed: ${rStateErr.message}`)
  const { error: rErr } = await db.from('etf_market_regime').upsert({
    id: 1, level: regime.level, gauges: regime.gauges, updated_at: new Date().toISOString(),
  })
  if (rErr) console.error(`regime save failed (run supabase/schema.sql to add the table): ${rErr.message}`)

  const fired = []
  const failures = []
  const heldSeries = {} // price history of what is actually held, for the volatility measure

  for (const ticker of tickers) {
    try {
      const { series, currency, name: yahooName } = await fetchHistory(ticker)
      // Keep it now: nothing later in this ticker's turn should be able to drop it from the volatility measure.
      if (heldTickers.has(ticker)) heldSeries[ticker] = series
      const name = nicknameByTicker[ticker] || yahooName || null

      // Backfill a missing holding nickname from Yahoo's own name for the
      // security — covers tickers added manually without typing a name in.
      if (yahooName && heldTickers.has(ticker)) {
        const { error: nameErr } = await db.from('etf_holdings')
          .update({ fund_name: yahooName, updated_at: new Date().toISOString() })
          .eq('ticker', ticker)
          .is('fund_name', null)
        if (nameErr) console.warn(`  fund_name backfill failed for ${ticker}: ${nameErr.message}`)
      }

      const ind = computeIndicators(series, lastStates[ticker] ?? null)
      const { stateKey, signal: rawSignal } = evaluate(ticker, assetLabel(ticker, name), ind, lastStates[ticker] ?? null, series)
      // A SELL/trim alert is meaningless for something not actually owned —
      // watchlist and auto-scanned candidates only ever get BUY alerts.
      // State is still tracked either way so the next real change is caught.
      const signal = (rawSignal?.dir === 'SELL' && !heldTickers.has(ticker)) ? null : rawSignal

      const { error: pErr } = await db.from('etf_prices').upsert({
        ticker,
        price: ind.price,
        currency,
        price_date: ind.priceDate.toISOString().slice(0, 10),
        ma50: ind.ma50,
        ma200: ind.ma200,
        pct_vs_ma200: ind.pctVsMa200,
        updated_at: new Date().toISOString(),
      })
      if (pErr) throw new Error(pErr.message)

      // One year of closes and averages for the chart under each holding (never fails the run).
      const { error: hErr } = await db.from('etf_price_history').upsert({
        ticker, points: chartPoints(series), updated_at: new Date().toISOString(),
      })
      if (hErr) console.warn(`  chart history save failed for ${ticker} (run supabase/schema.sql): ${hErr.message}`)

      const { error: sErr } = await db.from('etf_signal_state').upsert({
        ticker, last_state: stateKey, updated_at: new Date().toISOString(),
      })
      if (sErr) throw new Error(sErr.message)

      console.log(`  ${assetLabel(ticker, name)}: ${ind.price.toFixed(2)} ${currency}, MA50 ${ind.ma50.toFixed(2)}, MA200 ${ind.ma200.toFixed(2)} (${ind.pctVsMa200 >= 0 ? '+' : ''}${ind.pctVsMa200.toFixed(1)}%), state ${stateKey}${signal ? ` → ${signal.dir}` : ''}`)

      if (signal) {
        const advice = accountAdvice(signal.dir, accountsByTicker[ticker] || [])
        const institutions = [...(institutionsByTicker[ticker] || [])].join(',') || null
        const row = {
          ticker, signal: signal.dir, reasons: signal.reasons,
          est_recovery_text: signal.est, account_advice: advice, price: ind.price,
        }
        // Try with both optional columns, then drop whichever the DB doesn't have yet
        // (installs that haven't re-run supabase/schema.sql) and retry.
        let { error } = await db.from('etf_signals').insert({ ...row, asset_name: name, institutions })
        if (error?.message?.includes('asset_name')) {
          console.warn('  etf_signals.asset_name missing (re-run supabase/schema.sql) — saving without the name')
          ;({ error } = await db.from('etf_signals').insert({ ...row, institutions }))
        }
        if (error?.message?.includes('institutions')) {
          console.warn('  etf_signals.institutions missing (re-run supabase/schema.sql) — saving without it')
          ;({ error } = await db.from('etf_signals').insert(row))
        }
        if (error) throw new Error(error.message)
        fired.push({ ticker, name, dir: signal.dir, reasons: signal.reasons, est: signal.est, advice, price: ind.price, currency })

        // Candidate-universe ticker with a fresh setup, not already tracked —
        // start watching it from here on, recording why.
        if (!heldOrWatchedTickers.has(ticker)) {
          const { error: wErr } = await db.from('etf_watchlist')
            .upsert({ ticker, source: 'AUTO', auto_reason: signal.reasons }, { onConflict: 'ticker' })
          if (wErr) console.error(`  auto-watchlist add failed for ${ticker}: ${wErr.message}`)
          else console.log(`  ${ticker}: auto-added to watchlist (${signal.dir} signal)`)
        }
      }
      await new Promise(r => setTimeout(r, 400)) // be polite to Yahoo
    } catch (e) {
      failures.push(`${ticker}: ${e.message}`)
      console.error(`  ${ticker} FAILED: ${e.message}`)
    }
  }

  // How much the portfolio actually swings, for the retirement planner's Monte
  // Carlo. Never allowed to break the signal run.
  try {
    const { data: priceRows, error: prErr } = await db.from('etf_prices').select('ticker, price')
    if (prErr) throw new Error(prErr.message)
    // Values are in each security's own currency (not FX-converted); US-listed
    // holdings are a small share, so the weights are close enough for this.
    const { items, problems } = volatilityItems(holdings.data, priceRows, heldSeries)
    problems.forEach(p => console.error(`portfolio volatility input problem: ${p}`))
    // A fund with no history of its own is measured through an index ETF with the same mandate
    // (see src/lib/fundProxies.js). Funds that have their own history are never touched by this.
    const proxySeries = {}
    const unproxied = []
    for (const item of items) {
      if (item.series && item.series.length) continue
      const pick = proxyFor({ ticker: item.ticker, name: item.name })
      const label = item.name || item.ticker
      if (!pick) { unproxied.push(label); continue }
      if (!pick.proxy) { unproxied.push(`${label} (${pick.why})`); continue }
      try {
        if (!proxySeries[pick.proxy]) proxySeries[pick.proxy] = heldSeries[pick.proxy] || (await fetchHistory(pick.proxy)).series
        item.series = proxySeries[pick.proxy]
        item.proxy = pick.proxy
        item.proxyWhy = pick.why
      } catch (e) {
        unproxied.push(`${label} (stand-in ${pick.proxy} unavailable: ${e.message})`)
      }
    }
    const vol = portfolioVolatility(items)
    if (vol) {
      const { error: vErr } = await db.from('etf_portfolio_stats').upsert({
        id: 1,
        annual_vol: Math.round(vol.annualVol * 10000) / 10000,
        months: vol.months,
        window_start: vol.windowStart,
        window_end: vol.windowEnd,
        coverage: Math.round(vol.coverage * 1000) / 1000,
        worst_12m: vol.worst12m == null ? null : Math.round(vol.worst12m * 10000) / 10000,
        details: {
          covered: vol.covered, uncovered: vol.uncovered, perHolding: vol.perHolding, history: vol.history,
          ownCoverage: Math.round(vol.ownCoverage * 1000) / 1000, proxied: vol.proxied, unproxied,
        },
        updated_at: new Date().toISOString(),
      })
      if (vErr) console.error(`portfolio volatility save failed (run supabase/schema.sql to add the table): ${vErr.message}`)
      else {
        const own = Math.round(vol.ownCoverage * 100), viaEtf = Math.round((vol.coverage - vol.ownCoverage) * 100)
        console.log(`Portfolio volatility: ${(vol.annualVol * 100).toFixed(1)}% a year over ${vol.months} months, ${Math.round(vol.coverage * 100)}% of value measured (${own}% their own history${viaEtf ? ` + ${viaEtf}% through stand-in ETFs: ${[...new Set(vol.proxied.map(p => p.proxy))].join(', ')}` : ''})${unproxied.length ? `; not measured: ${unproxied.join('; ')}` : ''}`)
      }
    } else {
      const withHistory = items.filter(i => i.series && i.series.length).length
      console.log(`Portfolio volatility: could not be measured — ${withHistory} of ${items.length} holdings had usable price history${problems.length ? ' (' + problems.join('; ') + ')' : ''}.`)
    }
  } catch (e) {
    console.error(`portfolio volatility skipped: ${e.message}`)
  }

  if (process.env.TEST_EMAIL === 'true' && fired.length === 0) {
    console.log('TEST_EMAIL requested — sending a sample alert.')
    fired.push({
      ticker: 'TEST.TO', name: 'Test Fund', dir: 'BUY', price: 12.34,
      reasons: 'Signal for Test Fund (TEST): this is a test alert to confirm email delivery works. No real signal fired.',
      est: 'If you can read this, notifications are configured correctly.',
    })
  }

  const { data: settingsRow } = await db.from('etf_settings').select('email_alerts_enabled').eq('id', 1).maybeSingle()
  const emailAlertsEnabled = settingsRow ? settingsRow.email_alerts_enabled !== false : true

  if (fired.length || regimeChange) {
    if (emailAlertsEnabled) await sendEmail(fired, regime, regimeChange)
    else console.log(`Email alerts are turned off in Settings — ${fired.length} signal(s) recorded and market regime updated, but no email was sent.`)
  } else console.log('No new signals today.')

  if (failures.length === tickers.length && tickers.length > 0) {
    throw new Error('Every ticker failed — check Yahoo availability or ticker symbols.')
  }
  if (failures.length) console.warn(`Completed with ${failures.length} failure(s).`)
  // The market regime row already says when the job last ran; this says which run it was, for the dashboard and for
  // anyone reading the table later.
  const { error: lastRunErr } = await db.from('etf_signal_state').upsert({
    ticker: '_LAST_RUN', last_state: `ran: ${decision.why}`, updated_at: new Date().toISOString(),
  })
  if (lastRunErr) console.warn(`could not record this run in etf_signal_state: ${lastRunErr.message}`)
}

main().catch(e => { console.error(e); process.exit(1) })
