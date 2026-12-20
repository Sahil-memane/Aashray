import { useCallback, useRef, useState } from 'react'

interface SpeechResultEvent {
  results: ArrayLike<ArrayLike<{ transcript: string }>>
}
interface Recognition {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((event: SpeechResultEvent) => void) | null
  onend: (() => void) | null
  onerror: (() => void) | null
  start: () => void
  stop: () => void
}
type RecognitionCtor = new () => Recognition

export type SpeechLang = 'en-IN' | 'hi-IN' | 'mr-IN'

function recognitionCtor(): RecognitionCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

/** Browser speech to text. `supported` is false where the browser has none, so the mic can be hidden. */
export function useSpeech() {
  const supported = recognitionCtor() !== undefined
  const [listening, setListening] = useState(false)
  const [failed, setFailed] = useState(false)
  const active = useRef<Recognition | null>(null)

  const stop = useCallback(() => active.current?.stop(), [])

  const start = useCallback((lang: SpeechLang, onText: (text: string) => void) => {
    const Ctor = recognitionCtor()
    if (!Ctor) return
    const rec = new Ctor()
    rec.lang = lang
    rec.interimResults = false
    rec.continuous = false
    rec.onresult = (event) => {
      const parts: string[] = []
      for (let i = 0; i < event.results.length; i += 1) parts.push(event.results[i][0].transcript)
      onText(parts.join(' ').trim())
    }
    rec.onerror = () => setFailed(true)
    rec.onend = () => {
      setListening(false)
      active.current = null
    }
    active.current = rec
    setFailed(false)
    setListening(true)
    rec.start()
  }, [])

  return { supported, listening, failed, start, stop }
}
