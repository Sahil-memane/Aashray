import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Building2, MapPin } from 'lucide-react'
import { createCollectionPoint, createShelter, updateUserRole, type Role } from '../../api/client'
import { ActionButton, Banner, EmptyState, Field, PageHeader, Sheet, SkeletonRows, TempChip } from '../../components/ui'
import { useAppData } from '../../hooks/appData'
import { useOnline } from '../../hooks/useOnline'
import { roleTitle } from '../../lib/routes'

type Tab = 'points' | 'shelters' | 'access'

const TABS: { id: Tab; label: string }[] = [
  { id: 'points', label: 'Collection points' },
  { id: 'shelters', label: 'Shelters' },
  { id: 'access', label: 'Account access' },
]

function range(text: string, min: number, max: number): string {
  const n = Number(text)
  if (text.trim() === '' || Number.isNaN(n)) return 'Enter a number.'
  return n < min || n > max ? `Use a value from ${min} to ${max}.` : ''
}

/** Add a collection point or a shelter. Same fields for both, so one form. */
function PlaceForm({ kind, onSaved }: { kind: 'point' | 'shelter'; onSaved: (message: string) => void }) {
  const { reload } = useAppData()
  const online = useOnline()
  const [form, setForm] = useState({
    name: '',
    address: '',
    city: 'Pune',
    lat: kind === 'point' ? '18.5204' : '18.5308',
    lng: kind === 'point' ? '73.8567' : '73.8475',
  })
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const errors = {
    name: form.name.trim().length < 2 ? 'Enter at least 2 characters.' : '',
    address: form.address.trim().length < 2 ? 'Enter at least 2 characters.' : '',
    city: form.city.trim().length < 2 ? 'Enter at least 2 characters.' : '',
    lat: range(form.lat, -90, 90),
    lng: range(form.lng, -180, 180),
  }
  const invalid = Object.values(errors).some(Boolean)
  const shown = (key: keyof typeof errors) => (touched ? errors[key] : '')

  async function save() {
    setTouched(true)
    if (invalid) return
    setBusy(true)
    setError('')
    const payload = {
      name: form.name.trim(),
      address: form.address.trim(),
      city: form.city.trim(),
      lat: Number(form.lat),
      lng: Number(form.lng),
    }
    try {
      if (kind === 'shelter') await createShelter(payload)
      else await createCollectionPoint(payload)
      await reload()
      onSaved(`Saved ${payload.name}.`)
      setForm((f) => ({ ...f, name: '', address: '' }))
      setTouched(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the place.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="form-grid"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      noValidate
    >
      <h3>{kind === 'point' ? 'Add a collection point' : 'Add a shelter'}</h3>
      <Field label="Name" error={shown('name')}>
        {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} maxLength={100} value={form.name} onChange={set('name')} />}
      </Field>
      <Field label="Address" error={shown('address')}>
        {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} maxLength={200} value={form.address} onChange={set('address')} />}
      </Field>
      <Field label="City" error={shown('city')}>
        {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} maxLength={60} value={form.city} onChange={set('city')} />}
      </Field>
      <Field label="Latitude (-90 to 90)" error={shown('lat')}>
        {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} inputMode="decimal" value={form.lat} onChange={set('lat')} />}
      </Field>
      <Field label="Longitude (-180 to 180)" error={shown('lng')}>
        {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} inputMode="decimal" value={form.lng} onChange={set('lng')} />}
      </Field>
      {error && <Banner tone="urgent">{error}</Banner>}
      <ActionButton className="primary" busy={busy} busyLabel="Saving..." disabled={!online}>
        Save place
      </ActionButton>
    </form>
  )
}

function AccessForm({ onSaved }: { onSaved: (message: string) => void }) {
  const { shelters, shelterName } = useAppData()
  const online = useOnline()
  const [userId, setUserId] = useState('')
  const [role, setRole] = useState<Role>('SHELTER')
  const [shelterId, setShelterId] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const chosenShelter = shelterId || shelters[0]?.shelter_id || ''
  const idError = userId.trim() === '' ? 'Paste the user ID from their Account page.' : ''
  const shelterError = role === 'SHELTER' && !chosenShelter ? 'Add a shelter first.' : ''

  async function save() {
    setBusy(true)
    setError('')
    try {
      const updated = await updateUserRole(userId.trim(), { role, ...(role === 'SHELTER' ? { shelter_id: chosenShelter } : {}) })
      setConfirming(false)
      setUserId('')
      onSaved(`${updated.name} is now ${roleTitle[updated.role].toLowerCase()}${updated.shelter_id ? ` at ${shelterName(updated.shelter_id)}` : ''}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the role.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!idError && !shelterError) setConfirming(true)
        }}
      >
        <h3>Change account access</h3>
        <p className="muted small">
          Ask the person for their user ID (Account page, &quot;Copy my user ID&quot;). Caretakers must be linked to a shelter.
        </p>
        <Field label="User ID">
          {({ id, describedBy }) => (
            <input id={id} aria-describedby={describedBy} value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="Cognito user ID" autoComplete="off" />
          )}
        </Field>
        <Field label="Role">
          {({ id }) => (
            <select id={id} value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="VOLUNTEER">Volunteer</option>
              <option value="SHELTER">Shelter caretaker</option>
              <option value="COORDINATOR">Coordinator</option>
            </select>
          )}
        </Field>
        {role === 'SHELTER' && (
          <Field label="Linked shelter" error={shelterError}>
            {({ id, describedBy }) => (
              <select id={id} aria-describedby={describedBy} value={chosenShelter} onChange={(e) => setShelterId(e.target.value)}>
                {shelters.map((s) => (
                  <option key={s.shelter_id} value={s.shelter_id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <button className="primary" disabled={Boolean(idError || shelterError)}>
          Review change
        </button>
      </form>

      <Sheet open={confirming} title="Save this role?" onClose={() => setConfirming(false)}>
        <p>
          <strong>{roleTitle[role]}</strong>
          {role === 'SHELTER' && <> at <strong>{shelterName(chosenShelter)}</strong></>}
        </p>
        <p className="muted small" style={{ overflowWrap: 'anywhere' }}>
          User ID: {userId.trim()}
        </p>
        {error && <Banner tone="urgent">{error}</Banner>}
        <div className="btn-row">
          <ActionButton type="button" className="primary" busy={busy} busyLabel="Saving..." disabled={!online} onClick={() => void save()}>
            Save role
          </ActionButton>
          <button type="button" disabled={busy} onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </div>
      </Sheet>
    </>
  )
}

export default function Places() {
  const { points, shelters, loading } = useAppData()
  const [params, setParams] = useSearchParams()
  const [notice, setNotice] = useState('')
  const tab: Tab = TABS.find((t) => t.id === params.get('tab'))?.id ?? 'points'

  return (
    <div className="page">
      <PageHeader title="Places & access" subtitle="Where bundles are collected, where they go, and who can do what" />
      <div className="segmented" role="tablist" aria-label="Places and access">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => {
              setNotice('')
              setParams(t.id === 'points' ? {} : { tab: t.id }, { replace: true })
            }}
          >
            {t.label}
            {t.id === 'points' ? ` (${points.length})` : t.id === 'shelters' ? ` (${shelters.length})` : ''}
          </button>
        ))}
      </div>
      {notice && <Banner tone="success" onClose={() => setNotice('')}>{notice}</Banner>}

      <div className="card">
        {tab === 'access' ? (
          <AccessForm onSaved={setNotice} />
        ) : (
          <PlaceForm key={tab} kind={tab === 'points' ? 'point' : 'shelter'} onSaved={setNotice} />
        )}
      </div>

      {tab === 'points' && (
        <section className="stack" aria-label="Collection points">
          <h2>Collection points ({points.length})</h2>
          {loading ? (
            <SkeletonRows count={2} label="Loading collection points" />
          ) : points.length === 0 ? (
            <EmptyState icon={MapPin} title="No collection points yet" text="Add one above to start receiving stock." />
          ) : (
            <ul className="list">
              {points.map((p) => (
                <li key={p.point_id}>
                  <div className="row-card">
                    <div className="row-title">
                      <span className="item-icon">
                        <MapPin aria-hidden="true" />
                      </span>
                      <span>{p.name}</span>
                    </div>
                    <div className="row-meta">
                      <span>
                        {p.address}, {p.city}
                      </span>
                      <span>{p.point_id}</span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'shelters' && (
        <section className="stack" aria-label="Shelters">
          <h2>Shelters ({shelters.length})</h2>
          {loading ? (
            <SkeletonRows count={2} label="Loading shelters" />
          ) : shelters.length === 0 ? (
            <EmptyState icon={Building2} title="No shelters yet" text="Add one above." />
          ) : (
            <ul className="list">
              {shelters.map((s) => (
                <li key={s.shelter_id}>
                  <div className="row-card">
                    <div className="row-title">
                      <span className="item-icon">
                        <Building2 aria-hidden="true" />
                      </span>
                      <span>{s.name}</span>
                    </div>
                    <div className="chips">
                      <TempChip celsius={s.tonight_min_c} />
                    </div>
                    <div className="row-meta">
                      <span>
                        {s.address}, {s.city}
                      </span>
                      <span>{s.shelter_id}</span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
