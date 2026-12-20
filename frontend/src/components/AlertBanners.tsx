import { useAppData } from '../hooks/appData'
import AlertCard from './AlertCard'

/** Unread alerts as cards at the top of a page. Pass `claimId` to show only that delivery's alerts. */
export default function AlertBanners({ claimId, onChanged }: { claimId?: string; onChanged?: () => void }) {
  const { notifications } = useAppData()
  const unread = notifications.filter((n) => !n.read && (!claimId || n.claim_id === claimId))
  if (unread.length === 0) return null
  return (
    <section className="stack" aria-label="New alerts">
      {unread.map((n) => (
        <AlertCard key={n.id} alert={n} onChanged={onChanged} />
      ))}
    </section>
  )
}
