import { Link } from 'react-router-dom'
import { ArrowRight, Plus, Snowflake, Truck } from 'lucide-react'
import { getAllRequests, getClaims, ITEM_LABELS, type ItemType, type ShelterRequest } from '../../api/client'
import AlertBanners from '../../components/AlertBanners'
import DeliveryRow from '../../components/DeliveryRow'
import { Meter } from '../../components/RequestRow'
import { Async, CopyId, EmptyState, PageHeader, SkeletonRows, TempChip } from '../../components/ui'
import { useAppData } from '../../hooks/appData'
import { useResource } from '../../hooks/useResource'
import { isActiveClaim, parseTime, timeAgo } from '../../lib/format'
import { deliveriesPath, newRequestPath, requestsPath } from '../../lib/routes'

/** The caretaker's home: tonight's forecast, what is still needed, and who is on the way. */
export default function ShelterHome() {
  const { profile, shelter } = useAppData()
  const requests = useResource(() => getAllRequests(), { pollMs: 8000 })
  const claims = useResource(() => getClaims(), { pollMs: 5000 })

  if (!profile.shelter_id) {
    return (
      <div className="page">
        <PageHeader title="My shelter" />
        <EmptyState
          title="Ask your coordinator to link your shelter"
          text="Once your account is linked you can request supplies and see incoming deliveries. Send your user ID to the coordinator."
          action={
            <>
              <p className="muted small">User ID: {profile.user_id}</p>
              <CopyId value={profile.user_id} />
            </>
          }
        />
      </div>
    )
  }

  const sh = shelter(profile.shelter_id)
  const forecastAt = parseTime(sh?.forecast_updated_at)
  const open = (requests.data ?? []).filter((r) => r.status === 'OPEN')
  const incoming = (claims.data ?? []).filter((c) => isActiveClaim(c.status))

  const temp = sh?.tonight_min_c
  const tone = temp === null || temp === undefined ? 'unknown' : temp <= 8 ? 'frost' : temp <= 12 ? 'cold' : 'cool'
  const totals = (Object.keys(ITEM_LABELS) as ItemType[])
    .map((type) => {
      const rows = open.filter((r) => r.item_type === type)
      return {
        type,
        needed: rows.reduce((n, r) => n + r.quantity_needed, 0),
        delivered: rows.reduce((n, r) => n + r.quantity_delivered, 0),
        committed: rows.reduce((n, r) => n + r.quantity_committed, 0),
        remaining: rows.reduce((n, r) => n + r.quantity_remaining, 0),
      }
    })
    .filter((t) => t.needed > 0)

  return (
    <div className="page">
      <PageHeader
        title={sh?.name ?? 'My shelter'}
        subtitle={sh ? `${sh.address}, ${sh.city}` : undefined}
        actions={
          <Link className="action-link accent" to={newRequestPath('SHELTER')}>
            <Plus aria-hidden="true" /> Request supplies
          </Link>
        }
      />
      <AlertBanners />

      <div className="home-grid">
        <section className={`temp-card ${tone}`} aria-label="Tonight's low">
          <p className="eyebrow">Tonight&apos;s low</p>
          <p className="temp-big">{temp === null || temp === undefined ? 'No forecast' : `${temp}°C`}</p>
          {temp !== null && temp !== undefined && <TempChip celsius={temp} />}
          <p className="temp-note">
            {forecastAt ? `Forecast updated ${timeAgo(forecastAt)}. ` : ''}Colder shelters are served first, so keep your needs current.
          </p>
          <Snowflake className="temp-flake" aria-hidden="true" />
        </section>

        <section className="card" aria-label="Open requests">
          <div className="card-head">
            <h2>Open requests</h2>
            <Link to={requestsPath('SHELTER')}>
              All requests <ArrowRight aria-hidden="true" />
            </Link>
          </div>
          <Async resource={requests} what="requests" skeleton={<SkeletonRows count={2} label="Loading needs" />}>
            {() =>
              totals.length === 0 ? (
                <EmptyState
                  title="No open requests"
                  text="Request supplies when your shelter needs them."
                  action={
                    <Link className="action-link" to={newRequestPath('SHELTER')}>
                      New request
                    </Link>
                  }
                />
              ) : (
                <div className="need-list">
                  {totals.map((t) => (
                    <div key={t.type} className="need">
                      <div className="need-head">
                        <strong>{ITEM_LABELS[t.type]}</strong>
                        <span>
                          <b>{t.remaining}</b> of {t.needed} still needed
                        </span>
                      </div>
                      <Meter
                        request={{ quantity_needed: t.needed, quantity_delivered: t.delivered, quantity_committed: t.committed } as ShelterRequest}
                      />
                    </div>
                  ))}
                  <p className="legend">
                    <span><i className="k d" /> Delivered</span>
                    <span><i className="k c" /> On the way</span>
                    <span><i className="k r" /> Still needed</span>
                  </p>
                </div>
              )
            }
          </Async>
        </section>
      </div>

      <section className="stack" aria-label="Incoming deliveries">
        <div className="card-head">
          <h2>Incoming deliveries ({incoming.length})</h2>
          <Link to={deliveriesPath('SHELTER')}>
            See incoming <ArrowRight aria-hidden="true" />
          </Link>
        </div>
        <Async resource={claims} what="deliveries" skeleton={<SkeletonRows count={2} label="Loading deliveries" />}>
          {() =>
            incoming.length === 0 ? (
              <EmptyState icon={Truck} title="No volunteers are on their way" text="When one claims a bundle for you, it shows up here with the handoff code." />
            ) : (
              <ul className="list">
                {incoming.slice(0, 3).map((c) => (
                  <li key={c.claim_id}>
                    <DeliveryRow claim={c} />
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
