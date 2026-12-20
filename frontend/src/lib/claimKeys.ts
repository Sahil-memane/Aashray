// One idempotency key per bundle and request pair, kept for the whole session. Tapping Claim again after a
// slow or dropped response reuses the key, so the server can never create two claims for one tap.
const keys = new Map<string, string>()

export function claimKey(bundleId: string, requestId: string): string {
  const pair = `${bundleId}:${requestId}`
  let key = keys.get(pair)
  if (!key) {
    key = crypto.randomUUID()
    keys.set(pair, key)
  }
  return key
}

/** Forget the key once the server has given a final answer, so a later attempt starts fresh. */
export function forgetClaimKey(bundleId: string, requestId: string): void {
  keys.delete(`${bundleId}:${requestId}`)
}
