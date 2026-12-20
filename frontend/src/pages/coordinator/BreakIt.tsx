import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calculator, Cpu, FlaskConical, Lock, MapPin, ShieldCheck, Trophy, Users } from 'lucide-react'
import { runStressTest, type StressAttemptRow, type StressResult } from '../../api/client'
import { ActionButton, Banner, Field, IntegerStepper, PageHeader, QuantityGroup } from '../../components/ui'
import { useOnline } from '../../hooks/useOnline'

const PRESET_ATTEMPTS = [10, 20, 30, 50, 100, 500] as const

const DEMO_POINT = { name: 'Kothrud Demo Hub', lat: 18.5074, lng: 73.8077 }
const DEMO_SHELTER = { name: 'Shivajinagar Demo Shelter', lat: 18.5308, lng: 73.8475, tonight_min_c: 8.0 }
const DEMO_QTY = 5

const VIRTUAL_COHORT = [
  { id: 'demo-volunteer-0', name: 'Aarav Kulkarni', area: 'Kothrud Depot', lat: 18.5082, lng: 73.8091 },
  { id: 'demo-volunteer-1', name: 'Priya Deshmukh', area: 'Karve Nagar', lat: 18.491, lng: 73.8165 },
  { id: 'demo-volunteer-2', name: 'Rohan Patil', area: 'Deccan Gymkhana', lat: 18.5158, lng: 73.8415 },
  { id: 'demo-volunteer-3', name: 'Meera Joshi', area: 'Shivajinagar', lat: 18.5308, lng: 73.8475 },
  { id: 'demo-volunteer-4', name: 'Kabir Sharma', area: 'Baner', lat: 18.559, lng: 73.7868 },
  { id: 'demo-volunteer-5', name: 'Ananya Gokhale', area: 'Swargate', lat: 18.5018, lng: 73.8636 },
  { id: 'demo-volunteer-6', name: 'Vikram Nair', area: 'Aundh', lat: 18.558, lng: 73.8075 },
  { id: 'demo-volunteer-7', name: 'Sneha Kale', area: 'Yerwada', lat: 18.5529, lng: 73.8797 },
  { id: 'demo-volunteer-8', name: 'Dev Malhotra', area: 'Katraj', lat: 18.4529, lng: 73.8652 },
  { id: 'demo-volunteer-9', name: 'Isha Pawar', area: 'Hadapsar', lat: 18.5089, lng: 73.9259 },
] as const

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (deg: number) => (deg * Math.PI) / 180
  const dLat = rad(lat2 - lat1)
  const dLng = rad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * 6371.0088 * Math.asin(Math.sqrt(a))
}

function previewRow(v: (typeof VIRTUAL_COHORT)[number], idx: number, legKm: number, urg: number) {
  const distToPoint = haversineKm(v.lat, v.lng, DEMO_POINT.lat, DEMO_POINT.lng)
  const totalKm = distToPoint + legKm
  const mins = Math.max(1, Math.round((totalKm * 1.3 * 60) / 25))
  const matchScore = Number(((DEMO_QTY * urg) / Math.max(mins, 10)).toFixed(4))
  return {
    index: idx,
    attempt_no: idx + 1,
    volunteer_id: v.id,
    name: v.name,
    area: v.area,
    lat: v.lat,
    lng: v.lng,
    dist_to_point_km: Number(distToPoint.toFixed(2)),
    total_trip_km: Number(totalKm.toFixed(2)),
    trip_minutes: mins,
    match_score: matchScore,
  }
}

function outcomeChip(row: StressAttemptRow) {
  if (row.http_status === 201) return <span className="chip success">201 Winner</span>
  if (row.http_status === 409) return <span className="chip neutral">409 {row.error_code}</span>
  if (row.http_status === 429) return <span className="chip attention">429 Throttled</span>
  return <span className="chip urgent">{row.http_status} {row.error_code}</span>
}

/** Many simulated volunteers claim one demo bundle at once. The database must end with exactly one winner. */
export default function BreakIt() {
  const online = useOnline()
  const [attempts, setAttempts] = useState(10)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<StressResult | null>(null)

  const invalid = Number.isNaN(attempts)
  const clean = result !== null && result.verified && result.double_bookings === 0 && result.winners === 1

  const previewCohort = useMemo(() => {
    const legKm = haversineKm(DEMO_POINT.lat, DEMO_POINT.lng, DEMO_SHELTER.lat, DEMO_SHELTER.lng)
    const cold = Math.min(1, Math.max(0, (18 - DEMO_SHELTER.tonight_min_c) / 12))
    const urg = Math.max(0.1, cold)
    const list = VIRTUAL_COHORT.map((v, i) => previewRow(v, i, legKm, urg))
    return { legKm: Number(legKm.toFixed(2)), cold: Number(cold.toFixed(4)), urg: Number(urg.toFixed(4)), list }
  }, [])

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

  const rows: (StressAttemptRow | ReturnType<typeof previewRow>)[] = result?.cohort ?? previewCohort.list
  const demoBundle = result?.demo_bundle
  const winner = result?.winner

  return (
    <div className="page">
      <PageHeader
        title="Break it"
        subtitle="Race simulated volunteers for one hidden demo bundle and prove zero duplicate claims"
      />

      <section className="card">
        <div className="row-between">
          <div className="inline-edit">
            <FlaskConical aria-hidden="true" />
            <strong>Concurrency stress simulator</strong>
          </div>
          <span className="chip info">Up to 100 concurrent server threads</span>
        </div>
        <p className="muted">
          Pick a batch size (10, 20, 30, 50, 100, or 500 attempts). Every attempt acts as a virtual claimant racing inside
          one Lambda against a hidden <span className="mono">is_demo=true</span> bundle in DynamoDB. Live stock and real
          volunteers are untouched.
        </p>

        <div className="segmented" role="group" aria-label="Attempts preset">
          {PRESET_ATTEMPTS.map((n) => (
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
              <IntegerStepper
                key={attempts}
                id={id}
                value={attempts}
                onChange={setAttempts}
                min={2}
                max={500}
                label="attempts"
                describedBy={describedBy}
              />
            )}
          </Field>
          <div className="btn-row">
            <ActionButton className="accent" busy={busy} busyLabel="Racing threads against DynamoDB..." disabled={invalid || !online}>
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
            <p className="muted small">Executing parallel TransactWriteItems across {attempts} attempts...</p>
          </div>
        )}
        {error && <Banner tone="urgent">{error}</Banner>}
      </section>

      {result && (
        <section className="card" aria-live="polite" aria-label="Result">
          <div className="row-between">
            <div className="inline-edit">
              <ShieldCheck aria-hidden="true" />
              <strong>Database verification result</strong>
            </div>
            <span className={clean ? 'chip success' : 'chip urgent'}>
              {clean ? 'Verified: 1 winner, 0 duplicates' : 'Verification failed'}
            </span>
          </div>

          {clean ? (
            <Banner tone="success">
              Exactly one winner and zero double bookings across {result.attempts} parallel attempts in{' '}
              {result.duration_ms} ms.
            </Banner>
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
              { label: 'Rejected (409)', value: result.rejected },
              { label: 'Double bookings', value: result.double_bookings, emphasis: true },
              { label: 'Throttled (429)', value: result.throttled },
              { label: 'Errors', value: result.errors },
              { label: 'Claims stored', value: result.claims_stored },
              { label: 'Elapsed (ms)', value: result.duration_ms },
            ]}
          />

          {winner && demoBundle && (
            <div className="stress-meta-grid">
              <div className="stress-subcard highlight">
                <div className="inline-edit">
                  <Trophy aria-hidden="true" />
                  <strong>Winning claimant</strong>
                </div>
                <span>
                  Attempt <strong>#{winner.attempt_no}</strong> · <strong>{winner.name}</strong> ({winner.area})
                </span>
                <span className="mono">
                  volunteer_id: {winner.volunteer_id}
                </span>
                <span className="mono">
                  coords: {winner.lat}, {winner.lng} ({winner.dist_to_point_km} km from hub)
                </span>
                <span className="mono">
                  claim_id: {winner.claim_id}
                </span>
                <span className="small muted">
                  Committed in {winner.latency_ms} ms · score {winner.match_score} · key {winner.idempotency_key.slice(0, 13)}...
                </span>
              </div>

              <div className="stress-subcard">
                <div className="inline-edit">
                  <Lock aria-hidden="true" />
                  <strong>Consistent DynamoDB read-back</strong>
                </div>
                <span className="mono">bundle_id: {demoBundle.bundle_id}</span>
                <span className="mono">
                  bundle.status: AVAILABLE (v1) -&gt; {demoBundle.final_status} (v{demoBundle.final_version})
                </span>
                <span className="mono">active_claim_id: {demoBundle.active_claim_id}</span>
                <span className="mono">
                  request_remaining: {demoBundle.quantity} -&gt; {demoBundle.request_remaining_after}
                </span>
              </div>
            </div>
          )}
        </section>
      )}

      <section className="card">
        <div className="row-between">
          <div className="inline-edit">
            <MapPin aria-hidden="true" />
            <strong>Demo target locations &amp; 10 virtual volunteers</strong>
          </div>
          <span className="small muted">
            {result ? `Showing live run cohort (${rows.length} of ${result.attempts})` : 'Pre-run simulation cohort'}
          </span>
        </div>

        <div className="stress-meta-grid">
          <div className="stress-subcard">
            <strong>Demo bundle (pickup)</strong>
            <span>{demoBundle?.point_name ?? DEMO_POINT.name}</span>
            <span className="mono">
              lat: {(demoBundle?.point_lat ?? DEMO_POINT.lat).toFixed(4)}, lng:{' '}
              {(demoBundle?.point_lng ?? DEMO_POINT.lng).toFixed(4)}
            </span>
            <span className="small muted">
              Stock: {DEMO_QTY} Blankets · ID: {demoBundle?.bundle_id ?? 'b_demo_<generated_on_run>'}
            </span>
          </div>

          <div className="stress-subcard">
            <strong>Demo shelter (dropoff)</strong>
            <span>{demoBundle?.shelter_name ?? DEMO_SHELTER.name}</span>
            <span className="mono">
              lat: {(demoBundle?.shelter_lat ?? DEMO_SHELTER.lat).toFixed(4)}, lng:{' '}
              {(demoBundle?.shelter_lng ?? DEMO_SHELTER.lng).toFixed(4)}
            </span>
            <span className="small muted">
              Need: {DEMO_QTY} Blankets · Temp: {demoBundle?.tonight_min_c ?? DEMO_SHELTER.tonight_min_c}°C tonight · Leg:{' '}
              {demoBundle?.point_to_shelter_km ?? previewCohort.legKm} km
            </span>
          </div>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Virtual volunteer</th>
                <th>Volunteer lat, lng</th>
                <th>To hub / total trip</th>
                <th>Match score</th>
                {result && (
                  <>
                    <th>Latency</th>
                    <th>Outcome</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const isWinner = 'http_status' in row && row.http_status === 201
                return (
                  <tr key={`${row.attempt_no}-${row.volunteer_id}`} className={isWinner ? 'winner-row' : undefined}>
                    <td className="mono">#{row.attempt_no}</td>
                    <td>
                      <strong>{row.name}</strong>
                      <div className="small muted">
                        {row.area} · <span className="mono">{row.volunteer_id}</span>
                      </div>
                    </td>
                    <td className="mono">
                      {row.lat.toFixed(4)}, {row.lng.toFixed(4)}
                    </td>
                    <td>
                      <span>{row.dist_to_point_km.toFixed(2)} km to hub</span>
                      <div className="small muted">
                        {row.total_trip_km.toFixed(2)} km total (~{row.trip_minutes} min)
                      </div>
                    </td>
                    <td className="mono">{row.match_score.toFixed(4)}</td>
                    {result && 'http_status' in row && (
                      <>
                        <td className="mono">{row.latency_ms} ms</td>
                        <td>
                          {outcomeChip(row)}
                          {row.claim_id && <div className="mono small">{row.claim_id.slice(0, 14)}...</div>}
                        </td>
                      </>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="inline-edit">
          <Calculator aria-hidden="true" />
          <strong>How a single winner is calculated &amp; duplicate claims are prevented</strong>
        </div>

        <div className="stress-meta-grid">
          <div className="stress-subcard">
            <div className="inline-edit">
              <Users aria-hidden="true" />
              <strong>1. Match ranking math (before claiming)</strong>
            </div>
            <p className="small muted">
              When a volunteer opens Find deliveries, <span className="mono">scoring.py</span> ranks each bundle using:
            </p>
            <pre className="code-block">
{`coldness     = clamp((18 - ${DEMO_SHELTER.tonight_min_c}°C) / 12, 0, 1) = ${previewCohort.cold}
urgency      = max(0.1, coldness) = ${previewCohort.urg}
trip_minutes = (haversine(vol->hub) + ${previewCohort.legKm}km) * 1.3 / 25 * 60
match_score  = (${DEMO_QTY} * ${previewCohort.urg}) / max(trip_minutes, 10)`}
            </pre>
            {winner ? (
              <p className="small">
                Winner <strong>{winner.name}</strong> ({winner.dist_to_point_km} km from hub, ~{winner.trip_minutes}{' '}
                min total) had match score <span className="mono">{winner.match_score.toFixed(4)}</span>.
              </p>
            ) : (
              <p className="small muted">
                Closer volunteers (like Aarav, {previewCohort.list[0].dist_to_point_km} km away) get higher{' '}
                <span className="mono">match_score</span>, so they see the bundle ranked higher.
              </p>
            )}
          </div>

          <div className="stress-subcard">
            <div className="inline-edit">
              <Cpu aria-hidden="true" />
              <strong>2. Why only 1 wins &amp; duplicates are impossible</strong>
            </div>
            <p className="small muted">
              Once threads call <span className="mono">POST /claims</span>, <strong>distance does not pick the winner</strong>—DynamoDB
              commits the <strong>first arrival atomically</strong> inside one <span className="mono">TransactWriteItems</span>:
            </p>
            <ol className="formula-steps">
              <li>
                <strong>Bundle lock (item 0):</strong> <span className="mono">ConditionExpression: #s = :available</span>{' '}
                sets <span className="mono">CLAIMED</span> + increments <span className="mono">version</span>. Every later
                thread fails atomically at index 0 (<span className="mono">ConditionalCheckFailed</span>) -&gt;{' '}
                <span className="mono">409 BUNDLE_TAKEN</span>.
              </li>
              <li>
                <strong>Idempotency guard (item 1):</strong>{' '}
                <span className="mono">claim_id = uuid5(NAMESPACE_URL, &quot;volunteer_id:Idempotency-Key&quot;)</span> with{' '}
                <span className="mono">attribute_not_exists(claim_id)</span> so retries replay <span className="mono">200</span>{' '}
                and key reuse raises <span className="mono">422 KEY_REUSED</span>.
              </li>
              <li>
                <strong>Request cap (item 2):</strong> <span className="mono">#s = :open AND quantity_remaining &gt;= 5</span>{' '}
                prevents over-committing shelter need.
              </li>
            </ol>
          </div>
        </div>
      </section>
    </div>
  )
}
