import { useEffect, useState, type FormEvent } from 'react'
import { Amplify } from 'aws-amplify'
import { confirmSignUp, resendSignUpCode, signIn, signOut, signUp } from 'aws-amplify/auth'
import { HashRouter } from 'react-router-dom'
import { ArrowRight, Eye, EyeOff, HouseHeart, Package, Route } from 'lucide-react'
import { getProfile, type Profile } from '../api/client'
import Brand from '../components/Brand'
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

  return (
    <div className="entry">
      <header className="mast">
        <Brand />
      </header>
      <main className="entry-layout">
        <aside className="journey" aria-label="How deliveries work">
          <div className="journey-heading">
            <HouseHeart aria-hidden="true" />
            <h2>
              Winter relief
              <br />
              coordination
            </h2>
          </div>
          <ol>
            <li>
              <Package aria-hidden="true" />
              <div>
                <strong>Collection point</strong>
                <span>Donated blankets and warm clothing</span>
              </div>
            </li>
            <li>
              <Route aria-hidden="true" />
              <div>
                <strong>Volunteer pickup</strong>
                <span>A bundle claimed for one delivery</span>
              </div>
            </li>
            <li>
              <HouseHeart aria-hidden="true" />
              <div>
                <strong>Shelter handoff</strong>
                <span>Receipt confirmed by the caretaker</span>
              </div>
            </li>
          </ol>
        </aside>
        <section className="entry-form">
          {sessionError ? (
            <div className="panel-stack">
              <h1>Account unavailable</h1>
              <p className="muted">We could not load your profile right now.</p>
              <div className="inline-edit">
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
              <h1>{step === 'signIn' ? 'Sign in to Aashray' : titles[step]}</h1>
              <p className="intro">
                {step === 'signIn'
                  ? 'Access your relief coordination workspace.'
                  : step === 'signUp'
                    ? 'New accounts start as volunteers. A coordinator can link you to a shelter.'
                    : `Enter the confirmation code sent to ${email.trim() || 'your email'}.`}
              </p>
              <form key={step} onSubmit={submit}>
                {step === 'signUp' && (
                  <label>
                    Name
                    <input name="name" minLength={2} maxLength={60} required autoComplete="name" />
                  </label>
                )}
                <label>
                  Email
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="username"
                  />
                </label>
                {step === 'confirm' ? (
                  <label>
                    Confirmation code
                    <input name="code" required autoComplete="one-time-code" />
                  </label>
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
                      <button
                        type="button"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? <EyeOff /> : <Eye />}
                      </button>
                    </span>
                  </label>
                )}
                <button className="primary" disabled={busy}>
                  {busy ? busyLabel : titles[step]} <ArrowRight aria-hidden="true" />
                </button>
              </form>
              {step === 'confirm' && (
                <button type="button" disabled={busy} onClick={resend}>
                  Resend code
                </button>
              )}
              <button
                type="button"
                className="secondary-link"
                disabled={busy}
                onClick={() => {
                  setStep(step === 'signIn' ? 'signUp' : 'signIn')
                  setMessage('')
                }}
              >
                {step === 'signIn'
                  ? 'Create a volunteer account'
                  : step === 'signUp'
                    ? 'Already have an account? Sign in'
                    : 'Back to sign in'}
              </button>
            </>
          )}
          {message && (
            <p role="status" className="banner">
              {message}
            </p>
          )}
        </section>
      </main>
    </div>
  )
}
