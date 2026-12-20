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
  type Claim,
  type CollectionPoint,
  type Match,
  type Shelter,
} from '../../api/client'
import NotificationBanner from '../../components/NotificationBanner'
import { useLocation } from '../../hooks/useLocation'
import { usePolling } from '../../hooks/usePolling'

function directionsUrl(m: Match, origin?: { lat: number; lng: number }) {
  const place = (lat: number, lng: number) => `${lat},${lng}`
  const params = new URLSearchParams({ api: '1', travelmode: 'driving' })
  if (origin) {
    params.set('origin', place(origin.lat, origin.lng))
    params.set('waypoints', place(m.point_lat, m.point_lng))
  } else {
    params.set('origin', place(m.point_lat, m.point_lng))
  }
  params.set('destination', place(m.shelter_lat, m.shelter_lng))
  return `https://www.google.com/maps/dir/?${params.toString()}`
}

export default function VolunteerPage() {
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
  const location = useLocation()
  const { coords } = location
  // One key per bundle+request pair: retrying the same tap can never create a second claim.
  const keys = useRef(new Map<string, string>())

  const load = useCallback(async (keepMessages = false) => {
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
  }, [coords])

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
      setNotice(`Claimed ${m.quantity} × ${ITEM_LABELS[m.item_type]} for ${m.shelter_name}. Pick up at ${m.point_name}.`)
      void loadClaims()
    } catch (err) {
      if (err instanceof ApiClientError && err.status < 500 && err.status !== 429) keys.current.delete(pair)
      if (err instanceof ApiClientError && err.code === 'BUNDLE_TAKEN') setError('Just taken by another volunteer. The list has been refreshed.')
      else if (err instanceof ApiClientError && err.code === 'NEED_ALREADY_MET') setError('That need was just covered. The list has been refreshed.')
      else setError(err instanceof Error ? err.message : 'Could not claim this bundle.')
    } finally {
      setClaiming('')
      void load(true)
    }
  }

  const active = claims.filter((c) => ['CLAIMED', 'PICKED_UP', 'NEEDS_ATTENTION'].includes(c.status))
  const past = claims.filter((c) => c.status === 'DELIVERED' || c.status === 'RELEASED')
  const pointName = (id: string) => points.find((p) => p.point_id === id)?.name ?? id
  const shelterName = (id: string) => shelters.find((s) => s.shelter_id === id)?.name ?? id

  return (
    <div className="panel-stack">
      <div className="row-between">
        <h3>Best Matches For You</h3>
        <button type="button" disabled={loading} onClick={() => load()}>
          Refresh
        </button>
      </div>
      {error && <p className="banner error" role="alert">{error}</p>}
      {notice && <p className="banner ok" role="status">{notice}</p>}
      <NotificationBanner onChanged={() => { void loadClaims(); void load(true) }} />

      <section className="card">
        <h3>My Deliveries ({active.length})</h3>
        {!claimsLoaded ? (
          <p className="muted">Loading your deliveries...</p>
        ) : active.length === 0 ? (
          <p className="muted">Nothing claimed yet. Claim a bundle below to start a delivery.</p>
        ) : (
          <ul className="item-list">
            {active.map((c) => (
              <li key={c.claim_id}>
                <strong>{c.quantity} × {ITEM_LABELS[c.item_type]} → {shelterName(c.shelter_id)}</strong>
                <span>
                  <span className="badge">{c.status.replace('_', ' ')}</span> Pick up at {pointName(c.point_id)}
                </span>
                {c.reroute_reason && c.status !== 'NEEDS_ATTENTION' && (
                  <span className="muted small">Redirected: {c.reroute_reason}</span>
                )}
                {c.status === 'CLAIMED' && (
                  <div className="inline-edit">
                    <button type="button" className="primary" disabled={acting !== ''}
                      onClick={() => act(c, () => pickupClaim(c.claim_id), 'Marked as picked up. Head to the shelter.')}>
                      {acting === c.claim_id ? 'Working...' : 'Picked up'}
                    </button>
                    <button type="button" disabled={acting !== ''}
                      onClick={() => act(c, () => releaseClaim(c.claim_id), 'Released. The bundle is available again.')}>
                      Can&apos;t go
                    </button>
                  </div>
                )}
                {c.status === 'PICKED_UP' && (
                  <form className="inline-edit" onSubmit={(e) => {
                    e.preventDefault()
                    void act(c, () => deliverClaim(c.claim_id, codes[c.claim_id] ?? ''), 'Delivered. Thank you!')
                  }}>
                    <input inputMode="numeric" pattern="\d{4}" maxLength={4} required aria-label="4-digit handoff code"
                      placeholder="Code from caretaker" value={codes[c.claim_id] ?? ''}
                      onChange={(e) => setCodes((prev) => ({ ...prev, [c.claim_id]: e.target.value.replace(/\D/g, '') }))} />
                    <button className="primary" disabled={acting !== '' || (codes[c.claim_id] ?? '').length !== 4}>
                      {acting === c.claim_id ? 'Checking...' : 'Confirm delivery'}
                    </button>
                    <button type="button" disabled={acting !== ''}
                      onClick={() => act(c, () => releaseClaim(c.claim_id, 'Could not complete delivery'),
                        'Flagged. A coordinator will arrange the return.')}>
                      Can&apos;t deliver
                    </button>
                  </form>
                )}
                {c.status === 'NEEDS_ATTENTION' && (
                  <span className="muted small">Flagged for a coordinator. Keep the items safe until they contact you.</span>
                )}
              </li>
            ))}
          </ul>
        )}
        {past.length > 0 && (
          <p className="muted small">
            Completed: {past.filter((c) => c.status === 'DELIVERED').length} delivered ·{' '}
            {past.filter((c) => c.status === 'RELEASED').length} released
          </p>
        )}
      </section>

      <section className="card">
        <h3>Ranked Deliveries ({matches.length})</h3>
        <p className="muted small">
          Colder shelters and bigger loads rank higher. Trip times are estimated from straight-line distance.
        </p>
        {location.status === 'granted' ? (
          <p className="muted small">Ranked from your current location.</p>
        ) : location.status === 'unavailable' ? (
          <p className="muted small">Location is not available on this device, so distance to the pickup is not counted.</p>
        ) : (
          <div className="inline-edit">
            <button type="button" disabled={location.status === 'asking'} onClick={location.request}>
              {location.status === 'asking' ? 'Locating...' : 'Use my location'}
            </button>
            <span className="muted small">
              {location.status === 'denied'
                ? 'Location is off, so distance to the pickup is not counted.'
                : 'Optional. Used only to rank matches and never stored.'}
            </span>
          </div>
        )}
        {loading && matches.length === 0 ? (
          <p className="muted">Finding matches...</p>
        ) : matches.length === 0 ? (
          <p className="muted">No bundle fits an open need right now. Check back soon.</p>
        ) : (
          <ul className="item-list">
            {matches.map((m, index) => {
              const pair = `${m.bundle_id}:${m.request_id}`
              return (
                <li key={pair}>
                  <strong>#{index + 1} · {m.quantity} × {ITEM_LABELS[m.item_type]} → {m.shelter_name}</strong>
                  <span>{m.reason}</span>
                  <span className="muted small">
                    Pick up at {m.point_name} · about {m.distance_km} km · ~{m.trip_minutes} min (estimated) · score {m.score}
                  </span>
                  <div className="inline-edit">
                    <button type="button" className="primary" disabled={claiming !== ''} onClick={() => claim(m)}>
                      {claiming === pair ? 'Claiming...' : 'Claim'}
                    </button>
                    <a href={directionsUrl(m, coords)} target="_blank" rel="noreferrer">Directions</a>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
