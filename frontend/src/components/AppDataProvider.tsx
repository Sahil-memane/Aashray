import { useMemo, type ReactNode } from 'react'
import { getCollectionPoints, getNotifications, getShelters, type Profile } from '../api/client'
import { AppDataContext, type AppData } from '../hooks/appData'
import { useLocation } from '../hooks/useLocation'
import { useResource } from '../hooks/useResource'

/** Loads shelters and collection points once for the whole signed-in session, refreshes them every
 *  minute (forecasts change), and keeps the device location in memory across page changes. */
export default function AppDataProvider({ profile, children }: { profile: Profile; children: ReactNode }) {
  const places = useResource(
    async () => {
      const [shelters, points] = await Promise.all([getShelters(), getCollectionPoints()])
      return { shelters, points }
    },
    { pollMs: 60_000 },
  )
  const alerts = useResource(() => getNotifications(), { pollMs: 5000 })
  const location = useLocation()

  const value = useMemo<AppData>(() => {
    const shelters = places.data?.shelters ?? []
    const points = places.data?.points ?? []
    return {
      profile,
      shelters,
      points,
      loading: places.loading,
      error: places.error,
      updatedAt: places.updatedAt,
      reload: places.reload,
      shelter: (id) => shelters.find((s) => s.shelter_id === id),
      point: (id) => points.find((p) => p.point_id === id),
      shelterName: (id) => shelters.find((s) => s.shelter_id === id)?.name ?? id,
      pointName: (id) => points.find((p) => p.point_id === id)?.name ?? id,
      notifications: alerts.data ?? [],
      notificationsLoading: alerts.loading,
      notificationsError: alerts.error,
      reloadNotifications: alerts.reload,
      coords: location.coords,
      locationStatus: location.status,
      requestLocation: location.request,
    }
  }, [
    profile,
    places.data,
    places.loading,
    places.error,
    places.updatedAt,
    places.reload,
    alerts.data,
    alerts.loading,
    alerts.error,
    alerts.reload,
    location.coords,
    location.status,
    location.request,
  ])

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>
}
