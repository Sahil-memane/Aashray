import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Copy } from 'lucide-react'
import {
  createRequest,
  getClaims,
  getCollectionPoints,
  getRequests,
  getShelters,
  ITEM_LABELS,
  updateRequest,
  type Claim,
  type ClaimStatus,
  type CollectionPoint,
  type ItemType,
  type Profile,
  type Shelter,
  type ShelterRequest,
} from '../../api/client'
import { usePolling } from '../../hooks/usePolling'

function incomingBadge(status: ClaimStatus): { label: string; cls: string } {
  if (status === 'CLAIMED') return { label: 'Awaiting pickup', cls: 'badge badge-attention' }
  if (status === 'PICKED_UP') return { label: 'In transit', cls: 'badge badge-transit' }
  if (status === 'NEEDS_ATTENTION') return { label: 'Needs attention', cls: 'badge badge-urgent' }
  return { label: status, cls: 'badge badge-neutral' }
}

export default function ShelterPage({
  profile,
  view,
}: {
  profile: Profile
  view: 'home' | 'requests' | 'incoming' | 'new'
}) {
  const [requests, setRequests] = useState<ShelterRequest[]>([])
  const [shelter, setShelter] = useState<Shelter | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [statusMsg, setStatusMsg] = useState('')
  const [copyMsg, setCopyMsg] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editQty, setEditQty] = useState<number>(0)
  const [claims, setClaims] = useState<Claim[]>([])
  const [points, setPoints] = useState<CollectionPoint[]>([])
  const [claimsLoaded, setClaimsLoaded] = useState(false)
  const [draft, setDraft] = useState<{ item_type: ItemType; quantity_needed: number; note?: string } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [reqs, allShelters] = await Promise.all([getRequests('OPEN'), getShelters()])
      setRequests(reqs)
      setShelter(allShelters.find((s) => s.shelter_id === profile.shelter_id) ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load requests.')
    } finally {
      setLoading(false)
    }
  }, [profile.shelter_id])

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

  function onReviewDraft(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const note = String(fd.get('note') ?? '').trim()
    setDraft({
      item_type: String(fd.get('item_type')) as ItemType,
      quantity_needed: Number(fd.get('quantity_needed')),
      ...(note ? { note } : {}),
    })
  }

  async function onSubmitDraft() {
    if (!profile.shelter_id || !draft) return
    setBusy(true)
    setError('')
    setStatusMsg('')
    try {
      const created = await createRequest({
        shelter_id: profile.shelter_id,
        item_type: draft.item_type,
        quantity_needed: draft.quantity_needed,
        ...(draft.note ? { note: draft.note } : {}),
      })
      setRequests((prev) => [created, ...prev])
      setStatusMsg(`Submitted request for ${created.quantity_needed} ${ITEM_LABELS[created.item_type]}.`)
      setDraft(null)
      window.location.hash = '/shelter/requests'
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
    return (
      <section className="card">
        <h3>Shelter not linked</h3>
        <p className="muted">Ask your coordinator to link your shelter before creating requests.</p>
        <p className="small">User ID: {profile.user_id}</p>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(profile.user_id)
              setCopyMsg('User ID copied.')
            } catch {
              setCopyMsg('Select the User ID above to copy it.')
            }
          }}
        >
          <Copy aria-hidden="true" /> Copy my user ID
        </button>
        {copyMsg && <p role="status">{copyMsg}</p>}
      </section>
    )
  }

  return (
    <div className="panel-stack">
      {view === 'home' && (
        <section className="card">
          <div className="row-between">
            <div>
              <h2>{shelter?.name ?? profile.shelter_id}</h2>
              {shelter?.address && (
                <p className="muted small">
                  {shelter.address}, {shelter.city}
                </p>
              )}
            </div>
            {shelter?.tonight_min_c !== undefined ? (
              <span className="badge badge-transit">{shelter.tonight_min_c}°C tonight</span>
            ) : (
              <span className="badge badge-attention">Forecast unavailable</span>
            )}
          </div>
          <div className="inline-edit">
            <a className="action-link" href="#/shelter/new">
              Request supplies
            </a>
            <a href="#/shelter/requests">See all requests</a>
            <a href="#/shelter/incoming">See incoming</a>
          </div>
        </section>
      )}

      {view === 'requests' && (
        <div className="row-between">
          <a className="action-link" href="#/shelter/new">
            New request
          </a>
          <button type="button" disabled={loading || busy} onClick={load}>
            Refresh
          </button>
        </div>
      )}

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

      {(view === 'home' || view === 'incoming') && (
        <section className="card">
          <h3>Incoming deliveries ({incoming.length})</h3>
          {!claimsLoaded ? (
            <p className="muted">Loading incoming deliveries...</p>
          ) : incoming.length === 0 ? (
            <p className="muted">No volunteers are on their way right now.</p>
          ) : (
            <ul className="item-list">
              {incoming.map((c) => {
                const badge = incomingBadge(c.status)
                return (
                  <li key={c.claim_id}>
                    <div className="row-between">
                      <strong>
                        {c.quantity} x {ITEM_LABELS[c.item_type]}
                      </strong>
                      <span className={badge.cls}>{badge.label}</span>
                    </div>
                    <span className="small">From {pointName(c.point_id)}</span>
                    {c.status !== 'NEEDS_ATTENTION' && c.handoff_code && (
                      <div className="handoff-box">
                        <span className="small">Share this code at handoff when the items arrive:</span>
                        <strong
                          className="handoff-code"
                          aria-label={`Handoff code ${c.handoff_code.split('').join(' ')}`}
                        >
                          {c.handoff_code}
                        </strong>
                      </div>
                    )}
                    {c.status === 'NEEDS_ATTENTION' && (
                      <span className="muted small">
                        This delivery needs attention. A coordinator is arranging it.
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {delivered.length > 0 && (
            <p className="muted small">
              Received so far: {delivered.reduce((n, c) => n + c.quantity, 0)} items across {delivered.length}{' '}
              deliveries.
            </p>
          )}
        </section>
      )}

      {view === 'new' && (
        <section className="card">
          <div className="row-between">
            <h3>Request supplies</h3>
            <a href="#/shelter/requests">Back to requests</a>
          </div>
          <p className="muted small">Shelter: {shelter?.name ?? profile.shelter_id}</p>
          {draft ? (
            <div className="review-box">
              <strong>Review request</strong>
              <span>Item: {ITEM_LABELS[draft.item_type]}</span>
              <span>Quantity needed: {draft.quantity_needed}</span>
              {draft.note && <span>Note: {draft.note}</span>}
              <div className="inline-edit">
                <button type="button" className="primary" disabled={busy} onClick={onSubmitDraft}>
                  {busy ? 'Submitting...' : 'Submit request'}
                </button>
                <button type="button" disabled={busy} onClick={() => setDraft(null)}>
                  Edit
                </button>
              </div>
            </div>
          ) : (
            <form className="form-grid" onSubmit={onReviewDraft}>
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
                Quantity Needed (1-500)
                <input name="quantity_needed" type="number" min={1} max={500} defaultValue={20} required />
              </label>
              <label>
                Note (optional)
                <input name="note" maxLength={200} placeholder="e.g. Families arrived tonight" />
              </label>
              <button className="primary" disabled={busy}>
                Review request
              </button>
            </form>
          )}
        </section>
      )}

      {(view === 'home' || view === 'requests') && (
        <section className="card">
          <div className="row-between">
            <h3>Current needs ({requests.length})</h3>
            {view === 'home' && (
              <button type="button" disabled={loading || busy} onClick={load}>
                Refresh
              </button>
            )}
          </div>
          {loading ? (
            <p className="muted">Loading requests...</p>
          ) : requests.length === 0 ? (
            <div className="panel-stack">
              <p className="muted">No open requests for your shelter.</p>
              <a className="action-link" href="#/shelter/new">
                New request
              </a>
            </div>
          ) : (
            <ul className="item-list">
              {requests.map((r) => (
                <li key={r.request_id}>
                  <strong>
                    {r.quantity_remaining} {ITEM_LABELS[r.item_type]} remaining
                  </strong>
                  <span className="small">
                    Needed {r.quantity_needed} · Committed {r.quantity_committed} · Delivered {r.quantity_delivered} · v
                    {r.version}
                  </span>
                  {r.note && <span className="muted small">{r.note}</span>}
                  {editingId === r.request_id ? (
                    <div className="panel-stack">
                      <span className="muted small">
                        0 means no more needed. Lowering below {r.quantity_committed} committed may reassign or release
                        active deliveries.
                      </span>
                      <div className="inline-edit">
                        <input
                          type="number"
                          aria-label="Updated quantity needed"
                          min={0}
                          max={500}
                          value={editQty}
                          onChange={(e) => setEditQty(Number(e.target.value))}
                        />
                        <button type="button" className="primary" disabled={busy} onClick={() => onUpdate(r)}>
                          Save updated need
                        </button>
                        <button type="button" disabled={busy} onClick={() => setEditingId(null)}>
                          Cancel
                        </button>
                      </div>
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
                      Update need
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
