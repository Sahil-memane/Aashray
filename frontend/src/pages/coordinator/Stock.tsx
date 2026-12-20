import { useState } from 'react'
import { Link } from 'react-router-dom'
import { MapPin, Package } from 'lucide-react'
import { createBundle, getBundles, getInventory, ITEM_LABELS, type ItemType } from '../../api/client'
import {
  ActionButton,
  Async,
  Banner,
  EmptyState,
  Field,
  IntegerStepper,
  ItemIcon,
  PageHeader,
  QuantityGroup,
  RefreshBar,
  SkeletonRows,
} from '../../components/ui'
import { useAppData } from '../../hooks/appData'
import { useOnline } from '../../hooks/useOnline'
import { useResource } from '../../hooks/useResource'
import { formatWhen, itemName } from '../../lib/format'

const EVENT_LABEL: Record<string, string> = {
  RECEIVED: 'Received',
  CLAIMED: 'Claimed',
  PICKED_UP: 'Picked up',
  DELIVERED: 'Delivered',
  RELEASED: 'Released',
  RETURNED: 'Returned',
}

/** Per-station counts and the movement ledger. Keyed by station so a new filter starts a fresh load. */
function InventoryBody({ pointId }: { pointId: string }) {
  const { pointName } = useAppData()
  const inventory = useResource(() => getInventory(pointId || undefined), { pollMs: 15_000 })
  return (
    <Async resource={inventory} what="inventory" skeleton={<SkeletonRows count={2} label="Loading inventory" />}>
      {(data) => (
        <>
          {data.items.length === 0 ? (
            <p className="muted">No inventory counts recorded yet.</p>
          ) : (
            <ul className="list">
              {data.items.map((row) => (
                <li key={`${row.point_id}#${row.item_type}`}>
                  <div className="row-card">
                    <div className="row-between">
                      <div className="row-title">
                        <ItemIcon type={row.item_type} />
                        <span>
                          {pointName(row.point_id)} · {ITEM_LABELS[row.item_type]}
                        </span>
                      </div>
                      <span className="chip">Total {row.total}</span>
                    </div>
                    <QuantityGroup
                      items={[
                        { label: 'Available', value: row.available, emphasis: true },
                        { label: 'Reserved', value: row.reserved },
                        { label: 'In transit', value: row.in_transit },
                        { label: 'Delivered', value: row.delivered },
                      ]}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <h3>Stock ledger ({data.events.length})</h3>
          {data.events.length === 0 ? (
            <p className="muted">No stock movements recorded yet.</p>
          ) : (
            <ul className="list">
              {data.events.map((ev) => (
                <li key={`${ev.station}#${ev.sort_key}`}>
                  <div className="row-card">
                    <div className="row-between">
                      <strong>
                        {EVENT_LABEL[ev.type] ?? ev.type} · {itemName(ev.item_type, ev.quantity)}
                      </strong>
                      <span className="small muted">{formatWhen(ev.created_at)}</span>
                    </div>
                    <span className="small muted">
                      {pointName(ev.point_id)}
                      {ev.bundle_id ? ` · ${ev.bundle_id}` : ''}
                      {ev.claim_id ? ` · claim ${ev.claim_id.slice(0, 8)}` : ''}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Async>
  )
}

export default function Stock() {
  const { points, pointName } = useAppData()
  const online = useOnline()
  const bundles = useResource(() => getBundles('AVAILABLE'), { pollMs: 10_000 })
  const [pointId, setPointId] = useState('')
  const [station, setStation] = useState('')
  const [item, setItem] = useState<ItemType>('BLANKET')
  const [quantity, setQuantity] = useState(10)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [stationFilter, setStationFilter] = useState('all')
  const [itemFilter, setItemFilter] = useState<'all' | ItemType>('all')

  const selectedPoint = pointId || points[0]?.point_id || ''
  const quantityError = Number.isNaN(quantity) ? 'Enter a whole number from 1 to 20.' : ''

  async function receive() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const created = await createBundle({ point_id: selectedPoint, item_type: item, quantity })
      setNotice(`Added ${itemName(created.item_type, created.quantity)} at ${pointName(created.point_id)}.`)
      await bundles.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record the stock.')
    } finally {
      setBusy(false)
    }
  }

  const all = bundles.data ?? []
  const shown = all
    .filter((b) => (stationFilter === 'all' || b.point_id === stationFilter) && (itemFilter === 'all' || b.item_type === itemFilter))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
  const units = (type: ItemType) => all.filter((b) => b.item_type === type).reduce((n, b) => n + b.quantity, 0)

  return (
    <div className="page">
      <PageHeader title="Stock" subtitle="Bundles waiting at collection points" actions={<RefreshBar resource={bundles} />} />

      <section className="card" aria-label="Receive stock">
        <h3>Receive stock</h3>
        {points.length === 0 ? (
          <EmptyState
            icon={MapPin}
            title="Add a collection point first"
            text="Stock is received at a collection point."
            action={
              <Link className="action-link" to="/coordinator/places">
                Add collection point
              </Link>
            }
          />
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!quantityError) void receive()
            }}
          >
            <Field label="Collection point">
              {({ id }) => (
                <select id={id} value={selectedPoint} onChange={(e) => setPointId(e.target.value)} required>
                  {points.map((p) => (
                    <option key={p.point_id} value={p.point_id}>
                      {p.name} ({p.city})
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Item">
              {({ id }) => (
                <select id={id} value={item} onChange={(e) => setItem(e.target.value as ItemType)}>
                  {(Object.keys(ITEM_LABELS) as ItemType[]).map((k) => (
                    <option key={k} value={k}>
                      {ITEM_LABELS[k]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Quantity in this bundle (1 to 20)" error={quantityError}>
              {({ id, describedBy }) => (
                <IntegerStepper id={id} value={quantity} onChange={setQuantity} min={1} max={20} label="quantity" describedBy={describedBy} />
              )}
            </Field>
            <ActionButton className="primary" busy={busy} busyLabel="Saving..." disabled={Boolean(quantityError) || !online}>
              Add bundle
            </ActionButton>
          </form>
        )}
        {error && <Banner tone="urgent">{error}</Banner>}
        {notice && <Banner tone="success">{notice}</Banner>}
      </section>

      <section className="stack" aria-label="Available stock">
        <h2>Available now</h2>
        <Async resource={bundles} what="stock">
          {() => (
            <>
              <QuantityGroup
                items={(Object.keys(ITEM_LABELS) as ItemType[]).map((k) => ({ label: ITEM_LABELS[k], value: units(k) }))}
              />
              <p className="muted small">
                Counts are units in available bundles. Reserved, in-transit and delivered counts arrive with inventory tracking.
              </p>
              <div className="filter-row">
                <div className="field">
                  <label htmlFor="stock-station">Collection point</label>
                  <select id="stock-station" value={stationFilter} onChange={(e) => setStationFilter(e.target.value)}>
                    <option value="all">All collection points</option>
                    {points.map((p) => (
                      <option key={p.point_id} value={p.point_id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="stock-item">Item</label>
                  <select id="stock-item" value={itemFilter} onChange={(e) => setItemFilter(e.target.value as 'all' | ItemType)}>
                    <option value="all">All items</option>
                    {(Object.keys(ITEM_LABELS) as ItemType[]).map((k) => (
                      <option key={k} value={k}>
                        {ITEM_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {shown.length === 0 ? (
                <EmptyState icon={Package} title="No bundles match" text="Receive stock above, or change the filters." />
              ) : (
                <ul className="list">
                  {shown.map((b) => (
                    <li key={b.bundle_id}>
                      <div className="row-card">
                        <div className="row-title">
                          <ItemIcon type={b.item_type} />
                          <span>{itemName(b.item_type, b.quantity)}</span>
                        </div>
                        <div className="row-meta">
                          <span>
                            <MapPin aria-hidden="true" style={{ width: 14, height: 14, verticalAlign: '-2px' }} /> {pointName(b.point_id)}
                          </span>
                          <span>Received {formatWhen(b.created_at)}</span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </Async>
      </section>

      <section className="stack" aria-label="Station inventory">
        <div className="card-head">
          <h2>Station inventory</h2>
          <select aria-label="Filter inventory by station" value={station} onChange={(e) => setStation(e.target.value)} style={{ width: 'auto', minWidth: '12rem' }}>
            <option value="">All stations</option>
            {points.map((p) => (
              <option key={p.point_id} value={p.point_id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <InventoryBody key={station} pointId={station} />
      </section>
    </div>
  )
}
