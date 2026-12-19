import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  createRequest,
  getRequests,
  ITEM_LABELS,
  updateRequest,
  type ItemType,
  type Profile,
  type ShelterRequest,
} from '../../api/client'

export default function ShelterPage({ profile }: { profile: Profile }) {
  const [requests, setRequests] = useState<ShelterRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [statusMsg, setStatusMsg] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editQty, setEditQty] = useState<number>(0)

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
