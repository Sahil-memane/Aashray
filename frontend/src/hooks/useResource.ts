import { useCallback, useEffect, useRef, useState } from 'react'
import { usePolling } from './usePolling'

export interface Resource<T> {
  /** Last good data. It is kept when a refresh fails, so screens can say "showing last update". */
  data: T | undefined
  /** Message of the latest failed load, cleared by the next success. */
  error: string
  /** True only until the first load settles; drives skeletons. */
  loading: boolean
  /** True while a manual reload is in flight. */
  refreshing: boolean
  updatedAt: number | undefined
  reload: () => Promise<void>
  mutate: (next: T | ((previous: T | undefined) => T)) => void
}

interface State<T> {
  data?: T
  error: string
  updatedAt?: number
  settled: boolean
}

/** Loads data once, optionally keeps it fresh, and never throws away good data on a failed refresh.
 *  Stale answers are dropped, so a slow earlier request cannot overwrite a newer one. */
export function useResource<T>(fetcher: () => Promise<T>, options: { pollMs?: number } = {}): Resource<T> {
  const latest = useRef(fetcher)
  const alive = useRef(false)
  const sequence = useRef(0)
  const [state, setState] = useState<State<T>>({ error: '', settled: false })
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    latest.current = fetcher
  })

  const run = useCallback(async (manual: boolean) => {
    const id = ++sequence.current
    if (manual) setRefreshing(true)
    try {
      const data = await latest.current()
      if (alive.current && id === sequence.current) {
        setState({ data, error: '', updatedAt: Date.now(), settled: true })
      }
    } catch (err) {
      if (alive.current && id === sequence.current) {
        const error = err instanceof Error && err.message ? err.message : 'Something went wrong.'
        setState((previous) => ({ ...previous, error, settled: true }))
      }
    } finally {
      if (alive.current && id === sequence.current) setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    alive.current = true
    void run(false)
    const onOnline = () => void run(false)
    window.addEventListener('online', onOnline)
    return () => {
      alive.current = false
      window.removeEventListener('online', onOnline)
    }
  }, [run])

  usePolling(() => run(false), options.pollMs ?? 0)

  const reload = useCallback(() => run(true), [run])
  const mutate = useCallback((next: T | ((previous: T | undefined) => T)) => {
    setState((previous) => ({
      ...previous,
      data: typeof next === 'function' ? (next as (p: T | undefined) => T)(previous.data) : next,
    }))
  }, [])

  return {
    data: state.data,
    error: state.error,
    loading: !state.settled,
    refreshing,
    updatedAt: state.updatedAt,
    reload,
    mutate,
  }
}
