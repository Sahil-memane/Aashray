import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Building2, MapPin, Navigation, Snowflake } from 'lucide-react'
import { ApiClientError, createClaim, getMatches } from '../../api/client'
import { ActionButton, Async, Banner, Chip, EmptyState, Facts, PageHeader, QuantityGroup, TempChip } from '../../components/ui'
import { useAppData } from '../../hooks/appData'
import { useOnline } from '../../hooks/useOnline'
import { useResource } from '../../hooks/useResource'
import { claimKey, forgetClaimKey } from '../../lib/claimKeys'
import { itemName } from '../../lib/format'
import { directionsUrl } from '../../lib/maps'
import { deliveryPath, homePath } from '../../lib/routes'

/** Review one match before claiming it. Looking does not reserve anything. */
export default function MatchReview() {
  const { bundleId = '', requestId = '' } = useParams()
  const { coords, point, shelter } = useAppData()
  const navigate = useNavigate()
  const online = useOnline()
  const matches = useResource(() => getMatches(coords), { pollMs: 10_000 })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [gone, setGone] = useState('')

  async function claim() {
    setBusy(true)
    setError('')
    try {
      const created = await createClaim(bundleId, requestId, claimKey(bundleId, requestId))
      navigate(deliveryPath('VOLUNTEER', created.claim_id), { replace: true })
    } catch (err) {
      if (err instanceof ApiClientError && err.status < 500 && err.status !== 429) forgetClaimKey(bundleId, requestId)
      if (err instanceof ApiClientError && err.code === 'BUNDLE_TAKEN') setGone('Just taken by another volunteer.')
      else if (err instanceof ApiClientError && err.code === 'NEED_ALREADY_MET') setGone('This need is already covered.')
      else setError(err instanceof Error ? err.message : 'Could not claim this bundle. Try again.')
      void matches.reload()
    } finally {
      setBusy(false)
    }
  }

  const backTo = { to: homePath('VOLUNTEER'), label: 'Find deliveries' }

  return (
    <div className="page">
      <Async resource={matches} what="this match" skeleton={<><PageHeader title="Match" back={backTo} /><div className="skeleton block" /></>}>
        {(data) => {
          const match = data.items.find((m) => m.bundle_id === bundleId && m.request_id === requestId)
          if (!match || gone) {
            return (
              <>
                <PageHeader title="Match" back={backTo} />
                {gone && <Banner tone="urgent">{gone} The list has been refreshed.</Banner>}
                <EmptyState
                  icon={Snowflake}
                  title={gone ? 'See the next match' : 'This match is no longer available'}
                  text="Another volunteer may have claimed it, or the shelter's need changed."
                  action={
                    <Link className="action-link" to={homePath('VOLUNTEER')}>
                      See next match
                    </Link>
                  }
                />
              </>
            )
          }
          const pt = point(match.point_id)
          const sh = shelter(match.shelter_id)
          return (
            <>
              <PageHeader title={`Deliver ${itemName(match.item_type, match.quantity)}`} back={backTo} />
              {error && <Banner tone="urgent">{error}</Banner>}

              <section className="hero" aria-label="Match summary">
                <div className="chips">
                  <TempChip celsius={match.tonight_min_c} />
                  <Chip>~{match.trip_minutes} min</Chip>
                  <Chip>{match.distance_km} km</Chip>
                </div>
                <p>{match.reason}</p>
              </section>

              <section className="card" aria-label="Route">
                <h3>Route</h3>
                <ol className="route">
                  <li>
                    <span className="pin">
                      <MapPin aria-hidden="true" />
                    </span>
                    <div>
                      <strong>Pick up at {match.point_name}</strong>
                      {pt && <span className="muted small">{pt.address}, {pt.city}</span>}
                    </div>
                  </li>
                  <li>
                    <span className="pin">
                      <Building2 aria-hidden="true" />
                    </span>
                    <div>
                      <strong>Deliver to {match.shelter_name}</strong>
                      {sh && <span className="muted small">{sh.address}, {sh.city}</span>}
                    </div>
                  </li>
                </ol>
                <a
                  className="action-link ghost"
                  href={directionsUrl(
                    { lat: match.point_lat, lng: match.point_lng },
                    { lat: match.shelter_lat, lng: match.shelter_lng },
                    coords,
                  )}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Navigation aria-hidden="true" /> Preview directions
                </a>
              </section>

              <section className="card" aria-label="Numbers">
                <QuantityGroup
                  items={[
                    { label: 'In this bundle', value: match.quantity, emphasis: true },
                    { label: 'Shelter needs', value: match.quantity_short },
                    { label: 'Trip (min)', value: match.trip_minutes },
                  ]}
                />
                <Facts
                  items={[
                    { label: 'Distance', value: `${match.distance_km} km` },
                    { label: 'Travel time', value: match.estimated ? 'Estimated from straight-line distance' : 'Measured' },
                  ]}
                />
                <p className="muted small">Looking at a match does not reserve it. The bundle is yours once you claim it.</p>
              </section>

              <div className="action-bar sticky">
                <ActionButton
                  type="button"
                  className="primary"
                  busy={busy}
                  busyLabel="Claiming..."
                  disabled={!online}
                  onClick={() => void claim()}
                >
                  Claim delivery
                </ActionButton>
                <Link className="action-link ghost" to={homePath('VOLUNTEER')}>
                  Back to matches
                </Link>
              </div>
            </>
          )
        }}
      </Async>
    </div>
  )
}
