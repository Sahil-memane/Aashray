import { useEffect, useRef } from 'react'

/** Calls `callback` every `intervalMs` while the tab is visible. Pauses when hidden and
 *  refreshes immediately when the tab comes back, so a phone in a pocket makes no requests. */
export function usePolling(callback: () => void | Promise<void>, intervalMs = 5000) {
  const latest = useRef(callback)
  useEffect(() => {
    latest.current = callback
  })

  useEffect(() => {
    if (intervalMs <= 0) return // 0 means "do not poll"
    let timer: number | undefined
    const tick = () => void latest.current()
    const stop = () => {
      if (timer !== undefined) window.clearInterval(timer)
      timer = undefined
    }
    const start = () => {
      stop()
      timer = window.setInterval(tick, intervalMs)
    }
    const onVisibility = () => {
      if (document.hidden) stop()
      else {
        tick()
        start()
      }
    }
    if (!document.hidden) start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [intervalMs])
}
