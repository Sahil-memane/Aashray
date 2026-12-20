import { createContext, useContext } from 'react'
import type { AppNotification, CollectionPoint, Profile, Shelter } from '../api/client'
import type { Coords } from './useLocation'

export interface AppData {
  profile: Profile
  shelters: Shelter[]
  points: CollectionPoint[]
  /** True until shelters and collection points have loaded once. */
  loading: boolean
  error: string
  updatedAt: number | undefined
  reload: () => Promise<void>
  shelter: (id: string) => Shelter | undefined
  point: (id: string) => CollectionPoint | undefined
  /** Names fall back to the id while data loads, so a row never shows a blank. */
  shelterName: (id: string) => string
  pointName: (id: string) => string
  /** The caller's alerts, newest first, refreshed every 5 seconds. */
  notifications: AppNotification[]
  notificationsLoading: boolean
  notificationsError: string
  reloadNotifications: () => Promise<void>
  coords: Coords | undefined
  locationStatus: 'idle' | 'asking' | 'granted' | 'denied' | 'unavailable'
  requestLocation: () => void
}

export const AppDataContext = createContext<AppData | null>(null)

export function useAppData(): AppData {
  const value = useContext(AppDataContext)
  if (!value) throw new Error('useAppData must be used inside AppDataProvider')
  return value
}
