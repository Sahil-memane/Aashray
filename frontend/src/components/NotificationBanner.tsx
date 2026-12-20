import { useCallback, useEffect, useState } from 'react'
import { getNotifications, markNotificationRead, releaseClaim, type AppNotification } from '../api/client'
import { usePolling } from '../hooks/usePolling'

/** Unread alerts for the signed-in user, refreshed every 5 seconds.
 *  Accept marks an alert read. Can't go (redirects only) releases the claim, then marks it read. */
export default function NotificationBanner({
  onChanged,
  onCountChange,
  inbox = false,
}: {
  onChanged?: () => void
  onCountChange?: (unreadCount: number) => void
  inbox?: boolean
}) {
  const [items, setItems] = useState<AppNotification[]>([])
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try {
      const all = await getNotifications()
      onCountChange?.(all.filter((n) => !n.read).length)
      setItems(inbox ? all : all.filter((n) => !n.read))
      setLoaded(true)
    } catch {
      if (inbox) setError('Could not refresh alerts.')
    }
  }, [inbox, onCountChange])

  useEffect(() => {
    void refresh()
  }, [refresh])
  usePolling(refresh, 5000)

  async function respond(n: AppNotification, decline: boolean) {
    setBusy(n.id)
    setError('')
    try {
      if (decline && n.claim_id) {
        await releaseClaim(n.claim_id, 'Volunteer cannot take the new destination')
      }
      await markNotificationRead(n.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.')
    } finally {
      setBusy('')
      void refresh()
      onChanged?.()
    }
  }

  if (items.length === 0 && !error) {
    return inbox ? (
      <section className="card">
        <p className="muted">{loaded ? "You're all caught up." : 'Loading alerts...'}</p>
      </section>
    ) : null
  }

  return (
    <section aria-live="polite" className="panel-stack">
      {error && (
        <p className="banner error" role="alert">
          {error}
        </p>
      )}
      {items.map((n) => (
        <div className="card" key={n.id} role="alert">
          <div className="row-between">
            <strong>
              {n.type === 'REROUTE'
                ? 'Destination changed'
                : n.type === 'RELEASED'
                  ? 'Bundle released'
                  : 'Alert'}
            </strong>
            {!n.read && <span className="badge badge-attention">Unread</span>}
          </div>
          <span>{n.message}</span>
          {!n.read && (
            <div className="inline-edit">
              <button type="button" className="primary" disabled={busy !== ''} onClick={() => respond(n, false)}>
                {n.can_decline ? 'Accept new destination' : 'Acknowledge'}
              </button>
              {n.can_decline && (
                <button type="button" disabled={busy !== ''} onClick={() => respond(n, true)}>
                  Can&apos;t go
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </section>
  )
}
