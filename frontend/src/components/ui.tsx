import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  BedDouble,
  ChevronLeft,
  CircleCheck,
  Clock,
  Copy,
  Info,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Shirt,
  Snowflake,
  Thermometer,
  TriangleAlert,
  Truck,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react'
import type { ClaimStatus, ItemType, ShelterRequest } from '../api/client'
import { useOnline } from '../hooks/useOnline'
import type { Resource } from '../hooks/useResource'
import { coldLabel, timeAgo } from '../lib/format'

export type Tone = 'attention' | 'urgent' | 'transit' | 'success' | 'neutral' | 'cold' | 'marigold' | 'frost' | 'cool'

/* ------------------------------------------------------------------ loading and failure */

/** A slowly turning snowflake: the one loading mark used across the app. */
export function Spinner({ label = 'Loading', small = false }: { label?: string; small?: boolean }) {
  return (
    <span className={small ? 'spinner small' : 'spinner'} role="status" aria-label={label}>
      <Snowflake aria-hidden="true" />
    </span>
  )
}

export function Skeleton({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return <span className={`skeleton ${className}`} style={style} aria-hidden="true" />
}

/** Placeholder rows shaped like the real list rows, so the page does not jump when data arrives. */
export function SkeletonRows({ count = 3, label = 'Loading' }: { count?: number; label?: string }) {
  return (
    <ul className="list" aria-busy="true" aria-label={label}>
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="row-card skeleton-row">
          <Skeleton className="w-40" />
          <Skeleton className="w-70" />
          <Skeleton className="w-30" />
        </li>
      ))}
    </ul>
  )
}

export function RetryPanel({
  what,
  message,
  onRetry,
  busy = false,
}: {
  what: string
  message?: string
  onRetry: () => void
  busy?: boolean
}) {
  return (
    <div className="retry" role="alert">
      <TriangleAlert aria-hidden="true" />
      <div>
        <strong>Couldn&apos;t load {what}</strong>
        {message && <p className="muted small">{message}</p>}
      </div>
      <button type="button" disabled={busy} onClick={onRetry}>
        {busy ? <Spinner small label="Retrying" /> : <RefreshCw aria-hidden="true" />} Try again
      </button>
    </div>
  )
}

/** Standard loading / failed / stale handling for one resource. Keeps last data when a refresh fails. */
export function Async<T>({
  resource,
  what,
  skeleton,
  children,
}: {
  resource: Resource<T>
  what: string
  skeleton?: ReactNode
  children: (data: T) => ReactNode
}) {
  if (resource.data === undefined) {
    if (resource.loading) return <>{skeleton ?? <SkeletonRows label={`Loading ${what}`} />}</>
    return (
      <RetryPanel what={what} message={resource.error} busy={resource.refreshing} onRetry={() => void resource.reload()} />
    )
  }
  return (
    <>
      {resource.error && (
        <Banner tone="attention">
          Couldn&apos;t refresh {what}. Showing the last update.{' '}
          <button type="button" className="link" onClick={() => void resource.reload()}>
            Try again
          </button>
        </Banner>
      )}
      {children(resource.data)}
    </>
  )
}

export function EmptyState({
  icon: Icon = Snowflake,
  title,
  text,
  action,
}: {
  icon?: LucideIcon
  title: string
  text?: string
  action?: ReactNode
}) {
  return (
    <div className="empty">
      <Icon aria-hidden="true" />
      <strong>{title}</strong>
      {text && <p className="muted">{text}</p>}
      {action}
    </div>
  )
}

export function OfflineBanner() {
  const online = useOnline()
  if (online) return null
  return (
    <p className="offline" role="status">
      <WifiOff aria-hidden="true" /> Connection lost. Showing last update. Changes are paused until you reconnect.
    </p>
  )
}

/* ------------------------------------------------------------------ page structure */

export function PageHeader({
  title,
  subtitle,
  back,
  actions,
}: {
  title: string
  subtitle?: ReactNode
  back?: { to: string; label: string }
  actions?: ReactNode
}) {
  useEffect(() => {
    document.title = `${title} · Aashray`
  }, [title])
  return (
    <header className="page-head">
      {back && (
        <Link className="back-link" to={back.to}>
          <ChevronLeft aria-hidden="true" /> {back.label}
        </Link>
      )}
      <div className="page-head-row">
        <div>
          <h1>{title}</h1>
          {subtitle && <p className="muted page-sub">{subtitle}</p>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </div>
    </header>
  )
}

/** "Updated 2 min ago" plus a refresh button. The age keeps ticking without refetching. */
export function RefreshBar({ resource }: { resource: Pick<Resource<unknown>, 'updatedAt' | 'refreshing' | 'reload'> }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 15_000)
    return () => window.clearInterval(id)
  }, [])
  return (
    <div className="refresh-bar">
      <span className="muted small">
        {resource.updatedAt ? `Updated ${timeAgo(resource.updatedAt)}` : 'Not updated yet'}
      </span>
      <button
        type="button"
        className="icon-only"
        aria-label="Refresh"
        disabled={resource.refreshing}
        onClick={() => void resource.reload()}
      >
        <RefreshCw aria-hidden="true" className={resource.refreshing ? 'turning' : undefined} />
      </button>
    </div>
  )
}

export function Banner({
  tone = 'attention',
  children,
  onClose,
}: {
  tone?: 'attention' | 'urgent' | 'success' | 'info'
  children: ReactNode
  onClose?: () => void
}) {
  const Icon = tone === 'success' ? CircleCheck : tone === 'info' ? Info : TriangleAlert
  return (
    <div className={`banner ${tone}`} role={tone === 'urgent' ? 'alert' : 'status'}>
      <Icon aria-hidden="true" />
      <div>{children}</div>
      {onClose && (
        <button type="button" className="icon-only plain" aria-label="Dismiss" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ status and facts */

export function Chip({ tone = 'neutral', icon: Icon, children }: { tone?: Tone; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={`chip ${tone}`}>
      {Icon && <Icon aria-hidden="true" />}
      {children}
    </span>
  )
}

const CLAIM_CHIPS: Record<ClaimStatus, { tone: Tone; icon: LucideIcon; label: string }> = {
  CLAIMED: { tone: 'transit', icon: Clock, label: 'Claimed' },
  PICKED_UP: { tone: 'marigold', icon: Truck, label: 'Picked up' },
  NEEDS_ATTENTION: { tone: 'urgent', icon: TriangleAlert, label: 'Needs attention' },
  DELIVERED: { tone: 'success', icon: CircleCheck, label: 'Delivered' },
  RELEASED: { tone: 'neutral', icon: RotateCcw, label: 'Released' },
}

export function ClaimChip({ status }: { status: ClaimStatus }) {
  const { tone, icon, label } = CLAIM_CHIPS[status]
  return (
    <Chip tone={tone} icon={icon}>
      {label}
    </Chip>
  )
}

export function RequestChip({ status }: { status: ShelterRequest['status'] }) {
  if (status === 'FULFILLED') return <Chip tone="success" icon={CircleCheck}>Fulfilled</Chip>
  if (status === 'CANCELLED') return <Chip tone="neutral" icon={X}>Cancelled</Chip>
  return <Chip tone="transit" icon={Clock}>Open</Chip>
}

export function TempChip({ celsius }: { celsius: number | null | undefined }) {
  if (celsius === null || celsius === undefined) return <Chip tone="neutral" icon={Thermometer}>Forecast unavailable</Chip>
  return (
    <Chip tone={celsius <= 8 ? 'frost' : celsius <= 12 ? 'cold' : 'cool'} icon={Thermometer}>
      <span>{celsius}°C</span>
      <span className="chip-note">{coldLabel(celsius)}</span>
    </Chip>
  )
}

export function ItemIcon({ type }: { type: ItemType }) {
  const Icon = type === 'BLANKET' ? BedDouble : Shirt
  return (
    <span className="item-icon">
      <Icon aria-hidden="true" />
    </span>
  )
}

/** Separate labelled numbers, so a quantity is never squeezed into one sentence. */
export function QuantityGroup({ items }: { items: { label: string; value: number | string; emphasis?: boolean }[] }) {
  return (
    <dl className="qty-group">
      {items.map((item) => (
        <div key={item.label} className={item.emphasis ? 'emphasis' : undefined}>
          <dd>{item.value}</dd>
          <dt>{item.label}</dt>
        </div>
      ))}
    </dl>
  )
}

/** Key and value pairs in a tidy grid. */
export function Facts({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="facts">
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/* ------------------------------------------------------------------ forms */

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string
  hint?: string
  error?: string
  children: (ids: { id: string; describedBy: string | undefined }) => ReactNode
}) {
  const id = useId()
  const hintId = hint || error ? `${id}-note` : undefined
  return (
    <div className={error ? 'field has-error' : 'field'}>
      <label htmlFor={id}>{label}</label>
      {children({ id, describedBy: hintId })}
      {(hint || error) && (
        <p id={hintId} className={error ? 'field-error' : 'muted small'}>
          {error ?? hint}
        </p>
      )}
    </div>
  )
}

/** Whole-number input with + and - buttons that still accepts typing. Reports NaN while blank or out of range. */
export function IntegerStepper({
  id,
  value,
  onChange,
  min,
  max,
  label,
  describedBy,
}: {
  id?: string
  value: number
  onChange: (next: number) => void
  min: number
  max: number
  label: string
  describedBy?: string
}) {
  const [text, setText] = useState(Number.isNaN(value) ? '' : String(value))
  const apply = (n: number) => {
    setText(Number.isNaN(n) ? '' : String(n))
    onChange(n)
  }
  const current = Number.isNaN(value) ? min : value
  return (
    <div className="stepper">
      <button type="button" aria-label={`Decrease ${label}`} disabled={current <= min} onClick={() => apply(Math.max(min, current - 1))}>
        <Minus aria-hidden="true" />
      </button>
      <input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        aria-describedby={describedBy}
        value={text}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, '').slice(0, 4)
          setText(digits)
          const n = digits === '' ? NaN : Number(digits)
          onChange(Number.isNaN(n) || n < min || n > max ? NaN : n)
        }}
        onBlur={() => setText(Number.isNaN(value) ? '' : String(value))}
      />
      <button type="button" aria-label={`Increase ${label}`} disabled={current >= max} onClick={() => apply(Math.min(max, current + 1))}>
        <Plus aria-hidden="true" />
      </button>
    </div>
  )
}

/** Bottom sheet on phones, centred dialog on larger screens. Native <dialog>: focus stays inside, Escape closes. */
export function Sheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      {open && (
        <div className="sheet-body">
          <div className="row-between">
            <h2 id={titleId}>{title}</h2>
            <button type="button" className="icon-only plain" aria-label="Close" onClick={onClose}>
              <X aria-hidden="true" />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  )
}

/** A button that shows the snowflake while its action runs. */
export function ActionButton({
  busy,
  busyLabel,
  children,
  ...rest
}: {
  busy?: boolean
  busyLabel?: string
  children: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} disabled={rest.disabled || busy} aria-busy={busy || undefined}>
      {busy && <Spinner small label={busyLabel ?? 'Working'} />}
      {busy && busyLabel ? busyLabel : children}
    </button>
  )
}

export function CopyId({ value }: { value: string }) {
  const [message, setMessage] = useState('')
  return (
    <>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            setMessage('User ID copied.')
          } catch {
            setMessage('Select the user ID above to copy it.')
          }
        }}
      >
        <Copy aria-hidden="true" /> Copy my user ID
      </button>
      {message && (
        <p role="status" className="muted small">
          {message}
        </p>
      )}
    </>
  )
}
