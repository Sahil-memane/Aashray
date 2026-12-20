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
  forecast_updated_at?: string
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

export type ClaimStatus = 'CLAIMED' | 'PICKED_UP' | 'DELIVERED' | 'RELEASED' | 'NEEDS_ATTENTION'

export type Claim = {
  claim_id: string
  bundle_id: string
  request_id: string
  volunteer_id: string
  shelter_id: string
  point_id: string
  item_type: ItemType
  quantity: number
  status: ClaimStatus
  handoff_code?: string // only sent to the receiving caretaker and coordinators
  failed_code_attempts: number
  reroute_reason?: string
  expires_at: string
  created_at: string
}

export type StressAttemptRow = {
  index: number
  attempt_no: number
  volunteer_id: string
  name: string
  area: string
  lat: number
  lng: number
  dist_to_point_km: number
  total_trip_km: number
  trip_minutes: number
  match_score: number
  idempotency_key: string
  http_status: number
  error_code: string
  claim_id: string | null
  latency_ms: number
}

export type StressDemoBundle = {
  bundle_id: string
  request_id: string
  item_type: ItemType
  quantity: number
  point_name: string
  point_lat: number
  point_lng: number
  shelter_name: string
  shelter_lat: number
  shelter_lng: number
  tonight_min_c: number
  coldness: number
  urgency: number
  point_to_shelter_km: number
  final_status: string
  final_version: number
  active_claim_id: string | null
  request_remaining_after: number
}

export type StressResult = {
  attempts: number
  winners: number
  rejected: number
  throttled: number
  errors: number
  claims_stored: number
  double_bookings: number
  verified: boolean
  duration_ms: number
  ran_at?: string
  demo_bundle?: StressDemoBundle
  winner?: StressAttemptRow | null
  cohort?: StressAttemptRow[]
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
/** Requests in every status, newest first. The API lists one status at a time, and the detail page
 *  must still find a request that has been fulfilled or cancelled. */
export const getAllRequests = async () => {
  const [open, fulfilled, cancelled] = await Promise.all([
    getRequests('OPEN'),
    getRequests('FULFILLED'),
    getRequests('CANCELLED'),
  ])
  return [...open, ...fulfilled, ...cancelled].sort((a, b) => b.created_at.localeCompare(a.created_at))
}
export const createRequest = (data: {
  shelter_id: string
  item_type: ItemType
  quantity_needed: number
  note?: string
}) => apiFetch<ShelterRequest>('/requests', { method: 'POST', body: JSON.stringify(data) })

export interface ParsedRequest {
  items: { item_type: ItemType; quantity: number }[]
  needs_clarification: string | null
  assumptions: string[]
  parser: string
}

/** Turns a sentence into a draft. Saves nothing: the shelter must confirm and submit it. */
export const parseRequestText = (text: string) =>
  apiFetch<ParsedRequest>('/requests/parse', { method: 'POST', body: JSON.stringify({ text }) })

export const updateRequest = (
  requestId: string,
  data: { quantity_needed: number; version: number; note?: string },
) =>
  apiFetch<ShelterRequest>(`/requests/${encodeURIComponent(requestId)}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })

// A fresh Idempotency-Key per tap. Retrying the SAME tap reuses the key (see VolunteerPage),
// so a flaky network can never create two claims.
export const createClaim = (bundleId: string, requestId: string, idempotencyKey: string) =>
  apiFetch<Claim>('/claims', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({ bundle_id: bundleId, request_id: requestId }),
  })

export const runStressTest = (attempts: number) =>
  apiFetch<StressResult>('/demo/stress', { method: 'POST', body: JSON.stringify({ attempts }) })

export const getClaims = (status?: ClaimStatus) =>
  apiFetch<{ items: Claim[] }>(`/claims${status ? `?status=${status}` : ''}`).then((d) => d.items)

const claimPath = (id: string, action: string) => `/claims/${encodeURIComponent(id)}/${action}`

export const pickupClaim = (id: string) => apiFetch<Claim>(claimPath(id, 'pickup'), { method: 'POST' })

export const deliverClaim = (id: string, handoffCode: string) =>
  apiFetch<Claim>(claimPath(id, 'deliver'), {
    method: 'POST',
    body: JSON.stringify({ handoff_code: handoffCode }),
  })

export const releaseClaim = (id: string, reason?: string) =>
  apiFetch<Claim>(claimPath(id, 'release'), {
    method: 'POST',
    ...(reason ? { body: JSON.stringify({ reason }) } : {}),
  })

export type Match = {
  bundle_id: string
  request_id: string
  item_type: ItemType
  quantity: number
  point_id: string
  point_name: string
  point_lat: number
  point_lng: number
  shelter_id: string
  shelter_name: string
  shelter_lat: number
  shelter_lng: number
  quantity_short: number
  tonight_min_c: number | null
  score: number
  distance_km: number
  trip_minutes: number
  estimated: boolean
  reason: string
}

export const getMatches = (origin?: { lat: number; lng: number }) =>
  apiFetch<{ items: Match[]; located: boolean }>(
    `/matches${origin ? `?lat=${origin.lat}&lng=${origin.lng}` : ''}`,
  )

export type AppNotification = {
  id: string
  type: 'REROUTE' | 'RELEASED' | 'HANDED_OFF' | 'URGENT'
  message: string
  claim_id?: string
  can_decline?: boolean // true for a redirect the volunteer may refuse
  read: boolean
  sort_key: string
}

export const getNotifications = (since?: string) =>
  apiFetch<{ items: AppNotification[] }>(
    `/notifications${since ? `?since=${encodeURIComponent(since)}` : ''}`,
  ).then((d) => d.items)

export const markNotificationRead = (id: string) =>
  apiFetch<{ id: string; read: boolean }>('/notifications/read', {
    method: 'POST',
    body: JSON.stringify({ id }),
  })

export const updateUserRole = (
  userId: string,
  data: { role: Role; shelter_id?: string },
) =>
  apiFetch<Profile>(`/users/${encodeURIComponent(userId)}/role`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })

export type InventoryRow = {
  point_id: string
  item_type: ItemType
  available: number
  reserved: number
  in_transit: number
  delivered: number
  total: number
}

export type StockEvent = {
  station: string
  sort_key: string
  point_id: string
  item_type: ItemType
  type: 'RECEIVED' | 'CLAIMED' | 'PICKED_UP' | 'DELIVERED' | 'RELEASED' | 'RETURNED'
  quantity: number
  actor: string
  bundle_id?: string
  claim_id?: string
  created_at: string
}

export const getInventory = (pointId?: string) =>
  apiFetch<{ items: InventoryRow[]; events: StockEvent[] }>(
    `/inventory${pointId ? `?point_id=${encodeURIComponent(pointId)}` : ''}`,
  )

export type MapPoint = {
  point_id: string
  name: string
  address: string
  city: string
  lat: number
  lng: number
  available_units: number
  breakdown: Record<string, number>
}

export type MapShelter = {
  shelter_id: string
  name: string
  address: string
  city: string
  lat: number
  lng: number
  tonight_min_c: number | null
  shortfall: number
  items_needed: Record<string, number>
  urgency_color: 'red' | 'amber' | 'green'
}

export type MapVolunteer = {
  claim_id: string
  shelter_id: string
  shelter_name: string
  point_id: string
  point_name: string
  item_type: ItemType
  quantity: number
  status: ClaimStatus
  lat: number
  lng: number
  updated_at: string
  age_seconds: number
}

export type MapData = {
  points: MapPoint[]
  shelters: MapShelter[]
  volunteers: MapVolunteer[]
}

export const getMapData = () => apiFetch<MapData>('/map')

export const shareClaimLocation = (claimId: string, lat: number, lng: number) =>
  apiFetch<null>(`/claims/${encodeURIComponent(claimId)}/location`, {
    method: 'POST',
    body: JSON.stringify({ lat, lng }),
  })

export type PlanItem = {
  bundle_id: string
  request_id: string
  item_type: ItemType
  quantity: number
  point_id: string
  point_name: string
  shelter_id: string
  shelter_name: string
  tonight_min_c: number | null
  trip_minutes: number
  days_skipped: number
  estimated: boolean
  reason: string
}

export type PlanGap = {
  request_id: string
  shelter_id: string
  shelter_name: string
  item_type: ItemType
  unmet_units: number
  tonight_min_c: number | null
  reason: string
}

export type PlanMetrics = {
  trips: number
  total_units: number
  cold_units: number
  total_minutes: number
}

export type PlanStopStep = {
  kind: 'pickup' | 'drop'
  claim_id: string
  place_id: string
  place_name: string
}

export type PlanResponse = {
  simulation_label: string
  trips_requested: number
  estimated: boolean
  summary: string
  plan: PlanItem[]
  metrics: PlanMetrics
  gaps: PlanGap[]
  baseline?: PlanItem[]
  baseline_metrics?: PlanMetrics
  active_stop_order?: PlanStopStep[]
}

export type OnRouteItem = {
  bundle_id: string
  request_id: string
  item_type: ItemType
  quantity: number
  point_id: string
  point_name: string
  shelter_id: string
  shelter_name: string
  tonight_min_c: number | null
  extra_minutes: number
  direct_minutes?: number
  detour_minutes?: number
  pickup_minutes?: number
  delivery_minutes?: number
  finish_minutes?: number
  score: number
  estimated: boolean
  stops: string[]
  reason: string
}

export const getPlan = (trips = 10) => apiFetch<PlanResponse>(`/plan?trips=${trips}`)

export const findOnRoute = (
  start: { lat: number; lng: number },
  end: { lat: number; lng: number },
  departAt?: string,
  maxExtraMinutes = 10,
) =>
  apiFetch<{ items: OnRouteItem[]; estimated: boolean; direct_minutes?: number }>('/plan/on-route', {
    method: 'POST',
    body: JSON.stringify({
      start,
      end,
      ...(departAt ? { depart_at: departAt } : {}),
      max_extra_minutes: maxExtraMinutes,
    }),
  })
