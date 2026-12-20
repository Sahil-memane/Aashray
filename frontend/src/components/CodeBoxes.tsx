import { useRef } from 'react'

/** Six single-digit boxes that behave like one code field. Pasting a full code fills every box.
 *  When `name` is given, a hidden input carries the joined value so plain forms can read it. */
export default function CodeBoxes({
  value,
  onChange,
  length = 6,
  label,
  name,
  invalid = false,
  autoFocus = false,
}: {
  value: string
  onChange: (next: string) => void
  length?: number
  label: string
  name?: string
  invalid?: boolean
  autoFocus?: boolean
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([])
  const digits = Array.from({ length }, (_, i) => value[i] ?? '')

  function set(index: number, raw: string) {
    const clean = raw.replace(/\D/g, '')
    if (!clean) {
      onChange((value.slice(0, index) + value.slice(index + 1)).slice(0, length))
      return
    }
    const next = (value.slice(0, index) + clean + value.slice(index + 1)).slice(0, length)
    onChange(next)
    refs.current[Math.min(index + clean.length, length - 1)]?.focus()
  }

  return (
    <div className={invalid ? 'code-boxes invalid' : 'code-boxes'} role="group" aria-label={label}>
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el
          }}
          value={digit}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${i + 1}`}
          autoFocus={autoFocus && i === 0}
          maxLength={length}
          onChange={(e) => set(i, e.target.value)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !digit && i > 0) refs.current[i - 1]?.focus()
            if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus()
            if (e.key === 'ArrowRight' && i < length - 1) refs.current[i + 1]?.focus()
          }}
        />
      ))}
      {name && <input type="hidden" name={name} value={value} />}
    </div>
  )
}
