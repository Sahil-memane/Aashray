import { Link, useLocation, useParams } from 'react-router-dom'
import { Pencil } from 'lucide-react'
import { getAllRequests, getClaims } from '../../api/client'
import DeliveryRow from '../../components/DeliveryRow'
import { Meter } from '../../components/RequestRow'
import {
  ActionButton,
  Banner,
  EmptyState,
  Facts,
  PageHeader,
  QuantityGroup,
  RequestChip,
  RetryPanel,
  Skeleton,
  TempChip,
} from '../../components/ui'
import { useAppData } from '../../hooks/appData'
import { useResource } from '../../hooks/useResource'
import { formatWhen, itemName, itemPlural } from '../../lib/format'
import { editRequestPath, requestsPath } from '../../lib/routes'

/** One request: the four numbers, the shelter's forecast, and the deliveries that are filling it. */
export default function RequestDetailPage() {
  const { requestId = '' } = useParams()
  const location = useLocation()
  const { profile, shelter, shelterName } = useAppData()
  const requests = useResource(() => getAllRequests(), { pollMs: 5000 })
  const claims = useResource(() => getClaims(), { pollMs: 5000 })

  const back = { to: requestsPath(profile.role), label: 'Requests' }
  const notice = (location.state as { notice?: string } | null)?.notice
  const request = requests.data?.find((r) => r.request_id === requestId)

  if (requests.data === undefined) {
    return (
      <div className="page">
        <PageHeader title="Request" back={back} />
        {requests.loading ? (
          <div className="stack" aria-busy="true" aria-label="Loading request">
            <Skeleton className="block" />
            <Skeleton className="block" />
          </div>
        ) : (
          <RetryPanel what="this request" message={requests.error} busy={requests.refreshing} onRetry={() => void requests.reload()} />
        )}
      </div>
    )
  }

  if (!request) {
    return (
      <div className="page">
        <PageHeader title="Request" back={back} />
        <EmptyState
          title="This request is no longer in your list"
          action={
            <div className="btn-row">
              <ActionButton type="button" busy={requests.refreshing} onClick={() => void requests.reload()}>
                Refresh list
              </ActionButton>
              <Link className="action-link" to={back.to}>
                Back to requests
              </Link>
            </div>
          }
        />
      </div>
    )
  }

  const sh = shelter(request.shelter_id)
  const related = (claims.data ?? [])
    .filter((c) => c.request_id === request.request_id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))

  return (
    <div className="page">
      <PageHeader
        title={`${itemName(request.item_type, request.quantity_needed)} needed`}
        subtitle={shelterName(request.shelter_id)}
        back={back}
        actions={
          request.status === 'OPEN' ? (
            <Link className="action-link" to={editRequestPath(profile.role, request.request_id)}>
              <Pencil aria-hidden="true" /> Update need
            </Link>
          ) : undefined
        }
      />
      {notice && <Banner tone="success">{notice}</Banner>}
      {requests.error && <Banner tone="attention">Couldn&apos;t refresh this request. Showing the last update.</Banner>}

      <section className="card" aria-label="Quantities">
        <div className="row-between">
          <RequestChip status={request.status} />
          <TempChip celsius={sh?.tonight_min_c} />
        </div>
        <QuantityGroup
          items={[
            { label: 'Needed', value: request.quantity_needed },
            { label: 'Committed', value: request.quantity_committed },
            { label: 'Delivered', value: request.quantity_delivered },
            { label: 'Remaining', value: request.quantity_remaining, emphasis: true },
          ]}
        />
        <Meter request={request} />
        <p className="muted small">
          Committed means a volunteer has claimed it. Remaining {itemPlural(request.item_type)} are still waiting for a volunteer.
        </p>
      </section>

      <section className="card" aria-label="Details">
        <Facts
          items={[
            { label: 'Shelter', value: shelterName(request.shelter_id) },
            { label: 'Item', value: itemPlural(request.item_type) },
            { label: 'Added', value: formatWhen(request.created_at) },
            ...(request.note ? [{ label: 'Note', value: request.note }] : []),
          ]}
        />
      </section>

      <section className="stack" aria-label="Deliveries for this request">
        <h2>Deliveries ({related.length})</h2>
        {claims.data === undefined && claims.loading ? (
          <Skeleton className="block" />
        ) : related.length === 0 ? (
          <EmptyState title="No volunteers yet" text="Deliveries appear here as soon as a volunteer claims a bundle for this request." />
        ) : (
          <ul className="list">
            {related.map((c) => (
              <li key={c.claim_id}>
                <DeliveryRow claim={c} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
