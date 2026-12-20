import { useState } from 'react'
import { Mic, Sparkles } from 'lucide-react'
import { createRequest, ITEM_LABELS, parseRequestText, type ItemType, type ParsedRequest } from '../api/client'
import { useOnline } from '../hooks/useOnline'
import { useSpeech, type SpeechLang } from '../hooks/useSpeech'
import { ActionButton, Banner } from './ui'

interface Line {
  item_type: ItemType
  quantity: number
}

/** Type or speak a request in English, Hindi or Marathi. Read by simple rules (not AI) into an editable
 *  draft. Nothing is saved until the person presses Send. */
export default function DescribeRequest({ shelterId, onSent }: { shelterId: string; onSent: (count: number) => void }) {
  const online = useOnline()
  const speech = useSpeech()
  const [sentence, setSentence] = useState('')
  const [lang, setLang] = useState<SpeechLang>('en-IN')
  const [notes, setNotes] = useState<ParsedRequest | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [busy, setBusy] = useState<'read' | 'send' | ''>('')
  const [error, setError] = useState('')

  async function read() {
    setBusy('read')
    setError('')
    try {
      const parsed = await parseRequestText(sentence)
      setNotes(parsed)
      setLines(parsed.items.map((i) => ({ item_type: i.item_type, quantity: i.quantity })))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that. Use the form below instead.')
    } finally {
      setBusy('')
    }
  }

  async function send() {
    setBusy('send')
    setError('')
    const unsent = [...lines]
    let sent = 0
    try {
      while (unsent.length > 0) {
        await createRequest({ shelter_id: shelterId, item_type: unsent[0].item_type, quantity_needed: unsent[0].quantity })
        unsent.shift()
        sent += 1
      }
      onSent(sent)
    } catch (err) {
      setLines(unsent) // keep only what was not saved, so nothing is sent twice
      setError(err instanceof Error ? err.message : 'Could not create the request.')
    } finally {
      setBusy('')
    }
  }

  const invalid = lines.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 500)

  return (
    <section className="card describe" aria-label="Describe what you need">
      <div className="card-head">
        <h3>
          <Sparkles aria-hidden="true" /> Describe what you need
        </h3>
      </div>
      <p className="muted small">
        Type or speak in English, Hindi or Marathi, for example &quot;20 blankets and 10 child jackets&quot;. It is read by
        simple rules, not AI, so check the draft. Nothing is saved until you press Send.
      </p>
      <div className="field">
        <label htmlFor="sentence">Your words</label>
        <textarea
          id="sentence"
          rows={2}
          maxLength={500}
          value={sentence}
          onChange={(e) => setSentence(e.target.value)}
          placeholder="20 blankets and 10 child jackets"
        />
      </div>
      <div className="btn-row">
        {speech.supported && (
          <>
            <select aria-label="Speech language" value={lang} onChange={(e) => setLang(e.target.value as SpeechLang)} style={{ width: 'auto' }}>
              <option value="en-IN">English</option>
              <option value="hi-IN">हिन्दी</option>
              <option value="mr-IN">मराठी</option>
            </select>
            <button type="button" disabled={busy !== ''} onClick={() => (speech.listening ? speech.stop() : speech.start(lang, setSentence))}>
              <Mic aria-hidden="true" /> {speech.listening ? 'Stop listening' : 'Dictate request'}
            </button>
          </>
        )}
        <ActionButton
          type="button"
          className="primary"
          busy={busy === 'read'}
          busyLabel="Reading..."
          disabled={busy !== '' || sentence.trim() === '' || !online}
          onClick={() => void read()}
        >
          Read it
        </ActionButton>
      </div>
      {speech.failed && <p className="muted small">The microphone is not available. Type instead.</p>}
      {error && <Banner tone="urgent">{error}</Banner>}

      {notes && (
        <div className="stack">
          {notes.needs_clarification && <Banner tone="attention">{notes.needs_clarification}</Banner>}
          {notes.assumptions.map((a) => (
            <p key={a} className="muted small">
              {a}
            </p>
          ))}
          {lines.map((line, i) => (
            <div className="inline-edit" key={i}>
              <select
                aria-label="Item type"
                value={line.item_type}
                style={{ flex: '2 1 160px' }}
                onChange={(e) => setLines(lines.map((l, j) => (j === i ? { ...l, item_type: e.target.value as ItemType } : l)))}
              >
                {(Object.keys(ITEM_LABELS) as ItemType[]).map((k) => (
                  <option key={k} value={k}>
                    {ITEM_LABELS[k]}
                  </option>
                ))}
              </select>
              <input
                aria-label="Quantity"
                type="number"
                min={1}
                max={500}
                value={Number.isNaN(line.quantity) ? '' : line.quantity}
                style={{ flex: '1 1 90px' }}
                onChange={(e) => setLines(lines.map((l, j) => (j === i ? { ...l, quantity: e.target.valueAsNumber } : l)))}
              />
              <button type="button" disabled={busy !== ''} onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                Remove
              </button>
            </div>
          ))}
          {lines.length > 0 && (
            <ActionButton
              type="button"
              className="primary"
              busy={busy === 'send'}
              busyLabel="Sending..."
              disabled={busy !== '' || invalid || !online}
              onClick={() => void send()}
            >
              Send {lines.length} request{lines.length === 1 ? '' : 's'}
            </ActionButton>
          )}
        </div>
      )}
    </section>
  )
}
