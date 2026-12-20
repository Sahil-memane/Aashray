import { useEffect, useState, type FormEvent } from 'react'
import { Amplify } from 'aws-amplify'
import { confirmSignUp, resendSignUpCode, signIn, signOut, signUp } from 'aws-amplify/auth'
import { HashRouter } from 'react-router-dom'
import { ArrowRight, Eye, EyeOff } from 'lucide-react'
import { getProfile, type Profile } from '../api/client'
import Brand from '../components/Brand'
import CodeBoxes from '../components/CodeBoxes'
import { Spinner } from '../components/ui'
import Workspace from '../components/Workspace'
import './account.css'

const userPoolId = import.meta.env.VITE_USER_POOL_ID
const userPoolClientId = import.meta.env.VITE_USER_POOL_CLIENT_ID
export const authConfigured = Boolean(userPoolId && userPoolClientId)
if (authConfigured) Amplify.configure({ Auth: { Cognito: { userPoolId, userPoolClientId } } })

type Step = 'signIn' | 'signUp' | 'confirm'
const titles: Record<Step, string> = {
  signIn: 'Sign in',
  signUp: 'Create account',
  confirm: 'Confirm email',
}

export default function Account() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [step, setStep] = useState<Step>('signIn')
  const [busy, setBusy] = useState(true)
  const [showPassword, setShowPassword] = useState(false)
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [code, setCode] = useState('')
  const [booting, setBooting] = useState(true)
  const [sessionError, setSessionError] = useState(false)

  async function restore() {
    setBusy(true)
    setMessage('')
    try {
      setProfile(await getProfile())
      setSessionError(false)
    } catch (err) {
      setSessionError(true)
      setMessage(err instanceof Error ? err.message : 'Unable to load your account.')
    } finally {
      setBusy(false)
      setBooting(false)
    }
  }

  useEffect(() => {
    void restore()
  }, [])

  async function logout() {
    setBusy(true)
    try {
      await signOut()
      setProfile(null)
      setSessionError(false)
      setStep('signIn')
      setMessage('')
    } catch {
      setMessage('Could not sign out. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const username = email.trim()
    const password = String(data.get('password') ?? '')
    setBusy(true)
    setMessage('')
    try {
      if (step === 'signUp') {
        await signUp({
          username,
          password,
          options: {
            userAttributes: {
              email: username,
              name: String(data.get('name')).trim(),
            },
          },
        })
        setStep('confirm')
      } else if (step === 'confirm') {
        await confirmSignUp({
          username,
          confirmationCode: String(data.get('code')).trim(),
        })
        setStep('signIn')
        setMessage('Email confirmed. Sign in to continue.')
      } else {
        const result = await signIn({ username, password })
        if (result.isSignedIn) await restore()
        else if (result.nextStep.signInStep === 'CONFIRM_SIGN_UP') setStep('confirm')
        else setMessage('This account requires an additional sign-in step. Contact your coordinator.')
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Request failed.')
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    setBusy(true)
    try {
      await resendSignUpCode({ username: email.trim() })
      setMessage('Check your email for a new code.')
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not send code.')
    } finally {
      setBusy(false)
    }
  }

  if (profile && !sessionError) {
    return (
      <HashRouter>
        <Workspace profile={profile} logout={logout} />
        {message && (
          <p role="status" className="banner error">
            {message}
          </p>
        )}
      </HashRouter>
    )
  }

  const busyLabel =
    step === 'signIn' ? 'Signing in...' : step === 'signUp' ? 'Creating account...' : 'Confirming...'

  if (booting) {
    return (
      <div className="entry-boot" role="status" aria-live="polite">
        <Spinner label="Loading Aashray" />
        <p>Loading Aashray...</p>
      </div>
    )
  }

  const steps = [
    ['Collection point', 'Donated blankets and warm clothes wait in bundles.'],
    ['Volunteer pickup', 'A volunteer claims one bundle for one delivery.'],
    ['Shelter handoff', 'The caretaker confirms receipt with a code.'],
  ]

  return (
    <div className="entry">
      <aside className="journey" aria-label="How deliveries work">
        <svg className="journey-flake" viewBox="0 0 200 200" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round">
          <path d="M100 10v180M22 55l156 90M22 145l156-90M100 10l-22 22M100 10l22 22M100 190l-22-22M100 190l22-22" />
        </svg>
        <div className="journey-top">
          <div className="brand">
            <span className="brand-mark">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 11l9-8 9 8" /><path d="M5 10v10h14V10" /><circle cx="12" cy="14.5" r="2" fill="currentColor" /></svg>
            </span>
            <span>
              Aashray
              <small lang="hi">आश्रय</small>
            </span>
          </div>
          <span className="pill">Winter relief coordination</span>
          <h2>
            Warmth to the shelters that need it <em>tonight.</em>
          </h2>
          <p>Donated blankets and jackets ride along on trips volunteers are already making. One bundle, one volunteer, never two.</p>
        </div>
        <div className="journey-steps">
          <h3>How deliveries work</h3>
          <ol>
            {steps.map(([title, text], i) => (
              <li key={title} className={i === 2 ? 'last' : undefined}>
                <span className="step-no">{i + 1}</span>
                <div>
                  <strong>{title}</strong>
                  <span>{text}</span>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </aside>
      <main className="entry-form">
        <div className="entry-card">
          <div className="entry-brand-mobile">
            <Brand />
          </div>
          {sessionError ? (
            <div className="stack">
              <h1>Account unavailable</h1>
              <p className="muted">We could not load your profile right now.</p>
              <div className="btn-row">
                <button type="button" className="primary" disabled={busy} onClick={restore}>
                  Retry account lookup
                </button>
                <button type="button" disabled={busy} onClick={logout}>
                  Sign out
                </button>
              </div>
            </div>
          ) : (
            <>
              {step !== 'confirm' && (
                <div className="tabs-seg" role="tablist" aria-label="Sign in or sign up">
                  <button type="button" role="tab" aria-selected={step === 'signIn'} disabled={busy} onClick={() => { setStep('signIn'); setMessage('') }}>
                    Sign in
                  </button>
                  <button type="button" role="tab" aria-selected={step === 'signUp'} disabled={busy} onClick={() => { setStep('signUp'); setMessage('') }}>
                    Volunteer sign-up
                  </button>
                </div>
              )}
              <h1>{step === 'signIn' ? 'Welcome back' : step === 'signUp' ? 'Create your account' : 'Check your email'}</h1>
              <p className="intro">
                {step === 'signIn'
                  ? 'Sign in to your relief workspace. Coordinators, caretakers and volunteers all start here.'
                  : step === 'signUp'
                    ? 'New accounts start as volunteers. A coordinator can link you to a shelter later.'
                    : `Enter the 6-digit code we sent to ${email.trim() || 'your email'}. Check your spam folder if it does not arrive.`}
              </p>
              {message && (
                <p role="status" className={step === 'signIn' && message.startsWith('Email confirmed') ? 'entry-note ok' : 'entry-note'}>
                  {message}
                </p>
              )}
              <form key={step} onSubmit={submit}>
                {step === 'signUp' && (
                  <label>
                    Full name
                    <input name="name" minLength={2} maxLength={60} required autoComplete="name" />
                  </label>
                )}
                <label>
                  Email
                  <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
                </label>
                {step === 'confirm' ? (
                  <div className="field">
                    <span className="label-text">Confirmation code</span>
                    <CodeBoxes value={code} onChange={setCode} label="Confirmation code" name="code" autoFocus />
                  </div>
                ) : (
                  <label>
                    Password
                    <span className="password-field">
                      <input
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete={step === 'signUp' ? 'new-password' : 'current-password'}
                      />
                      <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}>
                        {showPassword ? <EyeOff /> : <Eye />}
                      </button>
                    </span>
                  </label>
                )}
                <button className="primary wide" disabled={busy || (step === 'confirm' && code.length < 6)}>
                  {busy ? (
                    <>
                      <Spinner small label="Working" /> {busyLabel}
                    </>
                  ) : (
                    <>
                      {titles[step]} <ArrowRight aria-hidden="true" />
                    </>
                  )}
                </button>
              </form>
              {step === 'confirm' ? (
                <div className="btn-row center">
                  <button type="button" className="link" disabled={busy} onClick={resend}>
                    Resend code
                  </button>
                  <button type="button" className="link" disabled={busy} onClick={() => { setStep('signIn'); setMessage('') }}>
                    Back to sign in
                  </button>
                </div>
              ) : (
                <>
                  <div className="divider">
                    <span>{step === 'signIn' ? 'New here?' : 'Already registered?'}</span>
                  </div>
                  <button
                    type="button"
                    className="wide"
                    disabled={busy}
                    onClick={() => {
                      setStep(step === 'signIn' ? 'signUp' : 'signIn')
                      setMessage('')
                    }}
                  >
                    {step === 'signIn' ? 'Create a volunteer account' : 'Sign in instead'}
                  </button>
                  <p className="foot small">Shelter caretakers and coordinators get access from a coordinator.</p>
                </>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  )
}
