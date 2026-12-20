import { Link } from 'react-router-dom'
import { ArrowRight, Building2, ChevronRight, MapPin } from 'lucide-react'
import type { Claim } from '../api/client'
import { useAppData } from '../hooks/appData'
import { formatWhen, itemName } from '../lib/format'
import { deliveryPath } from '../lib/routes'
import { Chip, ClaimChip, ItemIcon } from './ui'

/** One delivery as a tappable card: what, from where to where, and its state. */
export default function DeliveryRow({ claim }: { claim: Claim }) {
  const { profile, pointName, shelterName } = useAppData()
  const rerouted = Boolean(claim.reroute_reason) && (claim.status === 'CLAIMED' || claim.status === 'PICKED_UP')
  return (
    <Link className="req-card" to={deliveryPath(profile.role, claim.claim_id)}>
      <ItemIcon type={claim.item_type} />
      <div className="req-main">
        <div className="req-head">
          <div>
            <p className="req-title">{itemName(claim.item_type, claim.quantity)}</p>
            <p className="req-sub">
              <MapPin aria-hidden="true" /> {pointName(claim.point_id)} <ArrowRight aria-hidden="true" />
              <Building2 aria-hidden="true" /> {shelterName(claim.shelter_id)}
            </p>
          </div>
          <div className="chips end">
            <ClaimChip status={claim.status} />
            {rerouted && <Chip tone="attention">Destination changed</Chip>}
          </div>
        </div>
        <p className="req-sub">Claimed {formatWhen(claim.created_at)}</p>
      </div>
      <ChevronRight className="req-go" aria-hidden="true" />
    </Link>
  )
}
