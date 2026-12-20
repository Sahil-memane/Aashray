import { useCallback, useState } from 'react'

export type Coords = { lat: number; lng: number }
type Status = 'idle' | 'asking' | 'granted' | 'denied' | 'unavailable'

/** Opt-in device location. It is only requested when the user taps a button, is kept in memory
 *  only, and a refusal is a normal state: callers fall back to ranking without distance. */
export function useLocation() {
  const supported = typeof navigator !== 'undefined' && 'geolocation' in navigator
  const [status, setStatus] = useState<Status>(supported ? 'idle' : 'unavailable')
  const [coords, setCoords] = useState<Coords | undefined>()

  const request = useCallback(() => {
    if (!supported) return
    setStatus('asking')
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setCoords({ lat: position.coords.latitude, lng: position.coords.longitude })
        setStatus('granted')
      },
      () => {
        setCoords(undefined)
        setStatus('denied')
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    )
  }, [supported])

  return { status, coords, request }
}
