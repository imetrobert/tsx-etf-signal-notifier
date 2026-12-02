// Target mix and rebalancing hints (2026-12-02). Pure functions, tested by scripts/test-insights.mjs.
// Each holding is split into stocks / bonds / cash / other, guessed from its ticker or name; a holding's
// asset_class (set under Details on the dashboard) overrides the guess.

export const CLASSES = ['stocks', 'bonds', 'cash', 'other']
export const CLASS_LABEL = { stocks: 'Stocks', bonds: 'Bonds', cash: 'Cash', other: 'Other' }

// Choices for the per-holding override, and how each one splits.
export const ASSET_CLASS_CHOICES = {
  STOCKS: { label: 'Stocks', mix: { stocks: 1 } },
  BONDS: { label: 'Bonds', mix: { bonds: 1 } },
  CASH: { label: 'Cash / savings', mix: { cash: 1 } },
  GROWTH: { label: 'Growth (80% stocks, 20% bonds)', mix: { stocks: 0.8, bonds: 0.2 } },
  BALANCED: { label: 'Balanced (60% stocks, 40% bonds)', mix: { stocks: 0.6, bonds: 0.4 } },
  CONSERVATIVE: { label: 'Conservative (40% stocks, 60% bonds)', mix: { stocks: 0.4, bonds: 0.6 } },
  OTHER: { label: 'Other (gold, real estate…)', mix: { other: 1 } },
}

// Well-known Canadian ETFs. Anything not listed is guessed from its name, then defaults to stocks.
const TICKERS = {
  XBB: 'BONDS', ZAG: 'BONDS', VAB: 'BONDS', XSB: 'BONDS', XSH: 'BONDS', ZFL: 'BONDS', XGB: 'BONDS', ZST: 'CASH',
  CASH: 'CASH', HISA: 'CASH', PSA: 'CASH', CSAV: 'CASH', ZMMK: 'CASH', CMR: 'CASH',
  XEQT: 'STOCKS', VEQT: 'STOCKS', ZEQT: 'STOCKS', HEQT: 'STOCKS',
  XGRO: 'GROWTH', VGRO: 'GROWTH', ZGRO: 'GROWTH',
  XBAL: 'BALANCED', VBAL: 'BALANCED', ZBAL: 'BALANCED',
  XCNS: 'CONSERVATIVE', VCNS: 'CONSERVATIVE', ZCON: 'CONSERVATIVE', XINC: 'CONSERVATIVE', VCIP: 'CONSERVATIVE',
  XGD: 'OTHER', CGL: 'OTHER', XRE: 'OTHER', ZRE: 'OTHER', ZPR: 'OTHER', CPD: 'OTHER',
}
const NAME_RULES = [
  [/\b(SAVINGS|HIGH INTEREST|MONEY MARKET|CASH)\b/, 'CASH'],
  [/\b(BOND|FIXED INCOME|INCOME FUND|MORTGAGE|SHORT TERM)\b/, 'BONDS'],
  [/\b(CONSERVATIVE)\b/, 'CONSERVATIVE'],
  [/\b(GROWTH PORTFOLIO|GROWTH ETF PORTFOLIO)\b/, 'GROWTH'],
  [/\b(BALANCED|ASSET ALLOCATION|MONTHLY INCOME|TARGET DATE)\b/, 'BALANCED'],
  [/\b(GOLD|PRECIOUS|REAL ESTATE|REIT|PREFERRED)\b/, 'OTHER'],
]

export function assetClassOf(h) {
  if (h.asset_class && ASSET_CLASS_CHOICES[h.asset_class]) return { code: h.asset_class, auto: false }
  const sym = String(h.ticker || '').replace(/\.[A-Z]+$/, '').toUpperCase()
  if (TICKERS[sym]) return { code: TICKERS[sym], auto: true }
  const name = String(h.fund_name || '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ')
  for (const [re, code] of NAME_RULES) if (re.test(name)) return { code, auto: true }
  return { code: 'STOCKS', auto: true }
}

// rows: [{ account, value, ...holding }] with values in CAD. Returns { total, pct: { stocks, ... } } (0-100).
export function currentMix(rows) {
  const amt = { stocks: 0, bonds: 0, cash: 0, other: 0 }
  let total = 0
  for (const r of rows) {
    if (!(r.value > 0)) continue
    total += r.value
    const mix = ASSET_CLASS_CHOICES[assetClassOf(r).code].mix
    for (const k of CLASSES) amt[k] += r.value * (mix[k] || 0)
  }
  const pct = Object.fromEntries(CLASSES.map(k => [k, total ? (amt[k] / total) * 100 : 0]))
  return { total, pct, amt }
}

const ACCOUNT_NOTE = {
  RRSP: 'Swapping inside the RRSP has no tax cost.',
  TFSA: 'Swapping inside the TFSA has no tax cost.',
  LIRA: 'Swapping inside the locked-in account has no tax cost.',
  NON_REG: 'In a non-registered account, selling can trigger capital-gains tax: rebalance with new money or dividends where you can.',
}

// Hints when a class is more than `band` percentage points off target. Target values are percents.
export function rebalanceHints(mix, target, account, band = 5) {
  if (!target || !mix.total) return []
  const sum = CLASSES.reduce((s, k) => s + (Number(target[k]) || 0), 0)
  if (Math.abs(sum - 100) > 0.5) return [`The target adds up to ${Math.round(sum)}%, not 100%: adjust it to see hints.`]
  const off = CLASSES.map(k => ({ k, diff: mix.pct[k] - (Number(target[k]) || 0) })).filter(o => Math.abs(o.diff) > band)
  if (!off.length) return []
  const over = off.filter(o => o.diff > 0).sort((a, b) => b.diff - a.diff)
  const under = off.filter(o => o.diff < 0).sort((a, b) => a.diff - b.diff)
  const money = v => '$' + Math.round(v).toLocaleString('en-CA')
  const lines = []
  if (over.length && under.length) {
    const amount = Math.min(over[0].diff, -under[0].diff) / 100 * mix.total
    lines.push(`Move about ${money(amount)} from ${CLASS_LABEL[over[0].k].toLowerCase()} to ${CLASS_LABEL[under[0].k].toLowerCase()} to get back near your target.`)
  } else {
    for (const o of off) lines.push(`${CLASS_LABEL[o.k]} is ${Math.abs(o.diff).toFixed(0)} points ${o.diff > 0 ? 'above' : 'below'} target.`)
  }
  if (ACCOUNT_NOTE[account]) lines.push(ACCOUNT_NOTE[account])
  return lines
}
