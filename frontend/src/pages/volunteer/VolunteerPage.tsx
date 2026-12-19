import { useCallback, useEffect, useState } from 'react'
import {
  getBundles,
  getCollectionPoints,
  getRequests,
  getShelters,
  ITEM_LABELS,
  type Bundle,
  type CollectionPoint,
  type Shelter,
  type ShelterRequest,
} from '../../api/client'

export default function VolunteerPage() {
  const [bundles, setBundles] = useState<Bundle[]>([])
  const [requests, setRequests] = useState<ShelterRequest[]>([])
  const [points, setPoints] = useState<CollectionPoint[]>([])
  const [shelters, setShelters] = useState<Shelter[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [b, r, p, s] = await Promise.all([
        getBundles('AVAILABLE'),
        getRequests('OPEN'),
        getCollectionPoints(),
        getShelters(),
      ])
      setBundles(b)
      setRequests(r)
      setPoints(p)
      setShelters(s)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load deliveries.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const pointName = (id: string) => points.find((p) => p.point_id === id)?.name ?? id
  const shelterName = (id: string) => shelters.find((s) => s.shelter_id === id)?.name ?? id

  return (
    <div className="panel-stack">
      <div className="row-between">
        <h3>Available Stock &amp; Urgent Needs</h3>
        <button type="button" disabled={loading} onClick={load}>
          Refresh
        </button>
      </div>
      {error && <p className="banner error" role="alert">{error}</p>}

      <section className="card">
        <h3>Open Shelter Needs ({requests.length})</h3>
        {loading ? (
          <p className="muted">Loading needs...</p>
        ) : requests.length === 0 ? (
          <p className="muted">No open shelter requests right now.</p>
        ) : (
          <ul className="item-list">
            {requests.map((r) => (
              <li key={r.request_id}>
                <strong>{shelterName(r.shelter_id)}: {r.quantity_remaining} {ITEM_LABELS[r.item_type]}</strong>
                <span>{r.note ?? 'Open request'}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h3>Available Bundles ({bundles.length})</h3>
        {loading ? (
          <p className="muted">Loading bundles...</p>
        ) : bundles.length === 0 ? (
          <p className="muted">No bundles waiting for pickup.</p>
        ) : (
          <ul className="item-list">
            {bundles.map((b) => (
              <li key={b.bundle_id}>
                <strong>{b.quantity} × {ITEM_LABELS[b.item_type]}</strong>
                <span>Pickup: {pointName(b.point_id)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
