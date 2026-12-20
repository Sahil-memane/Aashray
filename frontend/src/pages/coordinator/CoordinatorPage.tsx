import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  createBundle,
  createCollectionPoint,
  createShelter,
  getBundles,
  getClaims,
  getCollectionPoints,
  getInventory,
  getRequests,
  getShelters,
  ITEM_LABELS,
  releaseClaim,
  runStressTest,
  updateUserRole,
  type Bundle,
  type Claim,
  type CollectionPoint,
  type InventoryRow,
  type ItemType,
  type Role,
  type Shelter,
  type ShelterRequest,
  type StockEvent,
  type StressResult,
} from '../../api/client'
import { usePolling } from '../../hooks/usePolling'

export default function CoordinatorPage({
  tab,
}: {
  tab: 'stock' | 'places' | 'exceptions' | 'break' | 'requests'
}) {
  const [shelters, setShelters] = useState<Shelter[]>([])
  const [points, setPoints] = useState<CollectionPoint[]>([])
  const [bundles, setBundles] = useState<Bundle[]>([])
  const [requests, setRequests] = useState<ShelterRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [statusMsg, setStatusMsg] = useState('')
  const [claims, setClaims] = useState<Claim[]>([])
  const [stress, setStress] = useState<StressResult | null>(null)
  const [attempts, setAttempts] = useState<number>(50)
  const [placesTab, setPlacesTab] = useState<'points' | 'shelters' | 'access'>('points')
  const [confirmReturnId, setConfirmReturnId] = useState<string | null>(null)
  const [roleSelection, setRoleSelection] = useState<Role>('SHELTER')
  const [selectedPointId, setSelectedPointId] = useState<string>('')
  const [inventoryRows, setInventoryRows] = useState<InventoryRow[]>([])
  const [stockEvents, setStockEvents] = useState<StockEvent[]>([])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [s, p, b, r, inv] = await Promise.all([
        getShelters(),
        getCollectionPoints(),
        getBundles('AVAILABLE'),
        getRequests('OPEN'),
        getInventory(selectedPointId || undefined).catch(() => ({ items: [], events: [] })),
      ])
      setShelters(s)
      setPoints(p)
      setBundles(b)
      setRequests(r)
      setInventoryRows(inv.items)
      setStockEvents(inv.events)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load coordinator data.')
    } finally {
      setLoading(false)
    }
  }, [selectedPointId])

  useEffect(() => {
    void load()
  }, [load])

  const loadClaims = useCallback(async () => {
    try {
      setClaims(await getClaims())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh deliveries.')
    }
  }, [])

  useEffect(() => {
    void loadClaims()
  }, [loadClaims])
  usePolling(loadClaims, 5000)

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
      void load()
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

  async function onUpdateRole(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const fd = new FormData(form)
    const userId = String(fd.get('user_id') ?? '').trim()
    const role = String(fd.get('role')) as Role
    const shelterId = String(fd.get('shelter_id') ?? '').trim()
    setBusy(true)
    setError('')
    setStatusMsg('')
    try {
      const updated = await updateUserRole(userId, {
        role,
        ...(role === 'SHELTER' ? { shelter_id: shelterId } : {}),
      })
      setStatusMsg(
        `Updated ${updated.name} (${updated.user_id}) to ${updated.role}${
          updated.shelter_id ? ` · ${updated.shelter_id}` : ''
        }.`,
      )
      form.reset()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update role.')
    } finally {
      setBusy(false)
    }
  }

  async function onRelease(claim: Claim) {
    setBusy(true)
    setError('')
    setStatusMsg('')
    try {
      await releaseClaim(claim.claim_id, 'Released by coordinator')
      setConfirmReturnId(null)
      setStatusMsg('Claim released. The bundle is available again and the shelter need is reopened.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not release the claim.')
    } finally {
      setBusy(false)
      void loadClaims()
      void load()
    }
  }

  async function onBreakIt(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setStatusMsg('')
    setStress(null)
    try {
      setStress(await runStressTest(attempts))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The stress test failed.')
    } finally {
      setBusy(false)
    }
  }

  const flagged = claims.filter((c) => c.status === 'NEEDS_ATTENTION')
  const inProgress = claims.filter((c) => c.status === 'CLAIMED' || c.status === 'PICKED_UP')
  const pointName = (id: string) => points.find((p) => p.point_id === id)?.name ?? id
  const shelterName = (id: string) => shelters.find((s) => s.shelter_id === id)?.name ?? id

  return (
    <div className="panel-stack">
      <div className="page-tools">
        <button
          type="button"
          disabled={loading || busy}
          onClick={() => {
            void load()
            void loadClaims()
          }}
        >
          Refresh
        </button>
      </div>

      {error && (
        <p className="banner error" role="alert">
          {error}
        </p>
      )}
      {statusMsg && (
        <p className="banner ok" role="status">
          {statusMsg}
        </p>
      )}

      {tab === 'exceptions' ? (
        <>
          <div className="summary-grid">
            <a className="stat-card" href="#/coordinator">
              <span className="small muted">Needs attention</span>
              <strong>{flagged.length}</strong>
            </a>
            <a className="stat-card" href="#/coordinator/stock">
              <span className="small muted">Available bundles</span>
              <strong>{bundles.length}</strong>
            </a>
            <a className="stat-card" href="#/coordinator/requests">
              <span className="small muted">Open requests</span>
              <strong>{requests.length}</strong>
            </a>
          </div>

          <section className="card">
            <div className="row-between">
              <h3>Needs attention ({flagged.length})</h3>
              <div className="inline-edit">
                <a href="#/coordinator/stock">Receive stock</a>
                <a href="#/coordinator/places">Add a place</a>
                <a href="#/coordinator/plan">Open tonight&apos;s plan</a>
              </div>
            </div>
            {flagged.length === 0 ? (
              <p className="muted">No deliveries need attention.</p>
            ) : (
              <ul className="item-list">
                {flagged.map((c) => (
                  <li key={c.claim_id}>
                    <div className="row-between">
                      <strong>
                        {c.quantity} x {ITEM_LABELS[c.item_type]} -&gt; {shelterName(c.shelter_id)}
                      </strong>
                      <span className="badge badge-urgent">Needs attention</span>
                    </div>
                    <span className="small">
                      Return to {pointName(c.point_id)}
                      {c.reroute_reason ? ` · ${c.reroute_reason}` : ''}
                    </span>
                    {confirmReturnId === c.claim_id ? (
                      <div className="review-box">
                        <span className="small">
                          Confirm that the physical bundle is back at {pointName(c.point_id)} before releasing.
                        </span>
                        <div className="inline-edit">
                          <button type="button" className="primary" disabled={busy} onClick={() => onRelease(c)}>
                            Confirm bundle returned
                          </button>
                          <button type="button" disabled={busy} onClick={() => setConfirmReturnId(null)}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button type="button" className="primary" disabled={busy} onClick={() => setConfirmReturnId(c.claim_id)}>
                        Confirm bundle returned
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card">
            <h3>Deliveries in progress ({inProgress.length})</h3>
            {inProgress.length === 0 ? (
              <p className="muted">Nothing in progress.</p>
            ) : (
              <ul className="item-list">
                {inProgress.map((c) => (
                  <li key={c.claim_id}>
                    <div className="row-between">
                      <strong>
                        {c.quantity} x {ITEM_LABELS[c.item_type]} -&gt; {shelterName(c.shelter_id)}
                      </strong>
                      <span className={c.status === 'CLAIMED' ? 'badge badge-attention' : 'badge badge-transit'}>
                        {c.status === 'CLAIMED' ? 'Awaiting pickup' : 'In transit'}
                      </span>
                    </div>
                    <span className="small">From {pointName(c.point_id)}</span>
                    {c.status === 'CLAIMED' && (
                      <button type="button" disabled={busy} onClick={() => onRelease(c)}>
                        Release claim
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : tab === 'break' ? (
        <section className="card">
          <h3>Break it: competing claims on one bundle</h3>
          <p className="muted small">
            Simulate volunteers claiming the same demo bundle inside one server function, then verify the database
            stores exactly one winner. Attempts are simulated claimants, not real users.
          </p>
          <div className="tab-row">
            <button
              type="button"
              className={attempts === 50 ? 'active' : ''}
              disabled={busy}
              onClick={() => setAttempts(50)}
            >
              50 attempts
            </button>
            <button
              type="button"
              className={attempts === 500 ? 'active' : ''}
              disabled={busy}
              onClick={() => setAttempts(500)}
            >
              500 attempts
            </button>
          </div>
          <form className="form-grid" onSubmit={onBreakIt}>
            <label>
              Attempts (2-500)
              <input
                name="attempts"
                type="number"
                min={2}
                max={500}
                value={attempts}
                onChange={(e) => setAttempts(Number(e.target.value))}
                required
              />
            </label>
            <div className="inline-edit">
              <button className="primary" disabled={busy}>
                {busy ? 'Running claim test...' : stress ? 'Run again' : 'Run claim test'}
              </button>
              <a href="#/coordinator">Back to overview</a>
            </div>
          </form>
          {stress && (
            <ul className="item-list" aria-live="polite">
              <li>
                <strong>
                  {stress.winners} winner · {stress.rejected} rejected · {stress.double_bookings} double bookings
                </strong>
                <span className="small">
                  {stress.attempts} attempts in {stress.duration_ms} ms · {stress.throttled} throttled · {stress.errors}{' '}
                  errors · {stress.claims_stored} claim stored
                </span>
                <span className={stress.verified ? 'badge badge-success' : 'badge badge-urgent'}>
                  {stress.verified
                    ? 'Database check passed: exactly one claim stored'
                    : 'Database check FAILED: unexpected claim count'}
                </span>
              </li>
            </ul>
          )}
        </section>
      ) : tab === 'stock' || tab === 'requests' ? (
        <>
          {tab === 'stock' && (
            <>
              <section className="card">
                <h3>Receive stock</h3>
                {points.length === 0 ? (
                  <div className="panel-stack">
                    <p className="muted">Add a collection point first under Places &amp; access.</p>
                    <a className="action-link" href="#/coordinator/places">
                      Add collection point
                    </a>
                  </div>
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
                      Quantity (1-20)
                      <input name="quantity" type="number" min={1} max={20} defaultValue={10} required />
                    </label>
                    <button className="primary" disabled={busy}>
                      {busy ? 'Saving...' : 'Add bundle'}
                    </button>
                  </form>
                )}
              </section>

              <section className="card">
                <div className="row-between">
                  <h3>Station inventory</h3>
                  <select
                    aria-label="Filter inventory by station"
                    value={selectedPointId}
                    onChange={(e) => setSelectedPointId(e.target.value)}
                    style={{ width: 'auto', minWidth: '12rem' }}
                  >
                    <option value="">All stations</option>
                    {points.map((p) => (
                      <option key={p.point_id} value={p.point_id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                {inventoryRows.length === 0 ? (
                  <p className="muted">No inventory counts recorded yet.</p>
                ) : (
                  <ul className="item-list">
                    {inventoryRows.map((row) => (
                      <li key={`${row.point_id}#${row.item_type}`}>
                        <div className="row-between">
                          <strong>
                            {pointName(row.point_id)} · {ITEM_LABELS[row.item_type]}
                          </strong>
                          <span className="badge badge-neutral">Total {row.total} units</span>
                        </div>
                        <span className="small">
                          Available {row.available} · Reserved {row.reserved} · In transit {row.in_transit} · Delivered{' '}
                          {row.delivered}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="card">
                <h3>Stock ledger ({stockEvents.length})</h3>
                {stockEvents.length === 0 ? (
                  <p className="muted">No stock movements recorded yet.</p>
                ) : (
                  <ul className="item-list">
                    {stockEvents.map((ev) => (
                      <li key={`${ev.station}#${ev.sort_key}`}>
                        <div className="row-between">
                          <strong>
                            {ev.type} · {ev.quantity} {ITEM_LABELS[ev.item_type]}
                          </strong>
                          <span className="small muted">
                            {new Date(ev.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                          </span>
                        </div>
                        <span className="small">
                          {pointName(ev.point_id)}
                          {ev.bundle_id ? ` · ${ev.bundle_id}` : ''}
                          {ev.claim_id ? ` · claim ${ev.claim_id.slice(0, 8)}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="card">
                <h3>Available bundles ({bundles.length})</h3>
                {loading ? (
                  <p className="muted">Loading bundles...</p>
                ) : bundles.length === 0 ? (
                  <p className="muted">No available bundles right now.</p>
                ) : (
                  <ul className="item-list">
                    {bundles.map((b) => (
                      <li key={b.bundle_id}>
                        <strong>
                          {b.quantity} x {ITEM_LABELS[b.item_type]}
                        </strong>
                        <span className="small">
                          {pointName(b.point_id)} · {b.bundle_id}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
          {tab === 'requests' && (
            <section className="card">
              <h3>Open shelter requests ({requests.length})</h3>
              {loading ? (
                <p className="muted">Loading requests...</p>
              ) : requests.length === 0 ? (
                <p className="muted">No open requests right now.</p>
              ) : (
                <ul className="item-list">
                  {requests.map((r) => (
                    <li key={r.request_id}>
                      <strong>
                        {shelterName(r.shelter_id)}: {r.quantity_remaining} {ITEM_LABELS[r.item_type]} remaining
                      </strong>
                      <span className="small">
                        Needed {r.quantity_needed} · Committed {r.quantity_committed} · Delivered {r.quantity_delivered}
                      </span>
                      {r.note && <span className="muted small">{r.note}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      ) : (
        <>
          <div className="tab-row" role="tablist" aria-label="Manage places and access">
            <button
              type="button"
              role="tab"
              aria-selected={placesTab === 'points'}
              className={placesTab === 'points' ? 'active' : ''}
              onClick={() => setPlacesTab('points')}
            >
              Collection points ({points.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={placesTab === 'shelters'}
              className={placesTab === 'shelters' ? 'active' : ''}
              onClick={() => setPlacesTab('shelters')}
            >
              Shelters ({shelters.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={placesTab === 'access'}
              className={placesTab === 'access' ? 'active' : ''}
              onClick={() => setPlacesTab('access')}
            >
              Account access
            </button>
          </div>

          {placesTab === 'points' && (
            <>
              <section className="card">
                <h3>Add Collection Point</h3>
                <form className="form-grid" onSubmit={(e) => onCreatePlace(e, 'point')}>
                  <label>
                    Name
                    <input name="name" minLength={2} maxLength={100} required />
                  </label>
                  <label>
                    Address
                    <input name="address" minLength={2} maxLength={200} required />
                  </label>
                  <label>
                    City
                    <input name="city" defaultValue="Pune" minLength={2} maxLength={60} required />
                  </label>
                  <label>
                    Latitude (-90 to 90)
                    <input name="lat" type="number" step="0.0001" min={-90} max={90} defaultValue="18.5204" required />
                  </label>
                  <label>
                    Longitude (-180 to 180)
                    <input name="lng" type="number" step="0.0001" min={-180} max={180} defaultValue="73.8567" required />
                  </label>
                  <button className="primary" disabled={busy}>
                    Save place
                  </button>
                </form>
              </section>
              <section className="card">
                <h3>Collection points ({points.length})</h3>
                <ul className="item-list">
                  {points.map((p) => (
                    <li key={p.point_id}>
                      <strong>{p.name}</strong>
                      <span className="small">
                        {p.address}, {p.city} · {p.point_id}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}

          {placesTab === 'shelters' && (
            <>
              <section className="card">
                <h3>Add Shelter</h3>
                <form className="form-grid" onSubmit={(e) => onCreatePlace(e, 'shelter')}>
                  <label>
                    Name
                    <input name="name" minLength={2} maxLength={100} required />
                  </label>
                  <label>
                    Address
                    <input name="address" minLength={2} maxLength={200} required />
                  </label>
                  <label>
                    City
                    <input name="city" defaultValue="Pune" minLength={2} maxLength={60} required />
                  </label>
                  <label>
                    Latitude (-90 to 90)
                    <input name="lat" type="number" step="0.0001" min={-90} max={90} defaultValue="18.5308" required />
                  </label>
                  <label>
                    Longitude (-180 to 180)
                    <input name="lng" type="number" step="0.0001" min={-180} max={180} defaultValue="73.8475" required />
                  </label>
                  <button className="primary" disabled={busy}>
                    Save place
                  </button>
                </form>
              </section>
              <section className="card">
                <h3>Shelters ({shelters.length})</h3>
                <ul className="item-list">
                  {shelters.map((s) => (
                    <li key={s.shelter_id}>
                      <div className="row-between">
                        <strong>{s.name}</strong>
                        {s.tonight_min_c !== undefined && (
                          <span className="badge badge-transit">{s.tonight_min_c}°C tonight</span>
                        )}
                      </div>
                      <span className="small">
                        {s.address}, {s.city} · {s.shelter_id}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}

          {placesTab === 'access' && (
            <section className="card">
              <h3>Update Account Access</h3>
              <p className="muted small">
                Ask the user for their User ID from their Account page. Caretaker accounts must be linked to a shelter.
              </p>
              <form className="form-grid" onSubmit={onUpdateRole}>
                <label>
                  User ID
                  <input name="user_id" required placeholder="Cognito sub UUID" />
                </label>
                <label>
                  Role
                  <select
                    name="role"
                    value={roleSelection}
                    onChange={(e) => setRoleSelection(e.target.value as Role)}
                  >
                    <option value="VOLUNTEER">Volunteer</option>
                    <option value="SHELTER">Shelter caretaker</option>
                    <option value="COORDINATOR">Coordinator</option>
                  </select>
                </label>
                {roleSelection === 'SHELTER' && (
                  <label>
                    Linked Shelter
                    <select name="shelter_id" required defaultValue={shelters[0]?.shelter_id ?? ''}>
                      {shelters.map((s) => (
                        <option key={s.shelter_id} value={s.shelter_id}>
                          {s.name} ({s.shelter_id})
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button className="primary" disabled={busy}>
                  {busy ? 'Saving...' : 'Save role'}
                </button>
              </form>
            </section>
          )}
        </>
      )}
    </div>
  )
}
