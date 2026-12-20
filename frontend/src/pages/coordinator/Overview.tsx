import { Link } from 'react-router-dom'
import { ArrowRight, Building2, CircleCheck, PackagePlus } from 'lucide-react'
import { getAllRequests, getBundles, getClaims } from '../../api/client'
import AlertBanners from '../../components/AlertBanners'
import DeliveryRow from '../../components/DeliveryRow'
import RequestRow from '../../components/RequestRow'
import { Async, EmptyState, PageHeader, SkeletonRows } from '../../components/ui'
import { useResource } from '../../hooks/useResource'
import { isActiveClaim } from '../../lib/format'

export default function Overview() {
  const claims = useResource(() => getClaims(), { pollMs: 5000 })
  const requests = useResource(() => getAllRequests(), { pollMs: 8000 })
  const bundles = useResource(() => getBundles('AVAILABLE'), { pollMs: 10_000 })

  const flagged = (claims.data ?? []).filter((c) => c.status === 'NEEDS_ATTENTION')
  const active = (claims.data ?? []).filter((c) => isActiveClaim(c.status))
  const open = (requests.data ?? [])
    .filter((r) => r.status === 'OPEN')
    .sort((a, b) => b.quantity_remaining - a.quantity_remaining)
  const count = (value: number | undefined, loading: boolean) => (loading ? '...' : (value ?? '-'))

  return (
    <div className="page">
      <PageHeader title="Overview" subtitle="What needs you tonight" />
      <AlertBanners />

      <div className="stat-grid">
        <Link className={flagged.length > 0 ? 'stat alert' : 'stat'} to="/coordinator/deliveries?f=attention">
          <span className="muted small">Needs attention</span>
          <strong>{count(flagged.length, claims.loading)}</strong>
        </Link>
        <Link className="stat" to="/coordinator/deliveries">
          <span className="muted small">Active deliveries</span>
          <strong>{count(active.length, claims.loading)}</strong>
        </Link>
        <Link className="stat" to="/coordinator/requests">
          <span className="muted small">Open requests</span>
          <strong>{count(open.length, requests.loading)}</strong>
        </Link>
        <Link className="stat" to="/coordinator/stock">
          <span className="muted small">Available bundles</span>
          <strong>{count(bundles.data?.length, bundles.loading)}</strong>
        </Link>
      </div>

      <div className="btn-row">
        <Link className="action-link" to="/coordinator/stock">
          <PackagePlus aria-hidden="true" /> Receive stock
        </Link>
        <Link className="action-link ghost" to="/coordinator/places">
          <Building2 aria-hidden="true" /> Add a place
        </Link>
          <Link className="action-link ghost" to="/coordinator/plan">
            Open tonight&apos;s plan
          </Link>
      </div>

      <section className="stack" aria-label="Needs attention">
        <h2>Needs attention ({flagged.length})</h2>
        <Async resource={claims} what="deliveries" skeleton={<SkeletonRows count={2} label="Loading deliveries" />}>
          {() =>
            flagged.length === 0 ? (
              <EmptyState icon={CircleCheck} title="No deliveries need attention" text="Flagged deliveries and failed reroutes show up here." />
            ) : (
              <ul className="list">
                {flagged.map((c) => (
                  <li key={c.claim_id}>
                    <DeliveryRow claim={c} />
                  </li>
                ))}
              </ul>
            )
          }
        </Async>
      </section>

      <section className="stack" aria-label="Open requests">
        <div className="card-head">
          <h2>Biggest open needs</h2>
          <Link to="/coordinator/requests">
            All requests <ArrowRight aria-hidden="true" />
          </Link>
        </div>
        <Async resource={requests} what="requests" skeleton={<SkeletonRows count={2} label="Loading requests" />}>
          {() =>
            open.length === 0 ? (
              <EmptyState title="No open requests" text="Shelters' requests appear here as they come in." />
            ) : (
              <ul className="list">
                {open.slice(0, 5).map((r) => (
                  <li key={r.request_id}>
                    <RequestRow request={r} showShelter />
                  </li>
                ))}
              </ul>
            )
          }
        </Async>
      </section>
    </div>
  )
}
