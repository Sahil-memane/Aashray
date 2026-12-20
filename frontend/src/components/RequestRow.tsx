import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { Building2, ChevronRight } from 'lucide-react'
import type { ShelterRequest } from '../api/client'
import { useAppData } from '../hooks/appData'
import { formatWhen, itemName, itemPlural } from '../lib/format'
import { requestPath } from '../lib/routes'
import { ItemIcon, RequestChip } from './ui'

/** Delivered and committed units as one bar: dark is delivered, light is on its way. */
export function Meter({ request }: { request: ShelterRequest }) {
  const needed = Math.max(1, request.quantity_needed)
  const delivered = Math.min(100, (request.quantity_delivered / needed) * 100)
  const committed = Math.min(100, delivered + (request.quantity_committed / needed) * 100)
  return (
    <div
      className="meter"
      role="img"
      aria-label={`${request.quantity_delivered} delivered and ${request.quantity_committed} on the way, out of ${request.quantity_needed}`}
      style={{ '--d': `${delivered}%`, '--c': `${committed}%` } as CSSProperties}
    />
  )
}

/** One request as a tappable card with its four numbers as separate pieces of text. */
export default function RequestRow({ request, showShelter }: { request: ShelterRequest; showShelter: boolean }) {
  const { profile, shelterName } = useAppData()
  return (
    <Link className={request.status === 'CANCELLED' ? 'req-card cancelled' : 'req-card'} to={requestPath(profile.role, request.request_id)}>
      <ItemIcon type={request.item_type} />
      <div className="req-main">
        <div className="req-head">
          <div>
            <p className="req-title">
              {request.status === 'OPEN'
                ? `${request.quantity_remaining} ${itemPlural(request.item_type)} still needed`
                : itemName(request.item_type, request.quantity_needed)}
            </p>
            <p className="req-sub">
              {showShelter && (
                <>
                  <Building2 aria-hidden="true" /> {shelterName(request.shelter_id)} ·{' '}
                </>
              )}
              added {formatWhen(request.created_at)}
            </p>
          </div>
          <RequestChip status={request.status} />
        </div>
        <Meter request={request} />
        <p className="req-nums">
          <span><b>{request.quantity_needed}</b> needed</span>
          <span className="n-del"><b>{request.quantity_delivered}</b> delivered</span>
          <span className="n-com"><b>{request.quantity_committed}</b> committed</span>
          <span><b>{request.quantity_remaining}</b> remaining</span>
        </p>
      </div>
      <ChevronRight className="req-go" aria-hidden="true" />
    </Link>
  )
}
