import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  createRequest,
  getClaims,
  getCollectionPoints,
  getRequests,
  ITEM_LABELS,
  updateRequest,
  type Claim,
  type CollectionPoint,
  type ItemType,
  type Profile,
  type ShelterRequest,
} from '../../api/client'
import { usePolling } from '../../hooks/usePolling'

export default function ShelterPage({ profile }: { profile: Profile }) {
  const [requests, setRequests] = useState<ShelterRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [statusMsg, setStatusMsg] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editQty, setEditQty] = useState<number>(0)
  const [claims, setClaims] = useState<Claim[]>([])
  const [points, setPoints] = useState<CollectionPoint[]>([])
  const [claimsLoaded, setClaimsLoaded] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setRequests(await getRequests('OPEN'))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load requests.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const loadIncoming = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([getClaims(), getCollectionPoints()])
      setClaims(c)
      setPoints(p)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh incoming deliveries.')
    } finally {
      setClaimsLoaded(true)
    }
  }, [])

  useEffect(() => {
    void loadIncoming()
  }, [loadIncoming])
  usePolling(() => {
    void loadIncoming()
    void getRequests('OPEN').then(setRequests).catch(() => {})
  }, 5000)

  const incoming = claims.filter((c) => c.status === 'CLAIMED' || c.status === 'PICKED_UP' || c.status === 'NEEDS_ATTENTION')
  const delivered = claims.filter((c) => c.status === 'DELIVERED')
  const pointName = (id: string) => points.find((p) => p.point_id === id)?.name ?? id

  async function onCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!profile.shelter_id) return
    const form = e.currentTarget
    const fd = new FormData(form)
    setBusy(true)
    setError('')
    setStatusMsg('')
    try {
      const note = String(fd.get('note') ?? '').trim()
      const created = await createRequest({
        shelter_id: profile.shelter_id,
        item_type: String(fd.get('item_type')) as ItemType,
        quantity_needed: Number(fd.get('quantity_needed')),
        ...(note ? { note } : {}),
      })
      setRequests((prev) => [created, ...prev])
      setStatusMsg(`Submitted request for ${created.quantity_needed} ${ITEM_LABELS[created.item_type]}.`)
      form.reset()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create request.')
    } finally {
      setBusy(false)
    }
  }

  async function onUpdate(req: ShelterRequest) {
    setBusy(true)
    setError('')
    setStatusMsg('')
    try {
      const updated = await updateRequest(req.request_id, {
        quantity_needed: editQty,
        version: req.version,
      })
      setRequests((prev) =>
        updated.status === 'OPEN'
          ? prev.map((r) => (r.request_id === updated.request_id ? updated : r))
          : prev.filter((r) => r.request_id !== updated.request_id),
      )
      setEditingId(null)
      setStatusMsg(
        updated.reroute_triggered
          ? 'Updated need. Committed items exceed the new need—rerouting triggered.'
          : 'Request quantity updated.',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update request.')
      await load()
    } finally {
      setBusy(false)
    }
  }

  if (!profile.shelter_id) {
    return <p className="banner error">Your account is not linked to a shelter yet. Contact a coordinator.</p>
  }

  return (
    <div className="panel-stack">
      {error && <p className="banner error" role="alert">{error}</p>}
      {statusMsg && <p className="banner ok" role="status">{statusMsg}</p>}

      <section className="card">
        <h3>Incoming Deliveries ({incoming.length})</h3>
        {!claimsLoaded ? (
          <p className="muted">Loading incoming deliveries...</p>
        ) : incoming.length === 0 ? (
          <p className="muted">No volunteers are on their way right now.</p>
        ) : (
          <ul className="item-list">
            {incoming.map((c) => (
              <li key={c.claim_id}>
                <strong>{c.quantity} × {ITEM_LABELS[c.item_type]}</strong>
                <span>
                  <span className="badge">
                    {c.status === 'CLAIMED' ? 'Volunteer assigned' : c.status === 'PICKED_UP' ? 'On the way' : 'Needs attention'}
                  </span>{' '}
                  From {pointName(c.point_id)}
                </span>
                {c.status !== 'NEEDS_ATTENTION' && c.handoff_code && (
                  <>
                    <span className="muted small">Give this code to the volunteer only when the items arrive:</span>
                    <strong aria-label={`Handoff code ${c.handoff_code.split('').join(' ')}`}
                      style={{ fontSize: '2rem', letterSpacing: '.4rem' }}>{c.handoff_code}</strong>
                  </>
                )}
                {c.status === 'NEEDS_ATTENTION' && (
                  <span className="muted small">This delivery is delayed. A coordinator is arranging it.</span>
                )}
              </li>
            ))}
          </ul>
        )}
        {delivered.length > 0 && (
          <p className="muted small">Received so far: {delivered.reduce((n, c) => n + c.quantity, 0)} items in {delivered.length} deliveries.</p>
        )}
      </section>

      <section className="card">
        <h3>Request Warm Items</h3>
        <form className="form-grid" onSubmit={onCreate}>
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
            Quantity Needed (1–500)
            <input name="quantity_needed" type="number" min={1} max={500} defaultValue={20} required />
          </label>
          <label>
            Note (optional)
            <input name="note" maxLength={200} placeholder="e.g. Families arrived tonight" />
          </label>
          <button className="primary" disabled={busy}>
            {busy ? 'Submitting...' : 'Submit Request'}
          </button>
        </form>
      </section>

      <section className="card">
        <div className="row-between">
          <h3>Active Shelter Requests ({requests.length})</h3>
          <button type="button" disabled={loading || busy} onClick={load}>
            Refresh
          </button>
        </div>
        {loading ? (
          <p className="muted">Loading requests...</p>
        ) : requests.length === 0 ? (
          <p className="muted">No open requests for your shelter.</p>
        ) : (
          <ul className="item-list">
            {requests.map((r) => (
              <li key={r.request_id}>
                <strong>{r.quantity_remaining} {ITEM_LABELS[r.item_type]} still needed</strong>
                <span>
                  Needed {r.quantity_needed} · Committed {r.quantity_committed} · Delivered {r.quantity_delivered} · v{r.version}
                </span>
                {r.note && <span className="muted">{r.note}</span>}
                {editingId === r.request_id ? (
                  <div className="inline-edit">
                    <input
                      type="number"
                      min={0}
                      max={500}
                      value={editQty}
                      onChange={(e) => setEditQty(Number(e.target.value))}
                    />
                    <button type="button" className="primary" disabled={busy} onClick={() => onUpdate(r)}>
                      Save
                    </button>
                    <button type="button" disabled={busy} onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEditingId(r.request_id)
                      setEditQty(r.quantity_needed)
                    }}
                  >
                    Adjust need
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
