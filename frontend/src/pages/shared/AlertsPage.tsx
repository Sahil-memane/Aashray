import { Inbox } from 'lucide-react'
import AlertCard from '../../components/AlertCard'
import { EmptyState, PageHeader, RetryPanel, SkeletonRows } from '../../components/ui'
import { useAppData } from '../../hooks/appData'
import { dayLabel, sortKeyTime } from '../../lib/format'

/** Personal inbox. Alerts are grouped by day, newest first, and refresh on their own. */
export default function AlertsPage() {
  const { notifications, notificationsLoading, notificationsError, reloadNotifications } = useAppData()
  const unread = notifications.filter((n) => !n.read).length

  const groups: { label: string; items: typeof notifications }[] = []
  for (const n of notifications) {
    const label = dayLabel(sortKeyTime(n.sort_key))
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push(n)
    else groups.push({ label, items: [n] })
  }

  return (
    <div className="page">
      <PageHeader
        title="Alerts"
        subtitle={unread > 0 ? `${unread} new` : 'Changes to your deliveries and requests'}
      />
      {notificationsLoading ? (
        <SkeletonRows count={2} label="Loading alerts" />
      ) : notificationsError && notifications.length === 0 ? (
        <RetryPanel what="alerts" message={notificationsError} onRetry={() => void reloadNotifications()} />
      ) : notifications.length === 0 ? (
        <EmptyState icon={Inbox} title="You're all caught up" text="New alerts about reroutes and releases will appear here." />
      ) : (
        <div className="stack">
          {groups.map((g) => (
            <section key={g.label} className="stack" aria-label={g.label}>
              <h2 className="alert-day">{g.label}</h2>
              {g.items.map((n) => (
                <AlertCard key={n.id} alert={n} />
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
