import { fetchAuthSession } from 'aws-amplify/auth'

export type Role = 'VOLUNTEER' | 'SHELTER' | 'COORDINATOR'
export type ItemType = 'BLANKET' | 'JACKET_ADULT' | 'JACKET_CHILD' | 'SWEATER'

export const ITEM_LABELS: Record<ItemType, string> = {
  BLANKET: 'Blankets',
  JACKET_ADULT: 'Adult Jackets',
  JACKET_CHILD: 'Child Jackets',
  SWEATER: 'Sweaters',
}

export type Profile = {
  user_id: string
  name: string
  role: Role
  shelter_id?: string
}

export type Shelter = {
  shelter_id: string
  name: string
  address: string
  city: string
  lat: number
  lng: number
  active: boolean
  tonight_min_c?: number
}

export type CollectionPoint = {
  point_id: string
  name: string
  address: string
  city: string
  lat: number
  lng: number
  active: boolean
}

export type Bundle = {
  bundle_id: string
  point_id: string
  item_type: ItemType
  quantity: number
  status: 'AVAILABLE' | 'CLAIMED' | 'PICKED_UP' | 'DELIVERED'
  version: number
  created_at: string
}

export type ShelterRequest = {
  request_id: string
  shelter_id: string
  item_type: ItemType
  quantity_needed: number
  quantity_committed: number
  quantity_delivered: number
  quantity_remaining: number
  status: 'OPEN' | 'FULFILLED' | 'CANCELLED'
  note?: string
  version: number
  created_at: string
  reroute_triggered?: boolean
}

export class ApiClientError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = (await fetchAuthSession()).tokens?.accessToken
  if (!token) throw new ApiClientError(401, 'UNAUTHENTICATED', 'Sign in to continue.')
  const base = import.meta.env.VITE_API_URL.replace(/\/+$/, '')
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token.toString()}`)
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const response = await fetch(`${base}${path}`, { ...init, headers })
  const text = await response.text()
  const body = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new ApiClientError(
      response.status,
      body?.error?.code ?? 'REQUEST_FAILED',
      body?.error?.message ?? 'Request failed.',
    )
  }
  return body as T
}

export async function getProfile(): Promise<Profile | null> {
  const token = (await fetchAuthSession()).tokens?.accessToken
  if (!token) return null
  return apiFetch<Profile>('/me')
}

export const getShelters = () => apiFetch<{ items: Shelter[] }>('/shelters').then((d) => d.items)
export const createShelter = (data: Omit<Shelter, 'shelter_id' | 'active' | 'tonight_min_c'>) =>
  apiFetch<Shelter>('/shelters', { method: 'POST', body: JSON.stringify(data) })

export const getCollectionPoints = () =>
  apiFetch<{ items: CollectionPoint[] }>('/collection-points').then((d) => d.items)
export const createCollectionPoint = (data: Omit<CollectionPoint, 'point_id' | 'active'>) =>
  apiFetch<CollectionPoint>('/collection-points', { method: 'POST', body: JSON.stringify(data) })

export const getBundles = (status = 'AVAILABLE') =>
  apiFetch<{ items: Bundle[] }>(`/bundles?status=${encodeURIComponent(status)}`).then((d) => d.items)
export const createBundle = (data: { point_id: string; item_type: ItemType; quantity: number }) =>
  apiFetch<Bundle>('/bundles', { method: 'POST', body: JSON.stringify(data) })

export const getRequests = (status = 'OPEN') =>
  apiFetch<{ items: ShelterRequest[] }>(`/requests?status=${encodeURIComponent(status)}`).then(
    (d) => d.items,
  )
export const createRequest = (data: {
  shelter_id: string
  item_type: ItemType
  quantity_needed: number
  note?: string
}) => apiFetch<ShelterRequest>('/requests', { method: 'POST', body: JSON.stringify(data) })

export const updateRequest = (
  requestId: string,
  data: { quantity_needed: number; version: number; note?: string },
) =>
  apiFetch<ShelterRequest>(`/requests/${encodeURIComponent(requestId)}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })
