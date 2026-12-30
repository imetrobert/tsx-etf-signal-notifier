// Price over the last year with the 50- and 200-day averages (data saved by the job in etf_price_history).
export default function PriceChart({ points, currency = 'CAD' }) {
  if (!points || !points.c || points.c.length < 2) return <div className="muted">No chart yet: it appears after the next evening update.</div>
  const W = 340, H = 150, P = { l: 4, r: 44, t: 8, b: 18 }
  const vals = [...points.c, ...points.m50, ...points.m200].filter(v => v != null)
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1
  const n = points.c.length
  const x = i => P.l + (i / (n - 1)) * (W - P.l - P.r)
  const y = v => P.t + (1 - (v - lo) / span) * (H - P.t - P.b)
  const path = arr => arr.map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join(' ')
  const month = d => new Date(`${d}T12:00:00`).toLocaleDateString('en-CA', { month: 'short' })
  const ticks = [0, Math.floor(n / 2), n - 1]
  const last = points.c[n - 1]
  return (
    <figure style={{ margin: '6px 0' }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Price over the last year with 50- and 200-day averages">
        {[lo, (lo + hi) / 2, hi].map((v, i) => (
          <g key={i}>
            <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="var(--ledger-line)" strokeWidth="0.6" />
            <text x={W - P.r + 4} y={y(v) + 3} fontSize="9" fill="var(--muted)">{v.toFixed(2)}</text>
          </g>
        ))}
        <polyline points={path(points.m200)} fill="none" stroke="var(--warn)" strokeWidth="1.4" />
        <polyline points={path(points.m50)} fill="none" stroke="var(--ok)" strokeWidth="1.4" />
        <polyline points={path(points.c)} fill="none" stroke="var(--ink)" strokeWidth="1.6" />
        <circle cx={x(n - 1)} cy={y(last)} r="2.5" fill="var(--ink)" />
        {ticks.map(i => <text key={i} x={x(i)} y={H - 4} fontSize="9" fill="var(--muted)" textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>{month(points.d[i])}</text>)}
      </svg>
      <figcaption className="muted" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <span><b style={{ color: 'var(--ink)' }}>—</b> Price ({last.toFixed(2)} {currency})</span>
        <span><b style={{ color: 'var(--ok)' }}>—</b> 50-day average</span>
        <span><b style={{ color: 'var(--warn)' }}>—</b> 200-day average</span>
      </figcaption>
    </figure>
  )
}
