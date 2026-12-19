import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  createBundle,
  createCollectionPoint,
  createShelter,
  getBundles,
  getCollectionPoints,
  getRequests,
  getShelters,
  ITEM_LABELS,
  type Bundle,
  type CollectionPoint,
  type ItemType,
  type Shelter,
  type ShelterRequest,
} from '../../api/client'

export default function CoordinatorPage() {
  const [shelters, setShelters] = useState<Shelter[]>([])
  const [points, setPoints] = useState<CollectionPoint[]>([])
  const [bundles, setBundles] = useState<Bundle[]>([])
  const [requests, setRequests] = useState<ShelterRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [statusMsg, setStatusMsg] = useState('')
  const [tab, setTab] = useState<'stock' | 'places'>('stock')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [s, p, b, r] = await Promise.all([
        getShelters(),
        getCollectionPoints(),
        getBundles('AVAILABLE'),
        getRequests('OPEN'),
      ])
      setShelters(s)
      setPoints(p)
      setBundles(b)
      setRequests(r)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load coordinator data.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function onCreateBundle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const fd = new FormData(form)
    setBusy(true)
    setError('')
    setStatusMsg('')
    try {
      const created = await createBundle({
        point_id: String(fd.get('point_id')),
        item_type: String(fd.get('item_type')) as ItemType,
        quantity: Number(fd.get('quantity')),
      })
      setBundles((prev) => [created, ...prev])
      setStatusMsg(`Added bundle ${created.bundle_id} (${created.quantity} ${ITEM_LABELS[created.item_type]}).`)
      form.reset()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record stock.')
    } finally {
      setBusy(false)
    }
  }

  async function onCreatePlace(e: FormEvent<HTMLFormElement>, kind: 'shelter' | 'point') {
    e.preventDefault()
    const form = e.currentTarget
    const fd = new FormData(form)
    const payload = {
      name: String(fd.get('name')).trim(),
      address: String(fd.get('address')).trim(),
      city: String(fd.get('city')).trim(),
      lat: Number(fd.get('lat')),
      lng: Number(fd.get('lng')),
    }
    setBusy(true)
    setError('')
    setStatusMsg('')
    try {
      if (kind === 'shelter') {
        const s = await createShelter(payload)
        setShelters((prev) => [...prev, s])
        setStatusMsg(`Created shelter ${s.name} (${s.shelter_id}).`)
      } else {
        const p = await createCollectionPoint(payload)
        setPoints((prev) => [...prev, p])
        setStatusMsg(`Created collection point ${p.name} (${p.point_id}).`)
      }
      form.reset()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save location.')
    } finally {
      setBusy(false)
    }
  }

  const pointName = (id: string) => points.find((p) => p.point_id === id)?.name ?? id
  const shelterName = (id: string) => shelters.find((s) => s.shelter_id === id)?.name ?? id

  return (
    <div className="panel-stack">
      <div className="tab-row">
        <button type="button" className={tab === 'stock' ? 'active' : ''} onClick={() => setTab('stock')}>
          Stock &amp; Requests
        </button>
        <button type="button" className={tab === 'places' ? 'active' : ''} onClick={() => setTab('places')}>
          Shelters &amp; Points
        </button>
        <button type="button" disabled={loading || busy} onClick={load}>
          Refresh
        </button>
      </div>

      {error && <p className="banner error" role="alert">{error}</p>}
      {statusMsg && <p className="banner ok" role="status">{statusMsg}</p>}

      {tab === 'stock' ? (
        <>
          <section className="card">
            <h3>Record Incoming Stock Bundle</h3>
            {points.length === 0 ? (
              <p className="muted">Add a collection point first under Shelters &amp; Points.</p>
            ) : (
              <form className="form-grid" onSubmit={onCreateBundle}>
                <label>
                  Collection Point
                  <select name="point_id" required defaultValue={points[0]?.point_id}>
                    {points.map((p) => (
                      <option key={p.point_id} value={p.point_id}>
                        {p.name} ({p.city})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Item Type
                  <select name="item_type" required defaultValue="BLANKET">
                    {(Object.keys(ITEM_LABELS) as ItemType[]).map((k) => (
                      <option key={k} value={k}>
                        {ITEM_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Quantity (1–20)
                  <input name="quantity" type="number" min={1} max={20} defaultValue={10} required />
                </label>
                <button className="primary" disabled={busy}>
                  {busy ? 'Saving...' : 'Add Bundle'}
                </button>
              </form>
            )}
          </section>

          <section className="card">
            <h3>Available Bundles ({bundles.length})</h3>
            {loading ? (
              <p className="muted">Loading bundles...</p>
            ) : bundles.length === 0 ? (
              <p className="muted">No available bundles right now.</p>
            ) : (
              <ul className="item-list">
                {bundles.map((b) => (
                  <li key={b.bundle_id}>
                    <strong>{b.quantity} × {ITEM_LABELS[b.item_type]}</strong>
                    <span>{pointName(b.point_id)} · {b.bundle_id}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card">
            <h3>Open Shelter Requests ({requests.length})</h3>
            {loading ? (
              <p className="muted">Loading requests...</p>
            ) : requests.length === 0 ? (
              <p className="muted">No open requests right now.</p>
            ) : (
              <ul className="item-list">
                {requests.map((r) => (
                  <li key={r.request_id}>
                    <strong>{shelterName(r.shelter_id)}: {r.quantity_remaining} {ITEM_LABELS[r.item_type]} left</strong>
                    <span>
                      Needed {r.quantity_needed} · Committed {r.quantity_committed} · Delivered {r.quantity_delivered}
                    </span>
                    {r.note && <span className="muted">{r.note}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : (
        <>
          <section className="card">
            <h3>Add Collection Point ({points.length})</h3>
            <form className="form-grid" onSubmit={(e) => onCreatePlace(e, 'point')}>
              <label>Name<input name="name" minLength={2} maxLength={100} required /></label>
              <label>Address<input name="address" minLength={2} maxLength={200} required /></label>
              <label>City<input name="city" defaultValue="Pune" minLength={2} maxLength={60} required /></label>
              <label>Latitude<input name="lat" type="number" step="0.0001" defaultValue="18.5204" required /></label>
              <label>Longitude<input name="lng" type="number" step="0.0001" defaultValue="73.8567" required /></label>
              <button className="primary" disabled={busy}>Add Point</button>
            </form>
          </section>

          <section className="card">
            <h3>Add Shelter ({shelters.length})</h3>
            <form className="form-grid" onSubmit={(e) => onCreatePlace(e, 'shelter')}>
              <label>Name<input name="name" minLength={2} maxLength={100} required /></label>
              <label>Address<input name="address" minLength={2} maxLength={200} required /></label>
              <label>City<input name="city" defaultValue="Pune" minLength={2} maxLength={60} required /></label>
              <label>Latitude<input name="lat" type="number" step="0.0001" defaultValue="18.5308" required /></label>
              <label>Longitude<input name="lng" type="number" step="0.0001" defaultValue="73.8475" required /></label>
              <button className="primary" disabled={busy}>Add Shelter</button>
            </form>
          </section>
        </>
      )}
    </div>
  )
}
