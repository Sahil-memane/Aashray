import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { ClipboardList, Plus } from 'lucide-react'
import { getAllRequests, ITEM_LABELS, type ItemType, type ShelterRequest } from '../../api/client'
import RequestRow from '../../components/RequestRow'
import { Async, Banner, EmptyState, PageHeader, RefreshBar } from '../../components/ui'
import { useAppData } from '../../hooks/appData'
import { useResource } from '../../hooks/useResource'
import { newRequestPath } from '../../lib/routes'

const STATUSES: { id: ShelterRequest['status']; label: string }[] = [
  { id: 'OPEN', label: 'Open' },
  { id: 'FULFILLED', label: 'Fulfilled' },
  { id: 'CANCELLED', label: 'Cancelled' },
]

/** Requests for a shelter caretaker (their own) or a coordinator (all). Filters live in the address. */
export default function RequestsPage() {
  const { profile, shelters } = useAppData()
  const [params, setParams] = useSearchParams()
  const notice = (useLocation().state as { notice?: string } | null)?.notice
  const requests = useResource(() => getAllRequests(), { pollMs: 8000 })
  const isCoordinator = profile.role === 'COORDINATOR'

  const status = STATUSES.find((s) => s.id === params.get('s'))?.id ?? 'OPEN'
  const item = (params.get('i') as ItemType | null) && params.get('i') !== 'all' ? (params.get('i') as ItemType) : undefined
  const shelterId = isCoordinator && params.get('h') && params.get('h') !== 'all' ? params.get('h')! : undefined

  const all = requests.data ?? []
  const inScope = (r: ShelterRequest) => (!item || r.item_type === item) && (!shelterId || r.shelter_id === shelterId)
  const shown = all.filter((r) => r.status === status && inScope(r))

  function setParam(key: string, value: string | undefined) {
    const next = new URLSearchParams(params)
    if (value && value !== 'all' && !(key === 's' && value === 'OPEN')) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  return (
    <div className="page">
      <PageHeader
        title="Requests"
        subtitle={isCoordinator ? 'What every shelter needs' : 'What your shelter needs'}
        actions={
          <>
            <RefreshBar resource={requests} />
            <Link className="action-link" to={newRequestPath(profile.role)}>
              <Plus aria-hidden="true" /> New request
            </Link>
          </>
        }
      />

      {notice && <Banner tone="success">{notice}</Banner>}

      <div className="segmented" role="tablist" aria-label="Request status">
        {STATUSES.map((s) => (
          <button key={s.id} type="button" role="tab" aria-selected={status === s.id} onClick={() => setParam('s', s.id)}>
            {s.label} ({all.filter((r) => r.status === s.id && inScope(r)).length})
          </button>
        ))}
      </div>

      <div className="filter-row">
        <div className="field">
          <label htmlFor="filter-item">Item</label>
          <select id="filter-item" value={item ?? 'all'} onChange={(e) => setParam('i', e.target.value)}>
            <option value="all">All items</option>
            {(Object.keys(ITEM_LABELS) as ItemType[]).map((k) => (
              <option key={k} value={k}>
                {ITEM_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
        {isCoordinator && (
          <div className="field">
            <label htmlFor="filter-shelter">Shelter</label>
            <select id="filter-shelter" value={shelterId ?? 'all'} onChange={(e) => setParam('h', e.target.value)}>
              <option value="all">All shelters</option>
              {shelters.map((s) => (
                <option key={s.shelter_id} value={s.shelter_id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <Async resource={requests} what="requests">
        {() =>
          shown.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title={status === 'OPEN' ? 'No open requests' : `No ${status.toLowerCase()} requests`}
              text={status === 'OPEN' ? 'Create a request when your shelter needs supplies.' : undefined}
              action={
                status === 'OPEN' ? (
                  <Link className="action-link" to={newRequestPath(profile.role)}>
                    New request
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <ul className="list">
              {shown.map((r) => (
                <li key={r.request_id}>
                  <RequestRow request={r} showShelter={isCoordinator} />
                </li>
              ))}
            </ul>
          )
        }
      </Async>
    </div>
  )
}
