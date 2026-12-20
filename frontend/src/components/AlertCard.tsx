import { useState } from 'react'
import { Link } from 'react-router-dom'
import { markNotificationRead, releaseClaim, type AppNotification } from '../api/client'
import { useAppData } from '../hooks/appData'
import { useOnline } from '../hooks/useOnline'
import { formatWhen } from '../lib/format'
import { deliveryPath } from '../lib/routes'
import { ActionButton, Banner, Chip } from './ui'

const TITLES: Record<AppNotification['type'], string> = {
  REROUTE: 'Destination changed',
  RELEASED: 'Bundle released',
  HANDED_OFF: 'Delivery completed',
  URGENT: 'Delivery needs attention',
}

/** One alert. A redirect can be accepted or declined; everything else is acknowledged. */
export default function AlertCard({ alert, onChanged }: { alert: AppNotification; onChanged?: () => void }) {
  const { profile, reloadNotifications } = useAppData()
  const online = useOnline()
  const [busy, setBusy] = useState<'accept' | 'decline' | ''>('')
  const [error, setError] = useState('')

  async function respond(decline: boolean) {
    setBusy(decline ? 'decline' : 'accept')
    setError('')
    try {
      if (decline && alert.claim_id) await releaseClaim(alert.claim_id, 'Volunteer cannot take the new destination')
      await markNotificationRead(alert.id)
      await reloadNotifications()
      onChanged?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.')
    } finally {
      setBusy('')
    }
  }

  return (
    <article className={alert.read ? 'alert-card' : 'alert-card unread'}>
      <div className="row-between">
        <strong>{TITLES[alert.type] ?? 'Alert'}</strong>
        <span className="row-meta">
          {!alert.read && <Chip tone="attention">New</Chip>}
          <span>{formatWhen(alert.sort_key.split('#')[0])}</span>
        </span>
      </div>
      <p>{alert.message}</p>
      {error && <Banner tone="urgent">{error}</Banner>}
      <div className="btn-row">
        {!alert.read && (
          <ActionButton
            type="button"
            className="primary"
            busy={busy === 'accept'}
            disabled={busy !== '' || !online}
            onClick={() => void respond(false)}
          >
            {alert.can_decline ? 'Accept new destination' : 'Acknowledge'}
          </ActionButton>
        )}
        {!alert.read && alert.can_decline && (
          <ActionButton type="button" busy={busy === 'decline'} disabled={busy !== '' || !online} onClick={() => void respond(true)}>
            Can&apos;t go
          </ActionButton>
        )}
        {alert.claim_id && (
          <Link className="action-link ghost" to={deliveryPath(profile.role, alert.claim_id)}>
            Review delivery
          </Link>
        )}
      </div>
    </article>
  )
}
