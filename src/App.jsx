import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import { useState, useEffect } from 'react'
import { supabase, isConfigured } from './lib/supabase'
import Login from './components/Login'
import AccessGate from './components/AccessGate'
import Dashboard from './components/Dashboard'
import Watchlist from './components/Watchlist'
import SignalHistory from './components/SignalHistory'
import ImportHoldings from './components/ImportHoldings'
import Pension from './components/Pension'
import Settings from './components/Settings'

export default function App() {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!isConfigured) {
      setLoading(false)
      return
    }
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      setLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
    })
    return () => subscription.unsubscribe()
  }, [])

  if (!isConfigured) {
    return (
      <div className="login-wrap">
        <div className="login-card">
          <h1>ETF Signals</h1>
          <p className="muted">
            Deployment succeeded, but the Supabase secrets (VITE_SUPABASE_URL and
            VITE_SUPABASE_ANON_KEY) are not set yet. Add them in the repo's
            Settings → Secrets and variables → Actions, then re-run the deploy.
          </p>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="spinner" />
      </div>
    )
  }

  return (
    <Router>
      <Routes>
        <Route path="/login" element={!session ? <Login /> : <Navigate to="/" replace />} />
        <Route path="/" element={session ? <AccessGate session={session} app="etf" title="ETF Signals"><Dashboard session={session} /></AccessGate> : <Navigate to="/login" replace />} />
        <Route path="/watchlist" element={session ? <AccessGate session={session} app="etf" title="ETF Signals"><Watchlist session={session} /></AccessGate> : <Navigate to="/login" replace />} />
        <Route path="/signals" element={session ? <AccessGate session={session} app="etf" title="ETF Signals"><SignalHistory session={session} /></AccessGate> : <Navigate to="/login" replace />} />
        <Route path="/import" element={session ? <AccessGate session={session} app="etf" title="ETF Signals"><ImportHoldings session={session} /></AccessGate> : <Navigate to="/login" replace />} />
        <Route path="/pension" element={session ? <AccessGate session={session} app="etf" title="ETF Signals"><Pension session={session} /></AccessGate> : <Navigate to="/login" replace />} />
        <Route path="/settings" element={session ? <AccessGate session={session} app="etf" title="ETF Signals"><Settings session={session} /></AccessGate> : <Navigate to="/login" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Router>
  )
}
