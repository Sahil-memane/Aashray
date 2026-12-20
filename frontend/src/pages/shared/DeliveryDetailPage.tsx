import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowRight, Building2, Check, CircleCheck, Eye, EyeOff, Lock, MapPin, Navigation, Undo2, Volume2 } from 'lucide-react'
import {
  ApiClientError,
  deliverClaim,
  getClaims,
  pickupClaim,
  releaseClaim,
  shareClaimLocation,
  type Claim,
  type ClaimStatus,
} from '../../api/client'
import CodeBoxes from '../../components/CodeBoxes'
import AlertBanners from '../../components/AlertBanners'
import { ActionButton, Banner, ClaimChip, EmptyState, Facts, PageHeader, Sheet, Skeleton, RetryPanel } from '../../components/ui'
import { useAppData } from '../../hooks/appData'
import { useOnline } from '../../hooks/useOnline'
import { useResource } from '../../hooks/useResource'
import { formatClock, formatWhen, itemName } from '../../lib/format'
import { directionsUrl } from '../../lib/maps'
import { deliveriesPath, homePath } from '../../lib/routes'

type SheetKind = 'release' | 'deliver' | 'cant' | 'return' | null

const BACK_LABEL = { VOLUNTEER: 'My deliveries', SHELTER: 'Incoming deliveries', COORDINATOR: 'All deliveries' } as const

function friendly(err: unknown): string {
  if (err instanceof ApiClientError) {
    if (err.code === 'WRONG_CODE') return 'That code is not right. Ask the caretaker to read it out again.'
    if (err.code === 'CODE_LOCKED') return 'Too many wrong codes, so this delivery is locked. Contact the coordinator.'
  }
  return err instanceof Error && err.message ? err.message : 'That did not work. Try again.'
}

/** Which of the three steps are finished. A flagged delivery was already picked up. */
function steps(status: ClaimStatus): ('done' | 'current' | 'todo')[] {
  if (status === 'CLAIMED') return ['done', 'current', 'todo']
  if (status === 'PICKED_UP') return ['done', 'done', 'current']
  if (status === 'DELIVERED') return ['done', 'done', 'done']
  if (status === 'NEEDS_ATTENTION') return ['done', 'done', 'todo']
  return ['todo', 'todo', 'todo']
}

/** Opt-in, volunteer-only. Sends the position every 20 seconds while this page is open and the toggle is on. */
function ShareLocation({ claimId }: { claimId: string }) {
  const [on, setOn] = useState(false)
  const [note, setNote] = useState('')
  const stop = useRef(() => setOn(false))
  useEffect(() => {
    if (!on) return
    const send = () => {
      if (!navigator.geolocation) {
        setNote('This device cannot share location.')
        stop.current()
        return
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          shareClaimLocation(claimId, pos.coords.latitude, pos.coords.longitude)
            .then(() => setNote(`Shared at ${formatClock(Date.now())}. Only while this page is open.`))
            .catch((err) => {
              if (err instanceof ApiClientError && err.status === 429) return
              setNote('Could not send your location right now.')
            })
        },
        () => {
          setNote('Location permission denied. Sharing stopped.')
          stop.current()
        },
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 15_000 },
      )
    }
    send()
    const id = window.setInterval(send, 20_000)
    return () => window.clearInterval(id)
  }, [on, claimId])
  return (
    <section className="card" aria-label="Share my location">
      <div className="row-between">
        <div>
          <strong>Share my location</strong>
          <p className="muted small">Optional. The shelter and coordinators see you on the live map while this delivery is active.</p>
        </div>
        <button type="button" className={on ? 'primary' : ''} aria-pressed={on} onClick={() => { setNote(''); setOn(!on) }}>
          {on ? 'Stop sharing' : 'Share'}
        </button>
      </div>
      {note && <p className="small muted" role="status">{note}</p>}
    </section>
  )
}

/** Caretaker-only. The code is rendered nowhere else, and can be hidden or read aloud. */
function HandoffCode({ code }: { code: string }) {
  const [hidden, setHidden] = useState(false)
  const speak = () => {
    if (!('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(code.split('').join(', ')))
  }
  return (
    <section className="code-panel" aria-label="Handoff code">
      <p className="eyebrow">Your handoff code</p>
      <div className="code-digits" role="img" aria-label={hidden ? 'Handoff code hidden' : `Handoff code ${code.split('').join(' ')}`}>
        {code.split('').map((digit, i) => (
          <span key={i} aria-hidden="true">
            {hidden ? '•' : digit}
          </span>
        ))}
      </div>
      <p className="code-help">Say this code to the volunteer only once the items are in your hands. It confirms you received them.</p>
      <div className="code-actions">
        <button type="button" onClick={speak} disabled={hidden}>
          <Volume2 aria-hidden="true" /> Read it aloud
        </button>
        <button type="button" onClick={() => setHidden(!hidden)}>
          {hidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />} {hidden ? 'Show code' : 'Hide code'}
        </button>
      </div>
      <p className="code-private">Only you see this code. Coordinators and the volunteer never do.</p>
    </section>
  )
}

export default function DeliveryDetailPage() {
  const { claimId = '' } = useParams()
  const { profile, point, shelter, pointName, shelterName, coords } = useAppData()
  const online = useOnline()
  const claims = useResource(() => getClaims(), { pollMs: 5000 })
  const [sheet, setSheet] = useState<SheetKind>(null)
  const [reason, setReason] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sheetError, setSheetError] = useState('')
  const [notice, setNotice] = useState('')

  const role = profile.role
  const back = { to: deliveriesPath(role), label: BACK_LABEL[role] }
  const claim: Claim | undefined = claims.data?.find((c) => c.claim_id === claimId)

  function closeSheet() {
    setSheet(null)
    setReason('')
    setCode('')
    setSheetError('')
  }

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true)
    setError('')
    setSheetError('')
    setNotice('')
    try {
      await action()
      closeSheet()
      setNotice(success)
    } catch (err) {
      if (sheet) setSheetError(friendly(err))
      else setError(friendly(err))
    } finally {
      setBusy(false)
      void claims.reload()
    }
  }

  if (claims.data === undefined) {
    return (
      <div className="page">
        <PageHeader title="Delivery" back={back} />
        {claims.loading ? (
          <div className="stack" aria-busy="true" aria-label="Loading delivery">
            <Skeleton className="block" />
            <Skeleton className="block" />
          </div>
        ) : (
          <RetryPanel what="this delivery" message={claims.error} busy={claims.refreshing} onRetry={() => void claims.reload()} />
        )}
      </div>
    )
  }

  if (!claim) {
    return (
      <div className="page">
        <PageHeader title="Delivery" back={back} />
        <EmptyState
          title="This delivery is no longer in your list"
          text="It may have been released or reassigned."
          action={
            <div className="btn-row">
              <ActionButton type="button" busy={claims.refreshing} onClick={() => void claims.reload()}>
                Refresh list
              </ActionButton>
              <Link className="action-link" to={back.to}>
                {back.label}
              </Link>
            </div>
          }
        />
      </div>
    )
  }

  const pt = point(claim.point_id)
  const sh = shelter(claim.shelter_id)
  const progress = steps(claim.status)
  const locked = claim.failed_code_attempts >= 5
  const triesLeft = Math.max(0, 5 - claim.failed_code_attempts)
  const active = claim.status === 'CLAIMED' || claim.status === 'PICKED_UP'
  const isVolunteer = role === 'VOLUNTEER'
  const stepNames = ['Claimed', 'Picked up', 'Delivered']
  const disabled = busy || !online

  const next =
    claim.status === 'CLAIMED'
      ? isVolunteer
        ? `Go to ${pointName(claim.point_id)} and pick up the bundle.`
        : 'A volunteer is on the way to collect this bundle.'
      : claim.status === 'PICKED_UP'
        ? isVolunteer
          ? `Take it to ${shelterName(claim.shelter_id)}, then ask the caretaker for the 4-digit code.`
          : 'The bundle is on its way.'
        : claim.status === 'NEEDS_ATTENTION'
          ? isVolunteer
            ? 'Keep the items safe. A coordinator will arrange the return.'
            : 'The volunteer could not finish. The bundle needs to be returned.'
          : claim.status === 'DELIVERED'
            ? 'Delivered. Thank you.'
            : 'Released. The bundle is available again.'

  return (
    <div className="page">
      <PageHeader title={`Deliver ${itemName(claim.item_type, claim.quantity)}`} back={back} />
      {isVolunteer && <AlertBanners claimId={claim.claim_id} onChanged={() => void claims.reload()} />}
      {error && <Banner tone="urgent">{error}</Banner>}
      {notice && <Banner tone="success">{notice}</Banner>}
      {claims.error && <Banner tone="attention">Couldn&apos;t refresh this delivery. Showing the last update.</Banner>}

      <section className="hero" aria-label="Delivery summary">
        <div className="row-between">
          <div>
            <p className="muted small">{isVolunteer ? 'You are carrying' : 'Bundle'}</p>
            <h2>{itemName(claim.item_type, claim.quantity)}</h2>
          </div>
          <ClaimChip status={claim.status} />
        </div>
        {claim.status !== 'RELEASED' && (
          <ol className="progress" aria-label="Delivery progress">
            {stepNames.map((name, i) => (
              <li key={name} data-state={progress[i]} aria-current={progress[i] === 'current' ? 'step' : undefined}>
                <span className="dot">{progress[i] === 'done' ? <Check aria-hidden="true" /> : i + 1}</span>
                {name}
              </li>
            ))}
          </ol>
        )}
        <p>{next}</p>
        {claim.reroute_reason && active && (
          <Banner tone="attention">Destination changed: {claim.reroute_reason}</Banner>
        )}
      </section>

      <section className="card" aria-label="Route">
        <h3>Route</h3>
        <ol className="route">
          <li>
            <span className="pin">
              <MapPin aria-hidden="true" />
            </span>
            <div>
              <strong>Pick up at {pointName(claim.point_id)}</strong>
              {pt && <span className="muted small">{pt.address}, {pt.city}</span>}
            </div>
          </li>
          <li>
            <span className="pin">
              <Building2 aria-hidden="true" />
            </span>
            <div>
              <strong>Deliver to {shelterName(claim.shelter_id)}</strong>
              {sh && <span className="muted small">{sh.address}, {sh.city}</span>}
            </div>
          </li>
        </ol>
        {pt && sh && active && role !== 'SHELTER' && (
          <a className="action-link ghost" href={directionsUrl(pt, sh, coords)} target="_blank" rel="noreferrer">
            <Navigation aria-hidden="true" /> Open directions in Google Maps
          </a>
        )}
      </section>

      {isVolunteer && (claim.status === 'CLAIMED' || claim.status === 'PICKED_UP') && <ShareLocation claimId={claim.claim_id} />}

      {role === 'SHELTER' && active && claim.handoff_code && (
        <HandoffCode code={claim.handoff_code} />
      )}

      {claim.status === 'DELIVERED' && (
        <section className="card" style={{ justifyItems: 'center', textAlign: 'center' }}>
          <span className="done-mark">
            <CircleCheck aria-hidden="true" />
          </span>
          <strong>Delivered</strong>
          <p className="muted">The handoff code was confirmed and the shelter&apos;s need was updated.</p>
        </section>
      )}

      <section className="card" aria-label="Details">
        <h3>Details</h3>
        <Facts
          items={[
            { label: 'Claimed', value: formatWhen(claim.created_at) },
            { label: 'Items', value: itemName(claim.item_type, claim.quantity) },
            { label: 'Delivery ID', value: <span className="small">{claim.claim_id}</span> },
          ]}
        />
      </section>

      {/* Actions for this role and state. On a phone the bar stays above the bottom navigation. */}
      {isVolunteer && claim.status === 'CLAIMED' && (
        <div className="action-bar sticky">
          <ActionButton
            type="button"
            className="primary"
            busy={busy && sheet === null}
            busyLabel="Updating..."
            disabled={disabled}
            onClick={() => void run(() => pickupClaim(claim.claim_id), 'Marked as picked up. Head to the shelter.')}
          >
            Mark picked up
          </ActionButton>
          <button type="button" disabled={disabled} onClick={() => setSheet('release')}>
            Release delivery
          </button>
        </div>
      )}
      {isVolunteer && claim.status === 'PICKED_UP' && (
        <div className="action-bar sticky">
          <button type="button" className="primary" disabled={disabled || locked} onClick={() => setSheet('deliver')}>
            {locked ? <Lock aria-hidden="true" /> : null}
            Confirm delivery
          </button>
          <button type="button" disabled={disabled} onClick={() => setSheet('cant')}>
            Can&apos;t deliver
          </button>
        </div>
      )}
      {isVolunteer && claim.status === 'PICKED_UP' && locked && (
        <Banner tone="urgent">Handoff code locked after 5 wrong attempts. Contact the coordinator.</Banner>
      )}
      {role === 'COORDINATOR' && claim.status === 'NEEDS_ATTENTION' && (
        <div className="card">
          <strong>Needs a coordinator</strong>
          <p className="muted">
            Last known custody: the volunteer. The bundle belongs at {pointName(claim.point_id)}. Release it only after it
            is physically back.
          </p>
          <div className="action-bar">
            <button type="button" className="primary" disabled={disabled} onClick={() => setSheet('return')}>
              <Undo2 aria-hidden="true" /> Confirm bundle returned
            </button>
          </div>
        </div>
      )}
      {role === 'COORDINATOR' && claim.status === 'CLAIMED' && (
        <div className="action-bar">
          <button type="button" disabled={disabled} onClick={() => setSheet('release')}>
            Release claim
          </button>
        </div>
      )}
      {(claim.status === 'DELIVERED' || claim.status === 'RELEASED') && (
        <div className="action-bar">
          <Link className="action-link ghost" to={back.to}>
            Back to deliveries
          </Link>
          {isVolunteer && (
            <Link className="action-link" to={homePath('VOLUNTEER')}>
              Find another delivery <ArrowRight aria-hidden="true" />
            </Link>
          )}
        </div>
      )}

      <Sheet open={sheet === 'release'} title="Release this delivery?" onClose={closeSheet}>
        <p className="muted">The bundle becomes available again and the shelter&apos;s need reopens.</p>
        <div className="field">
          <label htmlFor="release-reason">Reason (optional, up to 200 characters)</label>
          <textarea id="release-reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        {sheetError && <Banner tone="urgent">{sheetError}</Banner>}
        <div className="btn-row">
          <ActionButton
            type="button"
            className="primary danger"
            busy={busy}
            busyLabel="Releasing..."
            disabled={!online}
            onClick={() =>
              void run(
                () => releaseClaim(claim.claim_id, reason.trim() || (isVolunteer ? undefined : 'Released by coordinator')),
                'Released. The bundle is available again.',
              )
            }
          >
            Release delivery
          </ActionButton>
          <button type="button" disabled={busy} onClick={closeSheet}>
            Keep it
          </button>
        </div>
      </Sheet>

      <Sheet open={sheet === 'deliver'} title="Confirm delivery" onClose={closeSheet}>
        <p className="muted">Ask the caretaker for the 4-digit handoff code.</p>
        <div className="field">
          <span className="label-text">Handoff code</span>
          <CodeBoxes value={code} onChange={setCode} length={4} label="Handoff code" invalid={claim.failed_code_attempts > 0 && !locked} autoFocus />
          {claim.failed_code_attempts > 0 && !locked && (
            <p className="field-error" role="alert">
              That code didn&apos;t match. {triesLeft} {triesLeft === 1 ? 'try' : 'tries'} left before this handoff locks.
            </p>
          )}
        </div>
        {sheetError && <Banner tone="urgent">{sheetError}</Banner>}
        <div className="btn-row">
          <ActionButton
            type="button"
            className="primary danger"
            busy={busy}
            busyLabel="Releasing..."
            disabled={!online}
            onClick={() =>
              void run(
                () => releaseClaim(claim.claim_id, reason.trim() || (isVolunteer ? undefined : 'Released by coordinator')),
                'Released. The bundle is available again.',
              )
            }
          >
            Release delivery
          </ActionButton>
          <button type="button" disabled={busy} onClick={closeSheet}>
            Keep it
          </button>
        </div>
      </Sheet>

      <Sheet open={sheet === 'deliver'} title="Confirm delivery" onClose={closeSheet}>
        <p className="muted">Ask the caretaker for the 4-digit handoff code.</p>
        <div className="field">
          <label htmlFor="handoff-code">Handoff code</label>
          <input
            id="handoff-code"
            className="code-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={4}
            placeholder="0000"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
          />
          {claim.failed_code_attempts > 0 && !locked && (
            <p className="field-error">{triesLeft} {triesLeft === 1 ? 'try' : 'tries'} left before this delivery locks.</p>
          )}
        </div>
        {sheetError && <Banner tone="urgent">{sheetError}</Banner>}
        <ActionButton
          type="button"
          className="primary"
          busy={busy}
          busyLabel="Checking..."
          disabled={code.length !== 4 || locked || !online}
          onClick={() => void run(() => deliverClaim(claim.claim_id, code), 'Delivered. Thank you!')}
        >
          Confirm handoff
        </ActionButton>
      </Sheet>

      <Sheet open={sheet === 'cant'} title="Can't deliver?" onClose={closeSheet}>
        <p className="muted">A coordinator will be told and will arrange for the bundle to be returned. Keep the items safe.</p>
        <div className="field">
          <label htmlFor="cant-reason">What went wrong? (up to 200 characters)</label>
          <textarea id="cant-reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Road closed" />
        </div>
        {sheetError && <Banner tone="urgent">{sheetError}</Banner>}
        <ActionButton
          type="button"
          className="primary danger"
          busy={busy}
          busyLabel="Flagging..."
          disabled={!online}
          onClick={() =>
            void run(
              () => releaseClaim(claim.claim_id, reason.trim() || 'Could not complete delivery'),
              'Flagged. A coordinator will arrange the return.',
            )
          }
        >
          Flag for a coordinator
        </ActionButton>
      </Sheet>

      <Sheet open={sheet === 'return'} title="Confirm the bundle is back" onClose={closeSheet}>
        <p className="muted">
          Confirm that the bundle is physically back at {pointName(claim.point_id)}. It becomes available again and the
          shelter&apos;s need reopens.
        </p>
        {sheetError && <Banner tone="urgent">{sheetError}</Banner>}
        <div className="btn-row">
          <ActionButton
            type="button"
            className="primary"
            busy={busy}
            busyLabel="Releasing..."
            disabled={!online}
            onClick={() => void run(() => releaseClaim(claim.claim_id, 'Returned to collection point'), 'Released. The bundle is available again.')}
          >
            Yes, it is back
          </ActionButton>
          <button type="button" disabled={busy} onClick={closeSheet}>
            Not yet
          </button>
        </div>
      </Sheet>
    </div>
  )
}
