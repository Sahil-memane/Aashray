import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ApiClientError,
  createClaim,
  deliverClaim,
  getClaims,
  getCollectionPoints,
  getMatches,
  getShelters,
  ITEM_LABELS,
  pickupClaim,
  releaseClaim,
  shareClaimLocation,
  type Claim,
  type ClaimStatus,
  type CollectionPoint,
  type Match,
  type Shelter,
} from '../../api/client'
import NotificationBanner from '../../components/NotificationBanner'
import { useLocation } from '../../hooks/useLocation'
import { usePolling } from '../../hooks/usePolling'

function directionsUrl(
  pointLat: number,
  pointLng: number,
  shelterLat: number,
  shelterLng: number,
  origin?: { lat: number; lng: number },
) {
  const place = (lat: number, lng: number) => `${lat},${lng}`
  const params = new URLSearchParams({ api: '1', travelmode: 'driving' })
  if (origin) {
    params.set('origin', place(origin.lat, origin.lng))
    params.set('waypoints', place(pointLat, pointLng))
  } else {
    params.set('origin', place(pointLat, pointLng))
  }
  params.set('destination', place(shelterLat, shelterLng))
  return `https://www.google.com/maps/dir/?${params.toString()}`
}

function statusBadge(status: ClaimStatus): { label: string; cls: string } {
  switch (status) {
    case 'CLAIMED':
      return { label: 'Awaiting pickup', cls: 'badge badge-attention' }
    case 'PICKED_UP':
      return { label: 'In transit', cls: 'badge badge-transit' }
    case 'NEEDS_ATTENTION':
      return { label: 'Needs attention', cls: 'badge badge-urgent' }
    case 'DELIVERED':
      return { label: 'Delivered', cls: 'badge badge-success' }
    case 'RELEASED':
      return { label: 'Released', cls: 'badge badge-neutral' }
  }
}

export default function VolunteerPage({ view }: { view: 'find' | 'deliveries' }) {
  const [matches, setMatches] = useState<Match[]>([])
  const [points, setPoints] = useState<CollectionPoint[]>([])
  const [shelters, setShelters] = useState<Shelter[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [claiming, setClaiming] = useState('')
  const [claims, setClaims] = useState<Claim[]>([])
  const [claimsLoaded, setClaimsLoaded] = useState(false)
  const [acting, setActing] = useState('')
  const [codes, setCodes] = useState<Record<string, string>>({})
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [releasingId, setReleasingId] = useState<string | null>(null)
  const [filter, setFilter] = useState<'active' | 'completed'>('active')
  const [sharingLocation, setSharingLocation] = useState(false)
  const [shareNote, setShareNote] = useState('')
  const location = useLocation()
  const { coords } = location
  // One key per bundle+request pair: retrying the same tap can never create a second claim.
  const keys = useRef(new Map<string, string>())

  const load = useCallback(
    async (keepMessages = false) => {
      setLoading(true)
      if (!keepMessages) setError('')
      try {
        const [m, p, s] = await Promise.all([getMatches(coords), getCollectionPoints(), getShelters()])
        setMatches(m.items)
        setPoints(p)
        setShelters(s)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load deliveries.')
      } finally {
        setLoading(false)
      }
    },
    [coords],
  )

  useEffect(() => {
    void load()
  }, [load])

  const loadClaims = useCallback(async () => {
    try {
      setClaims(await getClaims())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh your deliveries.')
    } finally {
      setClaimsLoaded(true)
    }
  }, [])

  useEffect(() => {
    void loadClaims()
  }, [loadClaims])
  usePolling(loadClaims, 5000)

  async function act(claim: Claim, run: () => Promise<unknown>, done: string) {
    setActing(claim.claim_id)
    setError('')
    setNotice('')
    try {
      await run()
      setNotice(done)
      setCodes((prev) => ({ ...prev, [claim.claim_id]: '' }))
      setReleasingId(null)
    } catch (err) {
      setError(err instanceof ApiClientError || err instanceof Error ? err.message : 'That did not work.')
    } finally {
      setActing('')
      void loadClaims()
      void load(true)
    }
  }

  async function claim(m: Match) {
    const pair = `${m.bundle_id}:${m.request_id}`
    if (!keys.current.has(pair)) keys.current.set(pair, crypto.randomUUID())
    setClaiming(pair)
    setError('')
    setNotice('')
    try {
      await createClaim(m.bundle_id, m.request_id, keys.current.get(pair)!)
      setNotice(`Claimed ${m.quantity} x ${ITEM_LABELS[m.item_type]} for ${m.shelter_name}. Pick up at ${m.point_name}.`)
      window.location.hash = '/volunteer/deliveries'
      void loadClaims()
    } catch (err) {
      if (err instanceof ApiClientError && err.status < 500 && err.status !== 429) keys.current.delete(pair)
      if (err instanceof ApiClientError && err.code === 'BUNDLE_TAKEN') {
        setError('Just taken by another volunteer. The list has been refreshed.')
      } else if (err instanceof ApiClientError && err.code === 'NEED_ALREADY_MET') {
        setError('This need is already covered. The list has been refreshed.')
      } else {
        setError(err instanceof Error ? err.message : 'Could not claim this bundle.')
      }
    } finally {
      setClaiming('')
      void load(true)
    }
  }

  const active = claims.filter((c) => ['CLAIMED', 'PICKED_UP', 'NEEDS_ATTENTION'].includes(c.status))
  const liveTrackClaim = claims.find((c) => c.status === 'CLAIMED' || c.status === 'PICKED_UP')
  const past = claims.filter((c) => c.status === 'DELIVERED' || c.status === 'RELEASED')

  const pushLiveLocation = useCallback(() => {
    if (!sharingLocation || !liveTrackClaim || typeof navigator === 'undefined' || !navigator.geolocation) {
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void shareClaimLocation(liveTrackClaim.claim_id, pos.coords.latitude, pos.coords.longitude)
          .then(() => {
            setShareNote(`Shared at ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST (foreground only).`)
          })
          .catch((err) => {
            if (err instanceof ApiClientError && err.status === 429) return
            setShareNote('Could not send location right now.')
          })
      },
      () => {
        setSharingLocation(false)
        setShareNote('Location permission denied; sharing stopped.')
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 15000 },
    )
  }, [sharingLocation, liveTrackClaim])

  useEffect(() => {
    if (sharingLocation && liveTrackClaim) {
      pushLiveLocation()
    }
  }, [sharingLocation, liveTrackClaim, pushLiveLocation])

  usePolling(pushLiveLocation, 20000)
  const shownClaims = filter === 'active' ? active : past
  const pointById = (id: string) => points.find((p) => p.point_id === id)
  const shelterById = (id: string) => shelters.find((s) => s.shelter_id === id)

  return (
    <div className="panel-stack">
      <div className="row-between">
        <div className="inline-edit">
          <a href={view === 'find' ? '#/volunteer/deliveries' : '#/volunteer'}>
            {view === 'find' ? `My deliveries (${active.length})` : 'Find deliveries'}
          </a>
          <a href="#/volunteer/on-your-way">Find one on my way</a>
        </div>
        <button type="button" disabled={loading} onClick={() => load()}>
          Refresh
        </button>
      </div>
      {error && (
        <p className="banner error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="banner ok" role="status">
          {notice}
        </p>
      )}
      <NotificationBanner
        onChanged={() => {
          void loadClaims()
          void load(true)
        }}
      />

      {view === 'find' && active.length > 0 && (
        <div className="card">
          <div className="row-between">
            <div>
              <strong>You have {active.length} active {active.length === 1 ? 'delivery' : 'deliveries'}</strong>
              <div className="muted small">Resume pickup or shelter handoff.</div>
            </div>
            <a className="action-link" href="#/volunteer/deliveries">
              Resume delivery
            </a>
          </div>
        </div>
      )}

      {view === 'deliveries' && (
        <section className="card">
          <div className="row-between">
            <div className="tab-row" role="tablist" aria-label="Delivery status filter">
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'active'}
                className={filter === 'active' ? 'active' : ''}
                onClick={() => setFilter('active')}
              >
                Active ({active.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'completed'}
                className={filter === 'completed' ? 'active' : ''}
                onClick={() => setFilter('completed')}
              >
                Completed ({past.length})
              </button>
            </div>
          </div>

          {liveTrackClaim && (
            <div className="review-box">
              <div className="row-between">
                <div>
                  <strong>Share my location (opt-in)</strong>
                  <div className="muted small">
                    Shares your position every 20s only while this delivery is active and the app stays open.
                  </div>
                </div>
                <button
                  type="button"
                  className={sharingLocation ? 'primary' : ''}
                  onClick={() => {
                    setShareNote('')
                    setSharingLocation((v) => !v)
                  }}
                >
                  {sharingLocation ? 'Stop sharing' : 'Share my location'}
                </button>
              </div>
              {shareNote && <span className="small muted">{shareNote}</span>}
            </div>
          )}

          {!claimsLoaded ? (
            <p className="muted">Loading your deliveries...</p>
          ) : shownClaims.length === 0 ? (
            <div className="panel-stack">
              <p className="muted">
                {filter === 'active'
                  ? 'No active deliveries right now.'
                  : 'Completed and released deliveries will appear here.'}
              </p>
              {filter === 'active' && (
                <a className="action-link" href="#/volunteer">
                  Find deliveries
                </a>
              )}
            </div>
          ) : (
            <ul className="item-list">
              {shownClaims.map((c) => {
                const pt = pointById(c.point_id)
                const sh = shelterById(c.shelter_id)
                const badge = statusBadge(c.status)
                const locked = (c.failed_code_attempts ?? 0) >= 5
                return (
                  <li key={c.claim_id}>
                    <div className="row-between">
                      <strong>
                        {c.quantity} x {ITEM_LABELS[c.item_type]} -&gt; {sh?.name ?? c.shelter_id}
                      </strong>
                      <span className={badge.cls}>{badge.label}</span>
                    </div>
                    <div className="timeline" aria-label="Delivery progress">
                      <span className="step-done">1. Claimed</span>
                      <span>-&gt;</span>
                      <span className={c.status === 'PICKED_UP' || c.status === 'DELIVERED' ? 'step-done' : ''}>
                        2. Picked up
                      </span>
                      <span>-&gt;</span>
                      <span className={c.status === 'DELIVERED' ? 'step-done' : ''}>3. Delivered</span>
                    </div>
                    <span className="small">
                      Pickup: {pt?.name ?? c.point_id}
                      {pt?.address ? ` (${pt.address})` : ''}
                    </span>
                    <span className="small">
                      Dropoff: {sh?.name ?? c.shelter_id}
                      {sh?.address ? ` (${sh.address})` : ''}
                    </span>
                    {pt && sh && (c.status === 'CLAIMED' || c.status === 'PICKED_UP') && (
                      <a
                        href={directionsUrl(pt.lat, pt.lng, sh.lat, sh.lng, coords)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Directions in Google Maps
                      </a>
                    )}
                    {c.reroute_reason && c.status !== 'NEEDS_ATTENTION' && (
                      <span className="banner">Destination changed: {c.reroute_reason}</span>
                    )}

                    {c.status === 'CLAIMED' && (
                      <div className="panel-stack">
                        <div className="inline-edit">
                          <button
                            type="button"
                            className="primary"
                            disabled={acting !== ''}
                            onClick={() =>
                              act(c, () => pickupClaim(c.claim_id), 'Marked as picked up. Head to the shelter.')
                            }
                          >
                            {acting === c.claim_id ? 'Working...' : 'Mark picked up'}
                          </button>
                          <button
                            type="button"
                            disabled={acting !== ''}
                            onClick={() => setReleasingId(releasingId === c.claim_id ? null : c.claim_id)}
                          >
                            Release delivery
                          </button>
                        </div>
                        {releasingId === c.claim_id && (
                          <form
                            className="inline-edit"
                            onSubmit={(e) => {
                              e.preventDefault()
                              void act(
                                c,
                                () => releaseClaim(c.claim_id, (reasons[c.claim_id] ?? '').trim() || undefined),
                                'Released. The bundle is available again.',
                              )
                            }}
                          >
                            <input
                              maxLength={200}
                              aria-label="Reason for releasing delivery"
                              placeholder="Optional reason (e.g. Vehicle issue)"
                              value={reasons[c.claim_id] ?? ''}
                              onChange={(e) => setReasons((prev) => ({ ...prev, [c.claim_id]: e.target.value }))}
                            />
                            <button type="submit" disabled={acting !== ''}>
                              Confirm release
                            </button>
                          </form>
                        )}
                      </div>
                    )}

                    {c.status === 'PICKED_UP' && (
                      <div className="panel-stack">
                        {locked ? (
                          <p className="banner error">
                            Handoff code locked after 5 wrong attempts. Contact the coordinator.
                          </p>
                        ) : (
                          <form
                            className="inline-edit"
                            onSubmit={(e) => {
                              e.preventDefault()
                              void act(c, () => deliverClaim(c.claim_id, codes[c.claim_id] ?? ''), 'Delivered. Thank you!')
                            }}
                          >
                            <input
                              inputMode="numeric"
                              pattern="\d{4}"
                              maxLength={4}
                              required
                              aria-label="4-digit handoff code"
                              placeholder="4-digit handoff code from caretaker"
                              value={codes[c.claim_id] ?? ''}
                              onChange={(e) =>
                                setCodes((prev) => ({ ...prev, [c.claim_id]: e.target.value.replace(/\D/g, '') }))
                              }
                            />
                            <button
                              className="primary"
                              disabled={acting !== '' || (codes[c.claim_id] ?? '').length !== 4}
                            >
                              {acting === c.claim_id ? 'Checking...' : 'Confirm handoff'}
                            </button>
                          </form>
                        )}
                        <div className="inline-edit">
                          <button
                            type="button"
                            disabled={acting !== ''}
                            onClick={() => setReleasingId(releasingId === c.claim_id ? null : c.claim_id)}
                          >
                            Can&apos;t deliver
                          </button>
                        </div>
                        {releasingId === c.claim_id && (
                          <form
                            className="inline-edit"
                            onSubmit={(e) => {
                              e.preventDefault()
                              void act(
                                c,
                                () =>
                                  releaseClaim(
                                    c.claim_id,
                                    (reasons[c.claim_id] ?? '').trim() || 'Could not complete delivery',
                                  ),
                                'Flagged. A coordinator will arrange the return.',
                              )
                            }}
                          >
                            <input
                              maxLength={200}
                              aria-label="Reason you cannot deliver"
                              placeholder="Reason (e.g. Road closed)"
                              value={reasons[c.claim_id] ?? ''}
                              onChange={(e) => setReasons((prev) => ({ ...prev, [c.claim_id]: e.target.value }))}
                            />
                            <button type="submit" disabled={acting !== ''}>
                              Flag for coordinator
                            </button>
                          </form>
                        )}
                      </div>
                    )}

                    {c.status === 'NEEDS_ATTENTION' && (
                      <span className="muted small">
                        Flagged for a coordinator. Keep the items safe until they arrange return.
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {view === 'find' && (
        <section className="card">
          <h3>Suggested deliveries ({matches.length})</h3>
          <p className="muted small">
            Colder shelters and larger loads rank higher. Travel time estimated from straight-line distance.
          </p>
          {location.status === 'granted' ? (
            <p className="muted small">Ranked from your current location.</p>
          ) : location.status === 'unavailable' ? (
            <p className="muted small">
              Location is unavailable on this device, so distance to pickup is omitted.
            </p>
          ) : (
            <div className="inline-edit">
              <button type="button" disabled={location.status === 'asking'} onClick={location.request}>
                {location.status === 'asking' ? 'Locating...' : 'Use my location'}
              </button>
              <span className="muted small">
                {location.status === 'denied'
                  ? 'Location denied; ranking without distance to pickup.'
                  : 'Optional. Improves travel estimates and is never stored.'}
              </span>
            </div>
          )}
          {loading && matches.length === 0 ? (
            <p className="muted">Finding matches...</p>
          ) : matches.length === 0 ? (
            <div className="panel-stack">
              <p className="muted">No matching bundles right now.</p>
              <button type="button" onClick={() => load()}>
                Refresh matches
              </button>
            </div>
          ) : (
            <ul className="item-list">
              {matches.map((m, index) => {
                const pair = `${m.bundle_id}:${m.request_id}`
                return (
                  <li key={pair}>
                    <div className="row-between">
                      <strong>
                        #{index + 1} · {m.quantity} x {ITEM_LABELS[m.item_type]} -&gt; {m.shelter_name}
                      </strong>
                      {m.tonight_min_c === null ? (
                        <span className="badge badge-attention">Forecast unavailable</span>
                      ) : (
                        <span className="badge badge-transit">{m.tonight_min_c}°C tonight</span>
                      )}
                    </div>
                    <span>{m.reason}</span>
                    <span className="muted small">
                      Pickup: {m.point_name} · {m.distance_km} km · ~{m.trip_minutes} min (Travel time estimated) ·{' '}
                      {m.quantity_short} needed
                    </span>
                    <details className="match-review">
                      <summary>View match</summary>
                      <ol className="stops">
                        <li>Pick up at {m.point_name}</li>
                        <li>Deliver to {m.shelter_name}</li>
                      </ol>
                      <div className="inline-edit">
                        <button type="button" className="primary" disabled={claiming !== ''} onClick={() => claim(m)}>
                          {claiming === pair ? 'Claiming...' : 'Claim delivery'}
                        </button>
                        <a href={directionsUrl(m.point_lat, m.point_lng, m.shelter_lat, m.shelter_lng, coords)} target="_blank" rel="noreferrer">
                          Directions
                        </a>
                      </div>
                    </details>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
