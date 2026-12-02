import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import PriceChart from './PriceChart'
import { whyNoAlert } from '../lib/whyNoAlert.js'
import { assetClassOf, ASSET_CLASS_CHOICES } from '../lib/assetMix.js'

// Opened from a holding's "Details" button: the one-year chart, "Why no alert?" and what the holding
// counts as in the target mix.
export default function HoldingDetails({ row, price, state, onSaved }) {
  const [points, setPoints] = useState(undefined)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let live = true
    supabase.from('etf_price_history').select('points').eq('ticker', row.ticker).maybeSingle()
      .then(({ data, error }) => { if (live) setPoints(error ? null : data?.points || null) })
    return () => { live = false }
  }, [row.ticker])
  async function setClass(v) {
    setSaving(true)
    await supabase.from('etf_holdings').update({ asset_class: v || null, updated_at: new Date().toISOString() }).eq('id', row.id)
    setSaving(false)
    onSaved && onSaved()
  }
  return (
    // The holdings table is wider than a phone screen and scrolls sideways; without this the details would be
    // as wide as the table and get cut off. Pinned to the visible area and sized to the screen so text wraps.
    <div style={{ padding: '8px 2px 12px', position: 'sticky', left: 0, width: 'calc(100vw - 64px)', maxWidth: 640, boxSizing: 'border-box', whiteSpace: 'normal' }}>
      {points === undefined ? <div className="muted">Loading chart…</div> : <PriceChart points={points} currency={row.currency} />}
      <div style={{ marginTop: 8 }}>
        <strong style={{ fontSize: 13 }}>Why no alert?</strong>
        <ul style={{ margin: '4px 0 0 18px', padding: 0, fontSize: 13 }}>
          {whyNoAlert(price, state, true).map((l, i) => <li key={i}>{l}</li>)}
        </ul>
      </div>
      <label style={{ display: 'block', marginTop: 10, fontSize: 13 }}>
        Counts in the target mix as{' '}
        <select value={row.asset_class || ''} disabled={saving} onChange={e => setClass(e.target.value)} style={{ fontSize: 13, maxWidth: '100%' }}>
          <option value="">Automatic ({ASSET_CLASS_CHOICES[assetClassOf({ ...row, asset_class: null }).code].label})</option>
          {Object.entries(ASSET_CLASS_CHOICES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </label>
    </div>
  )
}
