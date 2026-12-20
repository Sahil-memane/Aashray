import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeftRight, Flag, LocateFixed, MapPin, Navigation, Search } from 'lucide-react'
import { type GeoJSONSource, Map as MapLibreMap, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import {
  ApiClientError,
  createClaim,
  findOnRoute,
  getMapData,
  ITEM_LABELS,
  type MapData,
  type OnRouteItem,
} from '../../api/client'

setWorkerUrl(maplibreWorkerUrl)

type PlaceOption = { id: string; label: string; lat: number; lng: number }

const PLACES: PlaceOption[] = [
  { id: 'kothrud', label: 'Kothrud (Paud Rd)', lat: 18.5074, lng: 73.8077 },
  { id: 'aundh', label: 'Aundh (ITI Rd)', lat: 18.558, lng: 73.8075 },
  { id: 'baner', label: 'Baner', lat: 18.559, lng: 73.7868 },
  { id: 'warje', label: 'Warje', lat: 18.4865, lng: 73.8035 },
  { id: 'pimpri', label: 'Pimpri', lat: 18.6279, lng: 73.8009 },
  { id: 'shivajinagar', label: 'Shivajinagar', lat: 18.5308, lng: 73.8475 },
  { id: 'deccan', label: 'Deccan Gymkhana', lat: 18.5158, lng: 73.8415 },
  { id: 'swargate', label: 'Swargate', lat: 18.5018, lng: 73.8636 },
  { id: 'katraj', label: 'Katraj', lat: 18.4529, lng: 73.8652 },
  { id: 'yerwada', label: 'Yerwada', lat: 18.5529, lng: 73.8797 },
  { id: 'hadapsar', label: 'Hadapsar', lat: 18.5089, lng: 73.9259 },
  { id: 'viman_nagar', label: 'Viman Nagar', lat: 18.5679, lng: 73.9143 },
  { id: 'kharadi', label: 'Kharadi', lat: 18.5515, lng: 73.9348 },
]

const PRESETS: { label: string; fromId: string; toId: string }[] = [
  { label: 'Kothrud -> Hadapsar', fromId: 'kothrud', toId: 'hadapsar' },
  { label: 'Baner -> Hadapsar', fromId: 'baner', toId: 'hadapsar' },
  { label: 'Baner -> Kharadi', fromId: 'baner', toId: 'kharadi' },
  { label: 'Baner -> Yerwada', fromId: 'baner', toId: 'yerwada' },
  { label: 'Aundh -> Shivajinagar', fromId: 'aundh', toId: 'shivajinagar' },
  { label: 'Aundh -> Katraj', fromId: 'aundh', toId: 'katraj' },
  { label: 'Kothrud -> Katraj', fromId: 'kothrud', toId: 'katraj' },
  { label: 'Kothrud -> Swargate', fromId: 'kothrud', toId: 'swargate' },
]

const DETOUR_OPTIONS = [10, 15, 20] as const

function defaultIstTime(): string {
  const now = new Date()
  const ist = new Date(now.getTime() + (330 + now.getTimezoneOffset()) * 60000)
  const hh = String(ist.getHours()).padStart(2, '0')
  const mm = String(ist.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

function buildLineGeoJson(sLng: number, sLat: number, eLng: number, eLat: number) {
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: {
      type: 'LineString' as const,
      coordinates: [
        [sLng, sLat],
        [eLng, eLat],
      ],
    },
  }
}

export default function OnYourWayPage() {
  const mapKey = import.meta.env.VITE_MAP_KEY ?? ''
  const [fromId, setFromId] = useState('kothrud')
  const [toId, setToId] = useState('hadapsar')
  const [startLat, setStartLat] = useState(18.5074)
  const [startLng, setStartLng] = useState(73.8077)
  const [endLat, setEndLat] = useState(18.5089)
  const [endLng, setEndLng] = useState(73.9259)
  const [departTime, setDepartTime] = useState(defaultIstTime)
  const [maxDetour, setMaxDetour] = useState<number>(10)
  const [pickTarget, setPickTarget] = useState<'start' | 'end'>('start')
  const [mapData, setMapData] = useState<MapData>({ points: [], shelters: [], volunteers: [] })

  const [items, setItems] = useState<OnRouteItem[]>([])
  const [directMinutes, setDirectMinutes] = useState<number | null>(null)
  const [estimated, setEstimated] = useState(false)
  const [searched, setSearched] = useState(false)
  const [loading, setLoading] = useState(false)
  const [claiming, setClaiming] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const keys = useRef(new Map<string, string>())

  const mapContainerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const markersRef = useRef<Marker[]>([])
  const pickTargetRef = useRef<'start' | 'end'>(pickTarget)
  const coordsRef = useRef({ startLng, startLat, endLng, endLat })

  useEffect(() => {
    pickTargetRef.current = pickTarget
  }, [pickTarget])

  useEffect(() => {
    coordsRef.current = { startLng, startLat, endLng, endLat }
  }, [startLng, startLat, endLng, endLat])

  useEffect(() => {
    void getMapData().then(setMapData).catch(() => {})
  }, [])

  useEffect(() => {
    if (!mapKey || !mapContainerRef.current || mapRef.current) return
    const styleUrl = `https://maps.geo.ap-south-1.amazonaws.com/v2/styles/Standard/descriptor?key=${encodeURIComponent(mapKey)}`
    const instance = new MapLibreMap({
      container: mapContainerRef.current,
      style: styleUrl,
      center: [73.8567, 18.5204],
      zoom: 11.2,
    })
    instance.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    instance.on('load', () => {
      const c = coordsRef.current
      if (!instance.getSource('trip-corridor')) {
        instance.addSource('trip-corridor', {
          type: 'geojson',
          data: buildLineGeoJson(c.startLng, c.startLat, c.endLng, c.endLat),
        })
        instance.addLayer({
          id: 'trip-corridor-line',
          type: 'line',
          source: 'trip-corridor',
          paint: {
            'line-color': '#1D4ED8',
            'line-width': 3,
            'line-dasharray': [2, 2],
            'line-opacity': 0.85,
          },
        })
      }
    })
    instance.on('click', (ev) => {
      const lat = Number(ev.lngLat.lat.toFixed(4))
      const lng = Number(ev.lngLat.lng.toFixed(4))
      if (pickTargetRef.current === 'start') {
        setFromId('custom')
        setStartLat(lat)
        setStartLng(lng)
      } else {
        setToId('custom')
        setEndLat(lat)
        setEndLng(lng)
      }
    })
    mapRef.current = instance
    return () => {
      markersRef.current.forEach((m) => m.remove())
      markersRef.current = []
      instance.remove()
      mapRef.current = null
    }
  }, [mapKey])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    markersRef.current.forEach((m) => m.remove())
    markersRef.current = []

    const addMarker = (lng: number, lat: number, bg: string, text: string, title: string) => {
      const el = document.createElement('div')
      el.className = 'map-pin'
      el.style.background = bg
      el.textContent = text
      el.title = title
      markersRef.current.push(new Marker({ element: el }).setLngLat([lng, lat]).addTo(map))
    }

    for (const pt of mapData.points) {
      addMarker(pt.lng, pt.lat, '#0E5A43', `P:${pt.available_units}`, pt.name)
    }
    for (const sh of mapData.shelters) {
      addMarker(sh.lng, sh.lat, '#5B6660', `S:${sh.shortfall}`, sh.name)
    }
    addMarker(startLng, startLat, '#1D4ED8', 'Start', `Start (${startLat}, ${startLng})`)
    addMarker(endLng, endLat, '#B45309', 'Dest', `Destination (${endLat}, ${endLng})`)

    const src = map.getSource('trip-corridor') as GeoJSONSource | undefined
    if (src) {
      src.setData(buildLineGeoJson(startLng, startLat, endLng, endLat))
    }
  }, [mapData, startLat, startLng, endLat, endLng])

  function selectPlace(which: 'from' | 'to', id: string) {
    const found = PLACES.find((p) => p.id === id)
    if (which === 'from') {
      setFromId(id)
      if (found) {
        setStartLat(found.lat)
        setStartLng(found.lng)
      }
    } else {
      setToId(id)
      if (found) {
        setEndLat(found.lat)
        setEndLng(found.lng)
      }
    }
  }

  function applyPreset(from: string, to: string) {
    selectPlace('from', from)
    selectPlace('to', to)
  }

  function swapEnds() {
    setFromId(toId)
    setToId(fromId)
    setStartLat(endLat)
    setStartLng(endLng)
    setEndLat(startLat)
    setEndLng(startLng)
  }

  function useCurrentStart() {
    if (!navigator.geolocation) {
      setError('Location is not supported on this device.')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFromId('custom')
        setStartLat(Number(pos.coords.latitude.toFixed(4)))
        setStartLng(Number(pos.coords.longitude.toFixed(4)))
        setError('')
      },
      () => setError('Could not read your location. Pick an area or tap the map.'),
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
        const [hhRaw, mmRaw] = departTime.split(':').map(Number)
        const hh = Number.isFinite(hhRaw) ? hhRaw : 18
        const mm = Number.isFinite(mmRaw) ? mmRaw : 0
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm)
        if (d.getTime() < now.getTime()) d.setDate(d.getDate() + 1)
        departAt = d.toISOString()
      }
      const res = await findOnRoute(
        { lat: startLat, lng: startLng },
        { lat: endLat, lng: endLng },
        departAt,
        maxDetour,
      )
      setItems(res.items)
      setDirectMinutes(res.direct_minutes ?? null)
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
        <div className="row-between">
          <div>
            <h3>Find a delivery along a trip you are already making</h3>
            <p className="muted small">
              Computes live road detours via Amazon Location Service. Origin and destination are never saved.
            </p>
          </div>
          <span className="chip info">
            <Navigation aria-hidden="true" /> Live road routing
          </span>
        </div>

        <form className="route-builder" onSubmit={onSearch}>
          <div className="route-presets segmented" aria-label="Popular Pune route presets">
            {PRESETS.map((p) => {
              const active = fromId === p.fromId && toId === p.toId
              return (
                <button
                  key={p.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => applyPreset(p.fromId, p.toId)}
                >
                  {p.label}
                </button>
              )
            })}
          </div>

          <div className="route-endpoints">
            <label>
              From area
              <select value={fromId} onChange={(e) => selectPlace('from', e.target.value)}>
                {PLACES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
                <option value="custom">Custom / Map pin ({startLat}, {startLng})</option>
              </select>
            </label>

            <button
              type="button"
              className="route-swap"
              aria-label="Swap start and destination"
              onClick={swapEnds}
            >
              <ArrowLeftRight aria-hidden="true" /> Swap
            </button>

            <label>
              To area
              <select value={toId} onChange={(e) => selectPlace('to', e.target.value)}>
                {PLACES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
                <option value="custom">Custom / Map pin ({endLat}, {endLng})</option>
              </select>
            </label>
          </div>

          <div className="route-options">
            <label className="route-time">
              Depart at (IST)
              <input type="time" value={departTime} onChange={(e) => setDepartTime(e.target.value)} />
            </label>

            <div className="route-detour">
              <span className="route-detour-label">Max detour added</span>
              <div className="segmented" role="group" aria-label="Maximum extra detour minutes">
                {DETOUR_OPTIONS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    aria-pressed={maxDetour === mins}
                    onClick={() => setMaxDetour(mins)}
                  >
                    &lt;= {mins} min
                  </button>
                ))}
              </div>
            </div>
          </div>

          {mapKey && (
            <div className="route-map-wrap">
              <div className="route-map-controls" role="group" aria-label="Select start or destination on map">
                <button
                  type="button"
                  className="mode-start"
                  aria-pressed={pickTarget === 'start'}
                  onClick={() => setPickTarget('start')}
                >
                  <MapPin aria-hidden="true" /> Set start
                </button>
                <button
                  type="button"
                  className="mode-end"
                  aria-pressed={pickTarget === 'end'}
                  onClick={() => setPickTarget('end')}
                >
                  <Flag aria-hidden="true" /> Set destination
                </button>
                <button type="button" onClick={useCurrentStart}>
                  <LocateFixed aria-hidden="true" /> My location
                </button>
              </div>

              <div ref={mapContainerRef} className="route-map-canvas" />

              <div className="route-map-hint">
                <span>
                  Click anywhere on the map to place <strong>{pickTarget === 'start' ? 'Start' : 'Destination'}</strong>
                </span>
                <span className="muted">P = Pickup · S = Shelter</span>
              </div>
            </div>
          )}

          <div className="route-submit-row">
            <button className="primary" disabled={loading}>
              <Search aria-hidden="true" />
              {loading ? 'Calculating road detours...' : 'Find deliveries on my way'}
            </button>
            <details>
              <summary className="small muted">
                Coordinates ({startLat}, {startLng} -&gt; {endLat}, {endLng})
              </summary>
              <div className="inline-edit" style={{ marginTop: '10px' }}>
                <label style={{ flex: '1 1 120px' }}>
                  Start lat
                  <input
                    type="number"
                    step="0.0001"
                    min={-90}
                    max={90}
                    value={startLat}
                    onChange={(e) => {
                      setFromId('custom')
                      setStartLat(Number(e.target.value))
                    }}
                    required
                  />
                </label>
                <label style={{ flex: '1 1 120px' }}>
                  Start lng
                  <input
                    type="number"
                    step="0.0001"
                    min={-180}
                    max={180}
                    value={startLng}
                    onChange={(e) => {
                      setFromId('custom')
                      setStartLng(Number(e.target.value))
                    }}
                    required
                  />
                </label>
                <label style={{ flex: '1 1 120px' }}>
                  Dest lat
                  <input
                    type="number"
                    step="0.0001"
                    min={-90}
                    max={90}
                    value={endLat}
                    onChange={(e) => {
                      setToId('custom')
                      setEndLat(Number(e.target.value))
                    }}
                    required
                  />
                </label>
                <label style={{ flex: '1 1 120px' }}>
                  Dest lng
                  <input
                    type="number"
                    step="0.0001"
                    min={-180}
                    max={180}
                    value={endLng}
                    onChange={(e) => {
                      setToId('custom')
                      setEndLng(Number(e.target.value))
                    }}
                    required
                  />
                </label>
              </div>
            </details>
          </div>
        </form>
      </section>

      {error && (
        <p className="banner urgent" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="banner success" role="status">
          {notice}
        </p>
      )}

      {searched && (
        <section className="card">
          <div className="row-between">
            <div>
              <h3>Matches on your way ({items.length})</h3>
              {directMinutes !== null && (
                <p className="muted small">
                  Direct trip: ~{directMinutes} min · Showing detours &lt;= +{maxDetour} min
                </p>
              )}
            </div>
            {estimated ? (
              <span className="chip attention">Travel time estimated</span>
            ) : (
              <span className="chip success">Live road times</span>
            )}
          </div>
          {items.length === 0 ? (
            <div className="panel-stack">
              <p className="muted">
                Nothing on your way within +{maxDetour} extra minutes. Try increasing detour tolerance or check all ranked matches.
              </p>
              <a className="action-link" href="#/volunteer">
                See all matches
              </a>
            </div>
          ) : (
            <ul className="list">
              {items.map((item) => {
                const pair = `${item.bundle_id}:${item.request_id}`
                return (
                  <li key={pair} className="row-card">
                    <div className="row-between">
                      <strong>
                        {item.quantity} x {ITEM_LABELS[item.item_type]} -&gt; {item.shelter_name}
                      </strong>
                      <span className="chip success">+{item.extra_minutes} min detour</span>
                    </div>
                    <span className="small">
                      {item.reason}
                      {item.direct_minutes !== undefined && item.detour_minutes !== undefined
                        ? ` · Direct ${item.direct_minutes}m -> With stop ${item.detour_minutes}m`
                        : ''}
                    </span>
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
