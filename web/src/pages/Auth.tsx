import { useState } from 'react'
import { Link, navigate } from '../lib/router'
import { useAuth } from '../lib/auth'
import { Logo } from '../components/Brand'
import { Backdrop } from '../components/Backdrop'
import { Spinner } from '../components/Controls'

export function Auth({ mode }: { mode: 'login' | 'signup' }) {
  const login = useAuth(s => s.login)
  const signup = useAuth(s => s.signup)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr(null)
    setBusy(true)
    try {
      const u = mode === 'signup' ? await signup(name, email, password) : await login(email, password)
      navigate(u.profile ? '/home' : '/welcome', true)
    } catch (ex) {
      setErr((ex as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth">
      <Backdrop />
      <div className="auth-side">
        <Logo />
        <div className="auth-quote">
          <h2>{mode === 'signup' ? 'Your first mix is closer than you think.' : 'Back in the booth.'}</h2>
          <p>{mode === 'signup' ? 'Make an account so Segue can track your level, your skills and every grade you earn.' : 'Pick up your lessons where you left them.'}</p>
        </div>
        <div className="auth-deck"><span className="a" /><span className="x" /><span className="b" /></div>
      </div>
      <form className="auth-form" onSubmit={submit}>
        <h1>{mode === 'signup' ? 'Create your account' : 'Log in'}</h1>
        {mode === 'signup' && (
          <label>Name or DJ name<input className="input" value={name} onChange={e => setName(e.target.value)} autoFocus placeholder="DJ Nitya" /></label>
        )}
        <label>Email<input className="input" type="email" value={email} onChange={e => setEmail(e.target.value)} autoFocus={mode === 'login'} placeholder="you@example.com" /></label>
        <label>Password<input className="input" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder={mode === 'signup' ? 'At least 6 characters' : ''} /></label>
        {err && <div className="form-err">{err}</div>}
        <button className="btn primary lg block" disabled={busy}>{busy ? <Spinner /> : mode === 'signup' ? 'Create account' : 'Log in'}</button>
        <button type="button" className="btn ghost block" onClick={async () => { await useAuth.getState().guest(); navigate('/home', true) }}>Continue as guest</button>
        <div className="auth-switch">
          {mode === 'signup' ? <>Already have an account? <Link to="/login">Log in</Link></> : <>New to Segue? <Link to="/signup">Create an account</Link></>}
        </div>
      </form>
    </div>
  )
}
