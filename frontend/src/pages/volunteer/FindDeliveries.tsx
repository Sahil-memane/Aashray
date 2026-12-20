import { Link } from 'react-router-dom'
import { ArrowRight, Clock, LocateFixed, Snowflake, Star, Truck } from 'lucide-react'
import { getClaims, getMatches, type Match } from '../../api/client'
import AlertBanners from '../../components/AlertBanners'
import { ActionButton, Async, Chip, EmptyState, PageHeader, RefreshBar, SkeletonRows, TempChip } from '../../components/ui'
import { useAppData } from '../../hooks/appData'
import type { Coords } from '../../hooks/useLocation'
import { useResource } from '../../hooks/useResource'
import { isActiveClaim, itemName } from '../../lib/format'
import { deliveriesPath, deliveryPath, matchPath } from '../../lib/routes'

function MatchCard({ match, rank }: { match: Match; rank: number }) {
  return (
    <Link className={rank === 1 ? 'match-card best' : 'match-card'} to={matchPath(match.bundle_id, match.request_id)}>
      <div className="match-top">
        {rank === 1 ? <span className="chip best"><Star aria-hidden="true" /> Best match</span> : <span />}
        <TempChip celsius={match.tonight_min_c} />
      </div>
      <div>
        <p className="match-qty">{itemName(match.item_type, match.quantity)}</p>
        <p className="match-for">for {match.shelter_name}</p>
      </div>
      <div className="route-line" aria-label={`From ${match.point_name} to ${match.shelter_name}`}>
        <span className="dot from" aria-hidden="true" />
        <span className="route-name">{match.point_name}</span>
        <span className="route-dash" aria-hidden="true" />
        <span className="dot to" aria-hidden="true" />
      </div>
      <div className="chips">
        <Chip icon={Clock}>~{match.trip_minutes} min</Chip>
        <Chip>{match.quantity_short} needed</Chip>
      </div>
      <p className="match-reason">
        {match.reason}
        {match.estimated && <span className="muted small"> Travel time estimated from straight-line distance.</span>}
      </p>
    </Link>
  )
}

/** Keyed by the volunteer's location, so a new fix reloads the ranking from scratch. */
function MatchList({ coords }: { coords: Coords | undefined }) {
  const matches = useResource(() => getMatches(coords), { pollMs: 15_000 })
  return (
    <section className="stack" aria-label="Suggested deliveries">
      <div className="card-head">
        <h2>Suggested deliveries{matches.data ? ` (${matches.data.items.length})` : ''}</h2>
        <RefreshBar resource={matches} />
      </div>
      <Async resource={matches} what="matches" skeleton={<SkeletonRows count={3} label="Finding matches" />}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState
              icon={Snowflake}
              title="No matching bundles right now"
              text="New bundles and requests appear here as soon as they are added."
              action={
                <ActionButton type="button" busy={matches.refreshing} busyLabel="Refreshing..." onClick={() => void matches.reload()}>
                  Refresh matches
                </ActionButton>
              }
            />
          ) : (
            <ul className="list match-grid">
              {data.items.map((m, i) => (
                <li key={`${m.bundle_id}:${m.request_id}`}>
                  <MatchCard match={m} rank={i + 1} />
                </li>
              ))}
            </ul>
          )
        }
      </Async>
    </section>
  )
}

export default function FindDeliveries() {
  const { coords, locationStatus, requestLocation } = useAppData()
  const claims = useResource(() => getClaims(), { pollMs: 5000 })
  const active = (claims.data ?? []).filter((c) => isActiveClaim(c.status))

  return (
    <div className="page">
      <PageHeader
        title="Find deliveries"
        subtitle="Colder shelters and bigger loads rank higher"
        actions={
          <Link className="action-link ghost" to="/volunteer/on-your-way">
            Find one on my way
          </Link>
        }
      />
      <AlertBanners />

      {active.length > 0 && (
        <section className="hero" aria-label="Active delivery">
          <div className="row-between">
            <div>
              <p className="muted small">In progress</p>
              <h2>
                {active.length === 1 ? itemName(active[0].item_type, active[0].quantity) : `${active.length} deliveries`}
              </h2>
            </div>
            <Chip icon={Truck}>Active</Chip>
          </div>
          <Link
            className="action-link"
            to={active.length === 1 ? deliveryPath('VOLUNTEER', active[0].claim_id) : deliveriesPath('VOLUNTEER')}
          >
            Resume delivery <ArrowRight aria-hidden="true" />
          </Link>
        </section>
      )}

      <section className="card" aria-label="Your location">
        <div className="row-between">
          <div className="inline-edit">
            <LocateFixed aria-hidden="true" />
            <strong>
              {locationStatus === 'granted'
                ? 'Ranked from your location'
                : locationStatus === 'denied'
                  ? 'Location is off'
                  : locationStatus === 'unavailable'
                    ? 'Location unavailable'
                    : 'Add your location'}
            </strong>
          </div>
          {(locationStatus === 'idle' || locationStatus === 'asking') && (
            <ActionButton type="button" busy={locationStatus === 'asking'} busyLabel="Locating..." onClick={requestLocation}>
              Use my location
            </ActionButton>
          )}
        </div>
        <p className="muted small">
          {locationStatus === 'granted'
            ? 'Travel times to each pickup use where you are now. Your location is never stored.'
            : locationStatus === 'denied'
              ? 'Ranking without the distance to each pickup. You can allow location in your browser settings.'
              : locationStatus === 'unavailable'
                ? 'This device cannot share location, so travel times start at the pickup.'
                : 'Optional. It makes travel times more accurate and is never stored.'}
        </p>
      </section>

      <MatchList key={coords ? `${coords.lat},${coords.lng}` : 'no-location'} coords={coords} />
    </div>
  )
}
