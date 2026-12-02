import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { CLASSES, CLASS_LABEL, currentMix, rebalanceHints } from '../lib/assetMix.js'

// Target mix per account, the current mix, and a plain hint when it drifts more than 5 points.
// Targets are saved in etf_targets. CAD holdings only (USD ones are left out, like the totals).
export default function TargetMix({ rows, accounts }) {
  const [targets, setTargets] = useState({})
  const [editing, setEditing] = useState(null)
  const [draft, setDraft] = useState({})
  const [msg, setMsg] = useState('')
  useEffect(() => {
    supabase.from('etf_targets').select('*').then(({ data, error }) => {
      if (error) { setMsg('Target mix is not set up in the database yet (the schema update runs when this change is merged).'); return }
      setTargets(Object.fromEntries((data || []).map(t => [t.account, t])))
    })
  }, [])
  const list = accounts.map(a => ({ ...a, mix: currentMix(rows.filter(r => r.account === a.code && r.currency === 'CAD')) })).filter(a => a.mix.total > 0)
  if (!list.length) return null
  async function save(code) {
    const t = Object.fromEntries(CLASSES.map(k => [k, Number(draft[k]) || 0]))
    const { error } = await supabase.from('etf_targets').upsert({ account: code, ...t, updated_at: new Date().toISOString() })
    if (error) { setMsg(error.message); return }
    setTargets(prev => ({ ...prev, [code]: { account: code, ...t } }))
    setEditing(null); setMsg('')
  }
  const pct = v => `${Math.round(v)}%`
  return (
    <div className="card">
      <h2>Target mix</h2>
      <div className="muted" style={{ marginBottom: 8 }}>Your mix of stocks, bonds and cash in each account, against the target you set. Under 5 points of drift is left alone. Fix a holding's type under its Details.</div>
      {msg && <div className="notice">{msg}</div>}
      {list.map(a => {
        const t = targets[a.code]
        const hints = t ? rebalanceHints(a.mix, t, a.code) : []
        return (
          <div key={a.code} style={{ padding: '8px 0', borderTop: '1px solid var(--ledger-line)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <strong>{a.label}</strong>
              <button className="btn small secondary" onClick={() => { setEditing(a.code); setDraft(t || { stocks: '', bonds: '', cash: '', other: '' }) }}>{t ? 'Edit target' : 'Set target'}</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4, fontSize: 13, marginTop: 4 }}>
              {CLASSES.map(k => (
                <div key={k}>
                  <div className="muted">{CLASS_LABEL[k]}</div>
                  <div style={{ fontFamily: 'var(--mono)' }}>{pct(a.mix.pct[k])}{t ? <span className="muted"> / {pct(t[k])}</span> : null}</div>
                </div>
              ))}
            </div>
            {editing === a.code && (
              <div style={{ marginTop: 6 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
                  {CLASSES.map(k => (
                    <input key={k} type="number" inputMode="decimal" min="0" max="100" placeholder={CLASS_LABEL[k] + ' %'} aria-label={CLASS_LABEL[k] + ' %'}
                      value={draft[k] ?? ''} onChange={e => setDraft(d => ({ ...d, [k]: e.target.value }))} style={{ fontSize: 13, padding: '4px 6px' }} />
                  ))}
                </div>
                <div style={{ marginTop: 6, display: 'flex', gap: 6 }}>
                  <button className="btn small" onClick={() => save(a.code)}>Save</button>
                  <button className="btn small secondary" onClick={() => setEditing(null)}>Cancel</button>
                </div>
              </div>
            )}
            {t ? (hints.length
              ? <ul style={{ margin: '6px 0 0 18px', padding: 0, fontSize: 13, color: 'var(--accent)' }}>{hints.map((h, i) => <li key={i}>{h}</li>)}</ul>
              : <div className="muted" style={{ marginTop: 4 }}>On target (within 5 points).</div>) : null}
          </div>
        )
      })}
    </div>
  )
}
