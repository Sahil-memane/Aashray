import { useCallback, useEffect, useRef, useState } from 'react'
import { Map as MapLibreMap, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'

setWorkerUrl(maplibreWorkerUrl)
import {
  getMapData,
  ITEM_LABELS,
  type ItemType,
  type MapData,
  type MapPoint,
  type MapShelter,
  type MapVolunteer,
  type Role,
} from '../../api/client'
import { usePolling } from '../../hooks/usePolling'

type Selection =
  | { kind: 'point'; data: MapPoint }
  | { kind: 'shelter'; data: MapShelter }
  | { kind: 'volunteer'; data: MapVolunteer }
  | null

const URGENCY_LABELS: Record<MapShelter['urgency_color'], { text: string; cls: string }> = {
  red: { text: 'Cold + shortfall', cls: 'badge badge-urgent' },
  amber: { text: 'Open shortfall', cls: 'badge badge-attention' },
  green: { text: 'Covered', cls: 'badge badge-success' },
}

const PIN_COLORS: Record<MapShelter['urgency_color'], string> = {
  red: '#922D23',
  amber: '#B45309',
  green: '#20553F',
}

function formatBreakdown(map: Record<string, number>) {
  const entries = Object.entries(map).filter(([, v]) => v > 0)
  if (entries.length === 0) return 'None'
  return entries.map(([k, v]) => `${v} ${ITEM_LABELS[k as ItemType] ?? k}`).join(', ')
}

export default function LiveMapPage({ role }: { role: Role }) {
  const mapKey = import.meta.env.VITE_MAP_KEY ?? ''
  const [data, setData] = useState<MapData>({ points: [], shelters: [], volunteers: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tileError, setTileError] = useState(false)
  const [mode, setMode] = useState<'map' | 'list'>(mapKey ? 'map' : 'list')
  const [showPoints, setShowPoints] = useState(true)
  const [showShelters, setShowShelters] = useState(true)
  const [showVolunteers, setShowVolunteers] = useState(role !== 'VOLUNTEER')
  const [selected, setSelected] = useState<Selection>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const markersRef = useRef<Marker[]>([])

  const refresh = useCallback(async () => {
    try {
      const next = await getMapData()
      setData(next)
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load map data.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])
  usePolling(refresh, 15000)

  // Initialize MapLibre once when in map mode and VITE_MAP_KEY is available
  useEffect(() => {
    if (mode !== 'map' || !mapKey || !containerRef.current || mapRef.current) return
    const styleUrl = `https://maps.geo.ap-south-1.amazonaws.com/v2/styles/Standard/descriptor?key=${encodeURIComponent(mapKey)}`
    const instance = new MapLibreMap({
      container: containerRef.current,
      style: styleUrl,
      center: [73.8567, 18.5204],
      zoom: 11.2,
    })
    instance.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    instance.once('load', () => {
      setTileError(false)
    })
    instance.on('error', (event) => {
      console.error('MapLibre error:', event.error ?? event)
      setTileError(true)
    })
    mapRef.current = instance
    return () => {
      markersRef.current.forEach((m) => m.remove())
      markersRef.current = []
      instance.remove()
      mapRef.current = null
    }
  }, [mode, mapKey])

  // Sync markers onto MapLibre instance
  useEffect(() => {
    const map = mapRef.current
    if (!map || mode !== 'map') return
    markersRef.current.forEach((m) => m.remove())
    markersRef.current = []

    const addPin = (lng: number, lat: number, bg: string, label: string, onSelect: () => void) => {
      const el = document.createElement('button')
      el.type = 'button'
      el.className = 'map-pin'
      el.style.background = bg
      el.textContent = label
      el.setAttribute('aria-label', label)
      el.onclick = onSelect
      const marker = new Marker({ element: el }).setLngLat([lng, lat]).addTo(map)
      markersRef.current.push(marker)
    }

    if (showPoints) {
      for (const pt of data.points) {
        addPin(pt.lng, pt.lat, '#155443', `P:${pt.available_units}`, () =>
          setSelected({ kind: 'point', data: pt }),
        )
      }
    }
    if (showShelters) {
      for (const sh of data.shelters) {
        addPin(sh.lng, sh.lat, PIN_COLORS[sh.urgency_color], `S:${sh.shortfall}`, () =>
          setSelected({ kind: 'shelter', data: sh }),
        )
      }
    }
    if (showVolunteers && role !== 'VOLUNTEER') {
      for (const vol of data.volunteers) {
        addPin(vol.lng, vol.lat, '#204D80', `V:${vol.quantity}`, () =>
          setSelected({ kind: 'volunteer', data: vol }),
        )
      }
    }
  }, [data, mode, showPoints, showShelters, showVolunteers, role])

  const homePath = `/${role.toLowerCase()}`

  return (
    <div className="panel-stack">
      <div className="row-between">
        <div className="tab-row">
          <button
            type="button"
            className={mode === 'map' ? 'active' : ''}
            disabled={!mapKey}
            onClick={() => setMode('map')}
          >
            Map view
          </button>
          <button type="button" className={mode === 'list' ? 'active' : ''} onClick={() => setMode('list')}>
            List view
          </button>
        </div>
        <button type="button" disabled={loading} onClick={refresh}>
          Refresh
        </button>
      </div>

      <div className="tab-row" role="group" aria-label="Map layers">
        <button
          type="button"
          className={showPoints ? 'active' : ''}
          onClick={() => setShowPoints((v) => !v)}
        >
          Collection points ({data.points.length})
        </button>
        <button
          type="button"
          className={showShelters ? 'active' : ''}
          onClick={() => setShowShelters((v) => !v)}
        >
          Shelters ({data.shelters.length})
        </button>
        {role !== 'VOLUNTEER' && (
          <button
            type="button"
            className={showVolunteers ? 'active' : ''}
            onClick={() => setShowVolunteers((v) => !v)}
          >
            Active volunteers ({data.volunteers.length})
          </button>
        )}
      </div>

      {!mapKey && (
        <p className="banner">Map API key not configured; showing accessible live list.</p>
      )}
      {tileError && mode === 'map' && (
        <p className="banner">Map tiles could not load. Switch to List view for full details.</p>
      )}
      {error && (
        <p className="banner error" role="alert">
          {error}
        </p>
      )}

      <div className="legend small muted">
        <span><span className="dot" style={{ background: '#155443' }} /> Collection point (units)</span>
        <span><span className="dot" style={{ background: '#922D23' }} /> Cold + shortfall</span>
        <span><span className="dot" style={{ background: '#B45309' }} /> Shortfall</span>
        <span><span className="dot" style={{ background: '#20553F' }} /> Covered</span>
        {role !== 'VOLUNTEER' && (
          <span><span className="dot" style={{ background: '#204D80' }} /> Active volunteer</span>
        )}
      </div>

      {mode === 'map' && mapKey && (
        <div className="map-shell">
          <div ref={containerRef} className="map-canvas" />
        </div>
      )}

      {selected && (
        <section className="card" aria-live="polite">
          <div className="row-between">
            <strong>
              {selected.kind === 'point'
                ? selected.data.name
                : selected.kind === 'shelter'
                  ? selected.data.name
                  : `${selected.data.quantity} x ${ITEM_LABELS[selected.data.item_type]} -> ${selected.data.shelter_name}`}
            </strong>
            <button type="button" onClick={() => setSelected(null)}>
              Close
            </button>
          </div>
          {selected.kind === 'point' && (
            <>
              <span className="small muted">{selected.data.address}, {selected.data.city}</span>
              <span className="small">Available stock: {selected.data.available_units} units ({formatBreakdown(selected.data.breakdown)})</span>
              {role === 'COORDINATOR' && <a href="#/coordinator/stock">View stock</a>}
            </>
          )}
          {selected.kind === 'shelter' && (
            <>
              <span className={URGENCY_LABELS[selected.data.urgency_color].cls}>
                {URGENCY_LABELS[selected.data.urgency_color].text}
              </span>
              <span className="small muted">{selected.data.address}, {selected.data.city}</span>
              <span className="small">
                Shortfall: {selected.data.shortfall} units ({formatBreakdown(selected.data.items_needed)}) ·{' '}
                {selected.data.tonight_min_c === null ? 'Forecast unavailable' : `${selected.data.tonight_min_c}°C tonight`}
              </span>
              <a href={`#${homePath === '/volunteer' ? '/volunteer' : `${homePath}/requests`}`}>Open requests</a>
            </>
          )}
          {selected.kind === 'volunteer' && (
            <>
              <span className="badge badge-transit">{selected.data.status.replace('_', ' ')}</span>
              <span className="small">
                From {selected.data.point_name} · Last seen {selected.data.age_seconds}s ago
              </span>
              <a href={`#${role === 'COORDINATOR' ? '/coordinator' : '/shelter/incoming'}`}>View delivery</a>
            </>
          )}
        </section>
      )}

      {(mode === 'list' || showShelters) && (
        <section className="card">
          <h3>Live place &amp; delivery summary</h3>
          {loading ? (
            <p className="muted">Loading map data...</p>
          ) : (
            <ul className="item-list">
              {showPoints &&
                data.points.map((pt) => (
                  <li key={pt.point_id}>
                    <div className="row-between">
                      <strong>{pt.name} (Point)</strong>
                      <span className="badge badge-success">{pt.available_units} available</span>
                    </div>
                    <span className="small muted">
                      {pt.address} · {formatBreakdown(pt.breakdown)}
                    </span>
                  </li>
                ))}
              {showShelters &&
                data.shelters.map((sh) => {
                  const badge = URGENCY_LABELS[sh.urgency_color]
                  return (
                    <li key={sh.shelter_id}>
                      <div className="row-between">
                        <strong>{sh.name} (Shelter)</strong>
                        <span className={badge.cls}>{badge.text}</span>
                      </div>
                      <span className="small">
                        {sh.shortfall} needed ({formatBreakdown(sh.items_needed)}) ·{' '}
                        {sh.tonight_min_c === null ? 'Forecast unavailable' : `${sh.tonight_min_c}°C tonight`}
                      </span>
                    </li>
                  )
                })}
              {showVolunteers &&
                role !== 'VOLUNTEER' &&
                data.volunteers.map((v) => (
                  <li key={v.claim_id}>
                    <div className="row-between">
                      <strong>
                        Volunteer: {v.quantity} x {ITEM_LABELS[v.item_type]} -&gt; {v.shelter_name}
                      </strong>
                      <span className="badge badge-transit">Last seen {v.age_seconds}s ago</span>
                    </div>
                    <span className="small muted">
                      From {v.point_name} · {v.status.replace('_', ' ')}
                    </span>
                  </li>
                ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
