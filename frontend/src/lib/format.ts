import type { ClaimStatus, ItemType } from '../api/client'

const NAMES: Record<ItemType, [string, string]> = {
  BLANKET: ['blanket', 'blankets'],
  JACKET_ADULT: ['adult jacket', 'adult jackets'],
  JACKET_CHILD: ['child jacket', 'child jackets'],
  SWEATER: ['sweater', 'sweaters'],
}

/** "10 blankets", "1 child jacket". */
export function itemName(type: ItemType, quantity: number): string {
  return `${quantity} ${NAMES[type][quantity === 1 ? 0 : 1]}`
}

/** Just the noun, plural: "blankets". */
export function itemPlural(type: ItemType): string {
  return NAMES[type][1]
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}

/** "just now", "2 min ago", "3 h ago", "2 d ago". */
export function timeAgo(then: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - then) / 1000))
  if (seconds < 20) return 'just now'
  if (seconds < 90) return '1 min ago'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return `${Math.round(hours / 24)} d ago`
}

const IST = 'Asia/Kolkata'
const clock = new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit', hour12: true })
const dayOnly = new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short' })
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: IST })

export function parseTime(iso: string | undefined): number | undefined {
  if (!iso) return undefined
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? undefined : ms
}

/** Local IST time, with the date when it is not today. */
export function formatWhen(iso: string | undefined): string {
  const ms = parseTime(iso)
  if (ms === undefined) return ''
  const same = dayKey.format(ms) === dayKey.format(Date.now())
  return same ? clock.format(ms) : `${dayOnly.format(ms)}, ${clock.format(ms)}`
}

/** Group label for an alert list: "Today", "Yesterday" or "20 Dec". */
export function dayLabel(ms: number | undefined): string {
  if (ms === undefined) return 'Earlier'
  const key = dayKey.format(ms)
  if (key === dayKey.format(Date.now())) return 'Today'
  if (key === dayKey.format(Date.now() - 86_400_000)) return 'Yesterday'
  return dayOnly.format(ms)
}

/** Alerts carry "<iso timestamp>#<id>" as their sort key. */
export function sortKeyTime(sortKey: string): number | undefined {
  return parseTime(sortKey.split('#')[0])
}

export function formatClock(ms: number): string {
  return clock.format(ms)
}

export const ACTIVE_CLAIMS: ClaimStatus[] = ['CLAIMED', 'PICKED_UP', 'NEEDS_ATTENTION']
export const isActiveClaim = (status: ClaimStatus) => ACTIVE_CLAIMS.includes(status)

/** "Very cold" / "Cold" / "Cool": a text label so temperature never relies on colour alone. */
export function coldLabel(celsius: number): string {
  if (celsius <= 8) return 'Very cold'
  if (celsius <= 12) return 'Cold'
  return 'Cool'
}
