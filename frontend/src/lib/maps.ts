type Point = { lat: number; lng: number }

/** Google Maps driving directions: pickup, then the shelter, optionally starting from the volunteer. */
export function directionsUrl(pickup: Point, shelter: Point, origin?: Point): string {
  const place = (p: Point) => `${p.lat},${p.lng}`
  const params = new URLSearchParams({ api: '1', travelmode: 'driving', destination: place(shelter) })
  if (origin) {
    params.set('origin', place(origin))
    params.set('waypoints', place(pickup))
  } else {
    params.set('origin', place(pickup))
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`
}

/** Directions to a single place. */
export function placeUrl(destination: Point): string {
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${destination.lat},${destination.lng}`
}
