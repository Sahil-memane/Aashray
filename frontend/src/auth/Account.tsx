import { useEffect, useState, type FormEvent } from 'react'
import { Amplify } from 'aws-amplify'
import { confirmSignUp, resendSignUpCode, signIn, signOut, signUp } from 'aws-amplify/auth'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { getProfile, type Profile } from '../api/client'
import CoordinatorPage from '../pages/coordinator/CoordinatorPage'
import ShelterPage from '../pages/shelter/ShelterPage'
import VolunteerPage from '../pages/volunteer/VolunteerPage'
import './account.css'

const userPoolId = import.meta.env.VITE_USER_POOL_ID
const userPoolClientId = import.meta.env.VITE_USER_POOL_CLIENT_ID
export const authConfigured = Boolean(userPoolId && userPoolClientId)
if (authConfigured) Amplify.configure({ Auth: { Cognito: { userPoolId, userPoolClientId } } })

const roles = { VOLUNTEER: 'Volunteer', SHELTER: 'Shelter caretaker', COORDINATOR: 'Coordinator' }
type Step = 'signIn' | 'signUp' | 'confirm'
const titles = { signIn: 'Sign in', signUp: 'Create account', confirm: 'Confirm email' }

export default function Account() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [step, setStep] = useState<Step>('signIn')
  const [busy, setBusy] = useState(true)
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
    } finally { setBusy(false) }
  }
  useEffect(() => { void restore() }, [])

  async function logout() {
    setBusy(true)
    try {
      await signOut()
      setProfile(null)
      setSessionError(false)
      setStep('signIn')
      setMessage('')
    } catch { setMessage('Could not sign out. Try again.') }
    finally { setBusy(false) }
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
        await signUp({ username, password, options: { userAttributes: {
          email: username, name: String(data.get('name')).trim(),
        } } })
        setStep('confirm')
      } else if (step === 'confirm') {
        await confirmSignUp({ username, confirmationCode: String(data.get('code')).trim() })
        setStep('signIn')
        setMessage('Email confirmed. Sign in to continue.')
      } else {
        const result = await signIn({ username, password })
        if (result.isSignedIn) await restore()
        else if (result.nextStep.signInStep === 'CONFIRM_SIGN_UP') setStep('confirm')
        else setMessage('This account requires an additional sign-in step. Contact your coordinator.')
      }
    } catch (err) { setMessage(err instanceof Error ? err.message : 'Request failed.') }
    finally { setBusy(false) }
  }

  async function resend() {
    setBusy(true)
    try {
      await resendSignUpCode({ username: email.trim() })
      setMessage('Check your email for a new code.')
    } catch (err) { setMessage(err instanceof Error ? err.message : 'Could not send code.') }
    finally { setBusy(false) }
  }

  return <main className="account">
    {sessionError ? <><h1>Aashray</h1><button disabled={busy} onClick={restore}>Retry account lookup</button>
      <button disabled={busy} onClick={logout}>Sign out</button></> :
      profile ? <HashRouter>
        <header className="topbar">
          <div>
            <strong>Aashray</strong> · <span className="badge">{roles[profile.role]}</span>
            <div className="muted small">{profile.name}{profile.shelter_id ? ` (${profile.shelter_id})` : ''}</div>
          </div>
          <button disabled={busy} onClick={logout}>Sign out</button>
        </header>
        <Routes>
          <Route path="/volunteer" element={<VolunteerPage />} />
          <Route path="/shelter" element={<ShelterPage profile={profile} />} />
          <Route path="/coordinator" element={<CoordinatorPage />} />
          <Route path="*" element={<Navigate replace to={`/${profile.role.toLowerCase()}`} />} />
        </Routes>
      </HashRouter> :
      <><h1>Aashray</h1><h2>{titles[step]}</h2><form key={step} onSubmit={submit}>
        {step === 'signUp' && <label>Name<input name="name" minLength={2} maxLength={60} required autoComplete="name" /></label>}
        <label>Email<input type="email" required value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" /></label>
        {step === 'confirm' ? <label>Confirmation code<input name="code" required autoComplete="one-time-code" /></label> :
          <label>Password<input name="password" type="password" required autoComplete={step === 'signUp' ? 'new-password' : 'current-password'} /></label>}
        <button disabled={busy}>{titles[step]}</button>
      </form>
      {step === 'confirm' && <button disabled={busy} onClick={resend}>Resend code</button>}
      <button disabled={busy} onClick={() => { setStep(step === 'signIn' ? 'signUp' : 'signIn'); setMessage('') }}>
        {step === 'signIn' ? 'Create a volunteer account' : 'Back to sign in'}
      </button></>}
    {message && <p role="status">{message}</p>}
  </main>
}
