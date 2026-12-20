import { useRef, useState, type FormEvent } from 'react'
import {
  ApiClientError,
  createClaim,
  findOnRoute,
  ITEM_LABELS,
  type OnRouteItem,
} from '../../api/client'

const PRESETS = [
  {
    label: 'Kothrud -> Hadapsar',
    startLat: 18.5074,
    startLng: 73.8077,
    endLat: 18.5089,
    endLng: 73.9259,
  },
  {
    label: 'Aundh -> Shivajinagar',
    startLat: 18.558,
    startLng: 73.8075,
    endLat: 18.5308,
    endLng: 73.8475,
  },
]

export default function OnYourWayPage() {
  const [startLat, setStartLat] = useState(18.5074)
  const [startLng, setStartLng] = useState(73.8077)
  const [endLat, setEndLat] = useState(18.5089)
  const [endLng, setEndLng] = useState(73.9259)
  const [departTime, setDepartTime] = useState('18:00')
  const [items, setItems] = useState<OnRouteItem[]>([])
  const [estimated, setEstimated] = useState(false)
  const [searched, setSearched] = useState(false)
  const [loading, setLoading] = useState(false)
  const [claiming, setClaiming] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const keys = useRef(new Map<string, string>())

  function useCurrentStart() {
    if (!navigator.geolocation) {
      setError('Location is not supported on this device.')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setStartLat(Number(pos.coords.latitude.toFixed(4)))
        setStartLng(Number(pos.coords.longitude.toFixed(4)))
        setError('')
      },
      () => setError('Could not read your location. Enter coordinates or pick a preset.'),
      { timeout: 8000 },
    )
  }

  async function onSearch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError('')
    setNotice('')
    try {
      let departAt: string | undefined
      if (departTime) {
        const now = new Date()
        const [hh, mm] = departTime.split(':').map(Number)
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh || 18, mm || 0)
        if (d.getTime() < now.getTime()) d.setDate(d.getDate() + 1)
        departAt = d.toISOString()
      }
      const res = await findOnRoute(
        { lat: startLat, lng: startLng },
        { lat: endLat, lng: endLng },
        departAt,
      )
      setItems(res.items)
      setEstimated(res.estimated)
      setSearched(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not search along your route.')
    } finally {
      setLoading(false)
    }
  }

  async function onClaim(item: OnRouteItem) {
    const pair = `${item.bundle_id}:${item.request_id}`
    if (!keys.current.has(pair)) keys.current.set(pair, crypto.randomUUID())
    setClaiming(pair)
    setError('')
    setNotice('')
    try {
      await createClaim(item.bundle_id, item.request_id, keys.current.get(pair)!)
      setNotice(`Claimed ${item.quantity} x ${ITEM_LABELS[item.item_type]} (+${item.extra_minutes} min).`)
      window.location.hash = '/volunteer/deliveries'
    } catch (err) {
      if (err instanceof ApiClientError && err.status < 500 && err.status !== 429) {
        keys.current.delete(pair)
      }
      setError(err instanceof Error ? err.message : 'Could not claim this delivery.')
    } finally {
      setClaiming('')
    }
  }

  return (
    <div className="panel-stack">
      <section className="card">
        <h3>Find a delivery along a trip you are already making</h3>
        <p className="muted small">
          Matches bundles adding 10 minutes or less to your route. Start and destination coordinates are not stored.
        </p>
        <div className="tab-row">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setStartLat(p.startLat)
                setStartLng(p.startLng)
                setEndLat(p.endLat)
                setEndLng(p.endLng)
              }}
            >
              {p.label}
            </button>
          ))}
          <button type="button" onClick={useCurrentStart}>
            Use my location as start
          </button>
        </div>

        <form className="form-grid" onSubmit={onSearch}>
          <div className="inline-edit">
            <label style={{ flex: '1 1 140px' }}>
              Start latitude
              <input
                type="number"
                step="0.0001"
                min={-90}
                max={90}
                value={startLat}
                onChange={(e) => setStartLat(Number(e.target.value))}
                required
              />
            </label>
            <label style={{ flex: '1 1 140px' }}>
              Start longitude
              <input
                type="number"
                step="0.0001"
                min={-180}
                max={180}
                value={startLng}
                onChange={(e) => setStartLng(Number(e.target.value))}
                required
              />
            </label>
          </div>
          <div className="inline-edit">
            <label style={{ flex: '1 1 140px' }}>
              Destination latitude
              <input
                type="number"
                step="0.0001"
                min={-90}
                max={90}
                value={endLat}
                onChange={(e) => setEndLat(Number(e.target.value))}
                required
              />
            </label>
            <label style={{ flex: '1 1 140px' }}>
              Destination longitude
              <input
                type="number"
                step="0.0001"
                min={-180}
                max={180}
                value={endLng}
                onChange={(e) => setEndLng(Number(e.target.value))}
                required
              />
            </label>
          </div>
          <label>
            Depart at (IST)
            <input type="time" value={departTime} onChange={(e) => setDepartTime(e.target.value)} />
          </label>
          <button className="primary" disabled={loading}>
            {loading ? 'Checking road times...' : 'Find deliveries'}
          </button>
        </form>
      </section>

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

      {searched && (
        <section className="card">
          <div className="row-between">
            <h3>Matches on your way ({items.length})</h3>
            {estimated && <span className="badge badge-attention">Travel time estimated</span>}
          </div>
          {items.length === 0 ? (
            <div className="panel-stack">
              <p className="muted">Nothing on your way right now within 10 extra minutes.</p>
              <a className="action-link" href="#/volunteer">
                See all matches
              </a>
            </div>
          ) : (
            <ul className="item-list">
              {items.slice(0, 3).map((item) => {
                const pair = `${item.bundle_id}:${item.request_id}`
                return (
                  <li key={pair}>
                    <div className="row-between">
                      <strong>
                        {item.quantity} x {ITEM_LABELS[item.item_type]} -&gt; {item.shelter_name}
                      </strong>
                      <span className="badge badge-success">+{item.extra_minutes} min</span>
                    </div>
                    <span className="small">{item.reason}</span>
                    <ol className="stops">
                      {item.stops.map((stop, idx) => (
                        <li key={idx}>{stop}</li>
                      ))}
                    </ol>
                    <button
                      type="button"
                      className="primary"
                      disabled={claiming !== ''}
                      onClick={() => onClaim(item)}
                    >
                      {claiming === pair ? 'Claiming...' : 'Claim delivery'}
                    </button>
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

