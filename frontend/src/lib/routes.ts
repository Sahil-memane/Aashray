import type { Role } from '../api/client'

/** Every path in the app, in one place, so a link can never point at a page that does not exist. */
export const homePath = (role: Role) => `/${role.toLowerCase()}`

export const deliveriesPath = (role: Role) =>
  role === 'VOLUNTEER' ? '/volunteer/deliveries' : role === 'SHELTER' ? '/shelter/incoming' : '/coordinator/deliveries'

export const deliveryPath = (role: Role, claimId: string) => `${deliveriesPath(role)}/${encodeURIComponent(claimId)}`

export const requestsPath = (role: Role) => `/${role.toLowerCase()}/requests`

export const requestPath = (role: Role, requestId: string) => `${requestsPath(role)}/${encodeURIComponent(requestId)}`

export const newRequestPath = (role: Role) => `${requestsPath(role)}/new`

export const editRequestPath = (role: Role, requestId: string) => `${requestPath(role, requestId)}/edit`

export const matchPath = (bundleId: string, requestId: string) =>
  `/volunteer/matches/${encodeURIComponent(bundleId)}/${encodeURIComponent(requestId)}`

export const roleTitle: Record<Role, string> = {
  VOLUNTEER: 'Volunteer',
  SHELTER: 'Shelter caretaker',
  COORDINATOR: 'Coordinator',
}
