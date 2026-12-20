import { useState } from 'react'
import { Link } from 'react-router-dom'
import { FlaskConical, ShieldCheck } from 'lucide-react'
import { runStressTest, type StressResult } from '../../api/client'
import { ActionButton, Banner, Field, IntegerStepper, PageHeader, QuantityGroup } from '../../components/ui'
import { useOnline } from '../../hooks/useOnline'

/** Many simulated volunteers claim one demo bundle at once. The database must end with exactly one winner. */
export default function BreakIt() {
  const online = useOnline()
  const [attempts, setAttempts] = useState(50)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<StressResult | null>(null)

  const invalid = Number.isNaN(attempts)
  const clean = result !== null && result.verified && result.double_bookings === 0 && result.winners === 1

  async function run() {
    setBusy(true)
    setError('')
    setResult(null)
    try {
      setResult(await runStressTest(attempts))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The test failed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <PageHeader title="Break it" subtitle="Simulate volunteers claiming the same demo bundle" />

      <section className="card">
        <div className="inline-edit">
          <FlaskConical aria-hidden="true" />
          <strong>One bundle, many claimants</strong>
        </div>
        <p className="muted">
          Each attempt is a simulated volunteer inside one server function, all racing for the same hidden demo bundle. When
          it ends, the database is checked: exactly one claim must be stored. No real inventory or volunteers are touched.
        </p>
        <div className="segmented" role="group" aria-label="Attempts preset">
          {[50, 500].map((n) => (
            <button key={n} type="button" aria-pressed={attempts === n} disabled={busy} onClick={() => setAttempts(n)}>
              {n} attempts
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!invalid) void run()
          }}
        >
          <Field label="Attempts (2 to 500)" error={invalid ? 'Enter a whole number from 2 to 500.' : ''}>
            {({ id, describedBy }) => (
              <IntegerStepper key={attempts} id={id} value={attempts} onChange={setAttempts} min={2} max={500} label="attempts" describedBy={describedBy} />
            )}
          </Field>
          <div className="btn-row">
            <ActionButton className="accent" busy={busy} busyLabel="Running claim test..." disabled={invalid || !online}>
              {result ? 'Run again' : 'Run claim test'}
            </ActionButton>
            <Link className="action-link ghost" to="/coordinator">
              Back to overview
            </Link>
          </div>
        </form>
        {busy && (
          <div role="status" aria-live="polite">
            <div className="indeterminate" aria-hidden="true" />
            <p className="muted small">Running. This can take up to 30 seconds.</p>
          </div>
        )}
        {error && <Banner tone="urgent">{error}</Banner>}
      </section>

      {result && (
        <section className="card" aria-live="polite" aria-label="Result">
          <div className="inline-edit">
            <ShieldCheck aria-hidden="true" />
            <strong>Result</strong>
          </div>
          {clean ? (
            <Banner tone="success">Exactly one winner and no double bookings. The database check passed.</Banner>
          ) : (
            <Banner tone="urgent">
              Unexpected result: {result.winners} winners, {result.double_bookings} double bookings, database check{' '}
              {result.verified ? 'passed' : 'failed'}. Do not demo this until it is understood.
            </Banner>
          )}
          <QuantityGroup
            items={[
              { label: 'Attempts', value: result.attempts },
              { label: 'Winners', value: result.winners, emphasis: true },
              { label: 'Rejected', value: result.rejected },
              { label: 'Double bookings', value: result.double_bookings, emphasis: true },
              { label: 'Throttled', value: result.throttled },
              { label: 'Errors', value: result.errors },
              { label: 'Claims stored', value: result.claims_stored },
              { label: 'Elapsed (ms)', value: result.duration_ms },
            ]}
          />
        </section>
      )}
    </div>
  )
}
