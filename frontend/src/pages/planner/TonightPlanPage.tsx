import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ApiClientError,
  createClaim,
  getPlan,
  ITEM_LABELS,
  type PlanItem,
  type PlanResponse,
  type Role,
} from '../../api/client'

export default function TonightPlanPage({ role }: { role: Role }) {
  const [trips, setTrips] = useState(6)
  const [data, setData] = useState<PlanResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [claiming, setClaiming] = useState('')
  const keys = useRef(new Map<string, string>())

  const loadPlan = useCallback(async (tripCount: number) => {
    setLoading(true)
    setError('')
    try {
      setData(await getPlan(tripCount))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate tonight's plan.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadPlan(6)
  }, [loadPlan])

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    await loadPlan(trips)
  }

  async function claimItem(item: PlanItem) {
    const pair = `${item.bundle_id}:${item.request_id}`
    if (!keys.current.has(pair)) keys.current.set(pair, crypto.randomUUID())
    setClaiming(pair)
    setError('')
    setNotice('')
    try {
      await createClaim(item.bundle_id, item.request_id, keys.current.get(pair)!)
      setNotice(`Claimed ${item.quantity} x ${ITEM_LABELS[item.item_type]} for ${item.shelter_name}.`)
      window.location.hash = '/volunteer/deliveries'
    } catch (err) {
      if (err instanceof ApiClientError && err.status < 500 && err.status !== 429) {
        keys.current.delete(pair)
      }
      setError(err instanceof Error ? err.message : 'Could not claim this suggestion.')
      void loadPlan(trips)
    } finally {
      setClaiming('')
    }
  }

  return (
    <div className="panel-stack">
      <section className="card">
        <div className="row-between">
          <div>
            <h3>{role === 'COORDINATOR' ? "Simulation on current stock and requests" : "Suggested evening deliveries"}</h3>
            <p className="muted small">Stock is reserved only when a volunteer claims a delivery.</p>
          </div>
          {data?.estimated && <span className="badge badge-attention">Travel time estimated</span>}
        </div>
        {role === 'COORDINATOR' ? (
          <form className="inline-edit" onSubmit={onSubmit}>
            <label style={{ flex: '1 1 160px' }}>
              Number of trips (1-20)
              <input
                type="number"
                min={1}
                max={20}
                value={trips}
                onChange={(e) => setTrips(Number(e.target.value))}
                required
              />
            </label>
            <button className="primary" disabled={loading}>
              {loading ? 'Planning...' : 'Generate plan'}
            </button>
          </form>
        ) : (
          <button type="button" disabled={loading} onClick={() => loadPlan(trips)}>
            {loading ? 'Refreshing...' : 'Refresh plan'}
          </button>
        )}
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

      {data?.summary && (
        <section className="card">
          <h3>Plan summary</h3>
          <p>{data.summary}</p>
        </section>
      )}

      {role === 'COORDINATOR' && data?.baseline_metrics && (
        <div className="summary-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <section className="card">
            <h3>Tonight&apos;s Plan (Proposed)</h3>
            <span className="small">Trips: <strong>{data.metrics.trips}</strong></span>
            <span className="small">Total units: <strong>{data.metrics.total_units}</strong></span>
            <span className="small">Cold-shelter units (&le;12°C): <strong>{data.metrics.cold_units}</strong></span>
            <span className="small">Total road time: <strong>{data.metrics.total_minutes} min</strong></span>
          </section>
          <section className="card">
            <h3>First-come-first-served (Baseline)</h3>
            <span className="small">Trips: <strong>{data.baseline_metrics.trips}</strong></span>
            <span className="small">Total units: <strong>{data.baseline_metrics.total_units}</strong></span>
            <span className="small">Cold-shelter units (&le;12°C): <strong>{data.baseline_metrics.cold_units}</strong></span>
            <span className="small">Total road time: <strong>{data.baseline_metrics.total_minutes} min</strong></span>
          </section>
        </div>
      )}

      {role === 'VOLUNTEER' && data?.active_stop_order && data.active_stop_order.length > 0 && (
        <section className="card">
          <h3>Recommended stop order for your active deliveries</h3>
          <ol className="stops">
            {data.active_stop_order.map((step, i) => (
              <li key={`${step.claim_id}-${step.kind}-${i}`}>
                <strong>{step.kind === 'pickup' ? 'Pick up at' : 'Deliver to'}</strong> {step.place_name}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="card">
        <h3>Proposed deliveries ({data?.plan.length ?? 0})</h3>
        {loading && !data ? (
          <p className="muted">Computing plan...</p>
        ) : !data || data.plan.length === 0 ? (
          <p className="muted">No matching deliveries available to schedule right now.</p>
        ) : (
          <ul className="item-list">
            {data.plan.map((item, index) => {
              const pair = `${item.bundle_id}:${item.request_id}`
              return (
                <li key={pair}>
                  <div className="row-between">
                    <strong>
                      #{index + 1} · {item.quantity} x {ITEM_LABELS[item.item_type]} -&gt; {item.shelter_name}
                    </strong>
                    {item.tonight_min_c === null ? (
                      <span className="badge badge-attention">Forecast unavailable</span>
                    ) : (
                      <span className="badge badge-transit">{item.tonight_min_c}°C tonight</span>
                    )}
                  </div>
                  <span className="small">
                    Pick up at {item.point_name} · {item.reason}
                  </span>
                  {role === 'VOLUNTEER' && (
                    <button type="button" className="primary" disabled={claiming !== ''} onClick={() => claimItem(item)}>
                      {claiming === pair ? 'Claiming...' : 'Claim delivery'}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {data && data.gaps.length > 0 && (
        <section className="card">
          <h3>Unmet needs ({data.gaps.length})</h3>
          <ul className="item-list">
            {data.gaps.map((g) => (
              <li key={g.request_id}>
                <div className="row-between">
                  <strong>
                    {g.shelter_name}: {g.unmet_units} {ITEM_LABELS[g.item_type]} unmet
                  </strong>
                  <span className="badge badge-attention">{g.reason}</span>
                </div>
                {g.tonight_min_c !== null && <span className="small muted">{g.tonight_min_c}°C tonight</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

