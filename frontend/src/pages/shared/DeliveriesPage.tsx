import { Link, useSearchParams } from 'react-router-dom'
import { PackageCheck, Truck } from 'lucide-react'
import { getClaims, type Claim } from '../../api/client'
import AlertBanners from '../../components/AlertBanners'
import DeliveryRow from '../../components/DeliveryRow'
import { Async, EmptyState, PageHeader, RefreshBar } from '../../components/ui'
import { useAppData } from '../../hooks/appData'
import { useResource } from '../../hooks/useResource'
import { isActiveClaim } from '../../lib/format'
import { homePath } from '../../lib/routes'

type Filter = 'active' | 'attention' | 'completed'

const COPY = {
  VOLUNTEER: { title: 'My deliveries', sub: 'Bundles you have claimed' },
  SHELTER: { title: 'Incoming deliveries', sub: 'Volunteers bringing supplies to your shelter' },
  COORDINATOR: { title: 'All deliveries', sub: 'Every claim, newest first' },
} as const

/** The delivery list for every role. The filter lives in the address, so Back keeps your place. */
export default function DeliveriesPage() {
  const { profile } = useAppData()
  const [params, setParams] = useSearchParams()
  const claims = useResource(() => getClaims(), { pollMs: 5000 })

  const sorted = [...(claims.data ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const hasAttention = profile.role === 'COORDINATOR' || sorted.some((c) => c.status === 'NEEDS_ATTENTION')
  const filters: { id: Filter; label: string }[] = hasAttention
    ? [
        { id: 'active', label: 'Active' },
        { id: 'attention', label: 'Needs attention' },
        { id: 'completed', label: 'Completed' },
      ]
    : [
        { id: 'active', label: 'Active' },
        { id: 'completed', label: 'Completed' },
      ]
  const asked = params.get('f')
  const filter: Filter = filters.some((f) => f.id === asked) ? (asked as Filter) : 'active'

  const matches = (claim: Claim, f: Filter) =>
    f === 'active'
      ? isActiveClaim(claim.status)
      : f === 'attention'
        ? claim.status === 'NEEDS_ATTENTION'
        : claim.status === 'DELIVERED' || claim.status === 'RELEASED'
  const shown = sorted.filter((c) => matches(c, filter))

  return (
    <div className="page">
      <PageHeader title={COPY[profile.role].title} subtitle={COPY[profile.role].sub} actions={<RefreshBar resource={claims} />} />
      {profile.role === 'VOLUNTEER' && <AlertBanners />}

      <div className="segmented" role="tablist" aria-label="Delivery filter">
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filter === f.id}
            onClick={() => setParams(f.id === 'active' ? {} : { f: f.id }, { replace: true })}
          >
            {f.label} ({sorted.filter((c) => matches(c, f.id)).length})
          </button>
        ))}
      </div>

      <Async resource={claims} what="deliveries">
        {() =>
          shown.length === 0 ? (
            <EmptyState
              icon={filter === 'completed' ? PackageCheck : Truck}
              title={
                filter === 'completed'
                  ? 'Nothing completed yet'
                  : filter === 'attention'
                    ? 'No deliveries need attention'
                    : profile.role === 'SHELTER'
                      ? 'No volunteers are on their way'
                      : 'No active deliveries'
              }
              text={
                filter === 'completed'
                  ? 'Delivered and released deliveries will appear here.'
                  : profile.role === 'VOLUNTEER'
                    ? 'Find a match to start your first delivery.'
                    : undefined
              }
              action={
                profile.role === 'VOLUNTEER' && filter === 'active' ? (
                  <Link className="action-link" to={homePath('VOLUNTEER')}>
                    Find deliveries
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <ul className="list">
              {shown.map((c) => (
                <li key={c.claim_id}>
                  <DeliveryRow claim={c} />
                </li>
              ))}
            </ul>
          )
        }
      </Async>
    </div>
  )
}
