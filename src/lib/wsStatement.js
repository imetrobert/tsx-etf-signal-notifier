// Reads a Wealthsimple monthly statement PDF (one account per statement) into the
// same account/position shape the holdings export gives, so the Import page can
// review it. The PDF is read on this device by pdf.js; nothing is uploaded.
//
// The part used is "Portfolio Assets":
//   Canadian Equities and Alternatives                       ← section heading
//   Fortis Inc. FTS 1.0673 1.0673 0.0000 $81.38 CAD $86.86 CAD $77.04 CAD
//   └── name ──┘ sym  total  segreg. on loan  price      mkt value    book cost
//   Global X Nasdaq-100 Index Corporate HXQ 124.3021 ... ← a long name wraps:
//   Class ETF CAD CAD CAD                                  the rest of it (and sometimes the CAD/USD words) sit on the next line
//   US Equities and Alternatives
//   Take-Two Interactive Software Inc. TTWO 1.0000 1.0000 0.0000 $190.00 USD ...
// The statement has no exchange, so Canadian-section symbols get ".TO" (existing
// holdings on another exchange are matched by their symbol in the Import page).

import { accountTypeFor } from './holdingsExport.js'

const toNum = s => Number(String(s).replace(/,/g, ''))
const round2 = n => Math.round(n * 100) / 100

const ROW = /^(.+?)\s+([A-Z][A-Z0-9.\-]{0,9})\s+(\d[\d,]*\.\d+)\s+\d[\d,]*\.\d+\s+\d[\d,]*\.\d+\s+(.*\$.*)$/
const MONEY = /\$\s*([\d,]+(?:\.\d+)?)/g
const SECTION = /Equities and Alternatives$|^(Fixed Income|Mutual Funds|Options|Crypto|Cash)\b/i
const STOP = /^\*?\s*Book Cost\s*-|^Stock Lending|^CAD Activity|^USD Activity/i
const UNTRACKED = /RESP|RDSP|FHSA|CRYPTO|EDUCATION|DISABILITY/i

export function isWealthsimpleStatement(lines) {
  const text = lines.join('\n')
  return /Wealthsimple Investments Inc/i.test(text) && /^Portfolio Assets$/im.test(text)
}

export function parseWealthsimpleLines(lines) {
  const warnings = []
  let statementDate = null
  let accountNumber = ''
  let accountLabel = ''
  const positions = []
  let inAssets = false
  let currency = 'CAD'
  let section = ''
  let last = null

  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim()
    if (!line) continue

    const period = line.match(/^(\S+)\s+.+?\s+(\d{4}-\d{2}-\d{2})\s*-\s*(\d{4}-\d{2}-\d{2})$/)
    if (period && !statementDate) { accountNumber = period[1]; statementDate = period[3]; continue }
    if (!statementDate) {
      const d = line.match(/(\d{4}-\d{2}-\d{2})\s*-\s*(\d{4}-\d{2}-\d{2})/)
      if (d) statementDate = d[2]
    }
    const title = line.match(/Order Execution Only (.+?) Account/i)
    if (title && !accountLabel) accountLabel = title[1]

    if (/^Portfolio Assets$/i.test(line)) { inAssets = true; continue }
    if (!inAssets) continue
    if (STOP.test(line)) break
    if (/Symbol/.test(line) && /Quantity/.test(line)) continue // the table header repeats on each page
    if (/^(Total Quantity|Segregated|Quantity on|Market|Book|Cost|Loan|Value|Price)/i.test(line) && !/\d/.test(line)) continue

    if (SECTION.test(line) && !/\d/.test(line)) {
      section = line
      currency = /^US\b/i.test(line) ? 'USD' : 'CAD'
      last = null
      continue
    }

    const m = line.match(ROW)
    if (m) {
      const money = [...m[4].matchAll(MONEY)].map(x => toNum(x[1]))
      if (money.length < 3) { warnings.push(`Couldn't read the amounts on the "${m[1]}" line.`); last = null; continue }
      const [price, value, cost] = money
      const inline = m[4].match(/\b(CAD|USD)\b/g)
      const cur = inline && inline.length >= 3 ? inline[1] : currency
      const sym = m[2].replace(/\./g, '-')
      last = {
        name: m[1].trim(),
        quantity: toNum(m[3]),
        unitPrice: price,
        marketValue: round2(value),
        ticker: cur === 'USD' ? sym : `${sym}.TO`,
        symbol: sym,
        currency: cur,
        cost: round2(cost),
        ...(cur === 'CAD' ? { costCad: round2(cost) } : {}),
      }
      last.nickname = last.name
      positions.push(last)
      continue
    }

    // The rest of a wrapped name, and/or the currency words that wrapped with it.
    if (last && !/\d/.test(line)) {
      const words = line.split(' ')
      const cur = words.filter(w => w === 'CAD' || w === 'USD')
      const rest = words.filter(w => w !== 'CAD' && w !== 'USD').join(' ')
      if (rest) { last.name = `${last.name} ${rest}`; last.nickname = last.name }
      if (cur.length >= 2 && cur[1] !== last.currency) {
        last.currency = cur[1]
        last.ticker = cur[1] === 'USD' ? last.symbol : `${last.symbol}.TO`
        if (cur[1] === 'USD') delete last.costCad; else last.costCad = last.cost
      }
    }
  }

  const accountType = accountTypeFor(accountLabel)
  if (!statementDate) warnings.push("Couldn't find the statement period.")
  if (UNTRACKED.test(accountLabel)) {
    warnings.push(`This is a ${accountLabel} account, which isn't tracked here.`)
    return { institution: 'WEALTHSIMPLE', statementDate, accounts: [], warnings }
  }
  if (!accountType) warnings.push(`Couldn't tell what kind of account "${accountLabel || 'this'}" is; choose it below.`)
  if (!positions.length) warnings.push("No holdings found in the Portfolio Assets table. Is this a Wealthsimple statement?")
  if (positions.some(p => p.currency === 'USD')) {
    warnings.push("A US holding's cost is in US dollars and the statement has no Canadian-dollar cost for it; the CSV export has that.")
  }
  const accounts = positions.length
    ? [{ accountNumber, accountLabel: accountLabel || 'Wealthsimple', accountType, currency: 'CAD', positions }]
    : []
  return { institution: 'WEALTHSIMPLE', statementDate, accounts, warnings }
}
