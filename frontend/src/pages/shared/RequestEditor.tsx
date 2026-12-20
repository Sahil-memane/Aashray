import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ApiClientError,
  createRequest,
  getAllRequests,
  ITEM_LABELS,
  updateRequest,
  type ItemType,
  type ShelterRequest,
} from '../../api/client'
import DescribeRequest from '../../components/DescribeRequest'
import {
  ActionButton,
  Banner,
  CopyId,
  EmptyState,
  Facts,
  Field,
  IntegerStepper,
  PageHeader,
  QuantityGroup,
  RetryPanel,
  Skeleton,
} from '../../components/ui'
import { useAppData } from '../../hooks/appData'
import { useOnline } from '../../hooks/useOnline'
import { useResource } from '../../hooks/useResource'
import { itemName } from '../../lib/format'
import { requestPath, requestsPath } from '../../lib/routes'

/** New request: describe it in words or fill the form, review, then submit. */
function NewRequest() {
  const { profile, shelters, shelterName } = useAppData()
  const navigate = useNavigate()
  const online = useOnline()
  const isCoordinator = profile.role === 'COORDINATOR'
  const [chosenShelter, setChosenShelter] = useState('')
  const [item, setItem] = useState<ItemType>('BLANKET')
  const [quantity, setQuantity] = useState(20)
  const [note, setNote] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const shelterId = isCoordinator ? chosenShelter || shelters[0]?.shelter_id || '' : (profile.shelter_id ?? '')
  const back = { to: requestsPath(profile.role), label: 'Requests' }

  if (!isCoordinator && !profile.shelter_id) {
    return (
      <div className="page">
        <PageHeader title="Request supplies" back={back} />
        <EmptyState
          title="Ask your coordinator to link your shelter"
          text="You can create requests once your account is linked to a shelter. Send your user ID to the coordinator."
          action={
            <>
              <p className="muted small">User ID: {profile.user_id}</p>
              <CopyId value={profile.user_id} />
            </>
          }
        />
      </div>
    )
  }

  const quantityError = Number.isNaN(quantity) ? 'Enter a whole number from 1 to 500.' : ''
  const noteError = note.length > 200 ? 'Keep the note to 200 characters.' : ''

  async function submit() {
    setBusy(true)
    setError('')
    try {
      const created = await createRequest({
        shelter_id: shelterId,
        item_type: item,
        quantity_needed: quantity,
        ...(note.trim() ? { note: note.trim() } : {}),
      })
      navigate(requestPath(profile.role, created.request_id), { replace: true, state: { notice: 'Request submitted.' } })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the request.')
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <PageHeader title="Request supplies" subtitle={shelterId ? shelterName(shelterId) : undefined} back={back} />
      {error && <Banner tone="urgent">{error}</Banner>}

      {!reviewing && shelterId && (
        <DescribeRequest
          shelterId={shelterId}
          onSent={(count) =>
            navigate(requestsPath(profile.role), {
              replace: true,
              state: { notice: `Submitted ${count} request${count === 1 ? '' : 's'}.` },
            })
          }
        />
      )}

      <section className="card" aria-label="Request form">
        {reviewing ? (
          <>
            <h3>Review request</h3>
            <Facts
              items={[
                { label: 'Shelter', value: shelterName(shelterId) },
                { label: 'Item', value: ITEM_LABELS[item] },
                { label: 'Quantity needed', value: quantity },
                ...(note.trim() ? [{ label: 'Note', value: note.trim() }] : []),
              ]}
            />
            <div className="btn-row">
              <ActionButton type="button" className="primary" busy={busy} busyLabel="Submitting..." disabled={!online} onClick={() => void submit()}>
                Submit request
              </ActionButton>
              <button type="button" disabled={busy} onClick={() => setReviewing(false)}>
                Edit
              </button>
            </div>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!quantityError && !noteError && shelterId) setReviewing(true)
            }}
          >
            <h3>Or fill in the form</h3>
            {isCoordinator ? (
              <Field label="Shelter">
                {({ id }) => (
                  <select id={id} value={shelterId} onChange={(e) => setChosenShelter(e.target.value)} required>
                    {shelters.map((s) => (
                      <option key={s.shelter_id} value={s.shelter_id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            ) : (
              <Field label="Shelter" hint="Requests go to your own shelter.">
                {({ id, describedBy }) => <input id={id} value={shelterName(shelterId)} readOnly aria-describedby={describedBy} />}
              </Field>
            )}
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
            <Field label="Quantity needed (1 to 500)" error={quantityError}>
              {({ id, describedBy }) => (
                <IntegerStepper id={id} value={quantity} onChange={setQuantity} min={1} max={500} label="quantity" describedBy={describedBy} />
              )}
            </Field>
            <Field label="Note (optional)" hint={`${note.length}/200`} error={noteError}>
              {({ id, describedBy }) => (
                <input id={id} aria-describedby={describedBy} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Families arrived tonight" />
              )}
            </Field>
            <button className="primary" disabled={Boolean(quantityError || noteError || !shelterId)}>
              Review request
            </button>
          </form>
        )}
      </section>
    </div>
  )
}

/** Change how many a shelter needs. Keyed by version, so it resets when the numbers change underneath. */
function EditForm({ request, reload }: { request: ShelterRequest; reload: () => Promise<void> }) {
  const { profile, shelterName } = useAppData()
  const navigate = useNavigate()
  const online = useOnline()
  const [quantity, setQuantity] = useState(request.quantity_needed)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const back = { to: requestPath(profile.role, request.request_id), label: 'Request' }

  const invalid = Number.isNaN(quantity)
  const belowCommitted = !invalid && quantity < request.quantity_committed

  async function save() {
    setBusy(true)
    setError('')
    try {
      const updated = await updateRequest(request.request_id, { quantity_needed: quantity, version: request.version })
      navigate(requestPath(profile.role, request.request_id), {
        replace: true,
        state: {
          notice: updated.reroute_triggered
            ? 'Need updated. Deliveries above the new need are being reassigned.'
            : 'Need updated.',
        },
      })
    } catch (err) {
      setError(
        err instanceof ApiClientError && err.status === 409
          ? 'This request changed while you were editing. The latest numbers are shown. Review them and try again.'
          : err instanceof Error
            ? err.message
            : 'Could not update the request.',
      )
      await reload()
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <PageHeader title="Update need" subtitle={`${shelterName(request.shelter_id)} · ${itemName(request.item_type, request.quantity_needed)}`} back={back} />
      {error && <Banner tone="urgent">{error}</Banner>}
      <section className="card">
        <QuantityGroup
          items={[
            { label: 'Needed now', value: request.quantity_needed },
            { label: 'Committed', value: request.quantity_committed },
            { label: 'Delivered', value: request.quantity_delivered },
          ]}
        />
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!invalid) void save()
          }}
        >
          <Field label="New quantity needed (0 to 500)" hint="0 means no more is needed." error={invalid ? 'Enter a whole number from 0 to 500.' : ''}>
            {({ id, describedBy }) => (
              <IntegerStepper id={id} value={quantity} onChange={setQuantity} min={0} max={500} label="quantity" describedBy={describedBy} />
            )}
          </Field>
          {belowCommitted && (
            <Banner tone="attention">
              {request.quantity_committed} are already committed. Lowering below that may reassign or release active deliveries.
            </Banner>
          )}
          <div className="btn-row">
            <ActionButton className="primary" busy={busy} busyLabel="Saving..." disabled={invalid || !online || quantity === request.quantity_needed}>
              Save updated need
            </ActionButton>
            <Link className="action-link ghost" to={back.to}>
              Cancel
            </Link>
          </div>
        </form>
      </section>
    </div>
  )
}

function EditRequest() {
  const { requestId = '' } = useParams()
  const { profile } = useAppData()
  const requests = useResource(() => getAllRequests())
  const back = { to: requestsPath(profile.role), label: 'Requests' }

  if (requests.data === undefined) {
    return (
      <div className="page">
        <PageHeader title="Update need" back={back} />
        {requests.loading ? (
          <Skeleton className="block" />
        ) : (
          <RetryPanel what="this request" message={requests.error} busy={requests.refreshing} onRetry={() => void requests.reload()} />
        )}
      </div>
    )
  }
  const request = requests.data.find((r) => r.request_id === requestId)
  if (!request || request.status !== 'OPEN') {
    return (
      <div className="page">
        <PageHeader title="Update need" back={back} />
        <EmptyState
          title={request ? 'Only open requests can be changed' : 'This request is no longer in your list'}
          action={
            <Link className="action-link" to={back.to}>
              Back to requests
            </Link>
          }
        />
      </div>
    )
  }
  return <EditForm key={request.version} request={request} reload={requests.reload} />
}

export default function RequestEditor({ mode }: { mode: 'new' | 'edit' }) {
  return mode === 'new' ? <NewRequest /> : <EditRequest />
}
