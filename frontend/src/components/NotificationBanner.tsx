import { useCallback, useEffect, useState } from 'react'
import { getNotifications, markNotificationRead, releaseClaim, type AppNotification } from '../api/client'
import { usePolling } from '../hooks/usePolling'

/** Unread alerts for the signed-in user, refreshed every 5 seconds.
 *  Accept marks an alert read. Can't go (redirects only) releases the claim, then marks it read. */
export default function NotificationBanner({ onChanged }: { onChanged?: () => void }) {
  const [items, setItems] = useState<AppNotification[]>([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try {
      setItems((await getNotifications()).filter((n) => !n.read))
    } catch {
      /* keep what is on screen; the next poll retries */
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])
  usePolling(refresh, 5000)

  async function respond(n: AppNotification, decline: boolean) {
    setBusy(n.id)
    setError('')
    try {
      if (decline && n.claim_id) await releaseClaim(n.claim_id, 'Volunteer cannot take the new destination')
      await markNotificationRead(n.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.')
    } finally {
      setBusy('')
      void refresh()
      onChanged?.()
    }
  }

  if (items.length === 0 && !error) return null
  return (
    <section aria-live="polite" className="panel-stack">
      {error && <p className="banner error" role="alert">{error}</p>}
      {items.map((n) => (
        <div className="card" key={n.id} role="alert">
          <strong>{n.type === 'REROUTE' ? 'Delivery update' : n.type === 'RELEASED' ? 'Claim cancelled' : 'Alert'}</strong>
          <span>{n.message}</span>
          <div className="inline-edit">
            <button type="button" className="primary" disabled={busy !== ''} onClick={() => respond(n, false)}>
              Accept
            </button>
            {n.can_decline && (
              <button type="button" disabled={busy !== ''} onClick={() => respond(n, true)}>
                Can&apos;t go
              </button>
            )}
          </div>
        </div>
      ))}
    </section>
  )
}
