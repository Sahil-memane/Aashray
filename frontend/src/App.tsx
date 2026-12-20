import { useEffect, useState } from 'react'
import Brand from './components/Brand'
import Account, { authConfigured } from './auth/Account'

type HealthState =
  | { status: 'loading' }
  | { status: 'ok'; body: string }
  | { status: 'error'; message: string }

function Health() {
  const apiUrl = import.meta.env.VITE_API_URL ?? ''
  const [health, setHealth] = useState<HealthState>({ status: 'loading' })

  useEffect(() => {
    if (!apiUrl) {
      setHealth({ status: 'error', message: 'VITE_API_URL is not configured' })
      return
    }
    const controller = new AbortController()
    fetch(`${apiUrl}/health`, { signal: controller.signal })
      .then(async (res) => {
        const text = await res.text()
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}: ${text}`)
        }
        setHealth({ status: 'ok', body: text })
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        const message = err instanceof Error ? err.message : 'Request failed'
        setHealth({ status: 'error', message })
      })

    return () => controller.abort()
  }, [apiUrl])

  return (
    <main className="health-page">
      <Brand/>
      <p>Cold-night shelter relief coordination</p>
      <section className="card">
        <h2>Backend Health</h2>
        {health.status === 'loading' && <p>Checking {apiUrl}/health...</p>}
        {health.status === 'ok' && <p>Status: <strong>{health.body}</strong></p>}
        {health.status === 'error' && <p>Unavailable: {health.message}</p>}
      </section>
    </main>
  )
}

export default function App() {
  const path = window.location.pathname.replace(/\/$/, '')
  if (authConfigured && path !== '/health' && path !== '/health/index.html') return <Account />
  return <Health />
}
