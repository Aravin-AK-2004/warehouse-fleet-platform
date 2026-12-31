// Deployment-only shared-password unlock screen (shown when the backend sets WFP_ACCESS_PASSWORD).
import { type FormEvent, useState } from 'react'
import { KeyRound, Loader2 } from 'lucide-react'
import { setAccessPassword } from '../access'
import { api } from '../api'

export default function AccessGate({ onUnlocked }: { onUnlocked: () => void }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!password || busy) return
    setBusy(true)
    setError(null)
    try {
      const ok = await api.verifyAccess(password)
      if (!ok) {
        setError('Incorrect access password. Please try again.')
        return
      }
      setAccessPassword(password)
      onUnlocked()
    } catch (err: any) {
      setError(err?.message ?? 'Could not verify the access password.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-full w-full flex-1 items-center justify-center bg-ink-950 px-4 py-10">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl border border-white/10 bg-ink-900/90 p-6 shadow-2xl"
        aria-label="Access protection"
      >
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-cyan-400/30 bg-cyan-400/10 text-cyan-300">
          <KeyRound className="h-5 w-5" />
        </div>
        <h1 className="text-lg font-semibold text-slate-50">FleetOps · Access protected</h1>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">
          This deployment is protected by a shared access password. Enter it to connect to the live simulation and
          unlock controls.
        </p>
        <label className="label mt-5 block" htmlFor="access-password">
          Access password
        </label>
        <input
          id="access-password"
          type="password"
          autoFocus
          autoComplete="current-password"
          className="input mt-1"
          placeholder="Enter shared password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error ? (
          <p role="alert" className="mt-2 text-xs text-red-300">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={busy || !password}
          className="btn btn-primary mt-4 w-full justify-center disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
          {busy ? 'Unlocking…' : 'Unlock demo'}
        </button>
        <p className="mt-4 text-[11px] leading-relaxed text-slate-500">
          Health checks stay public. Ask the deployment owner for the password. It is kept only in this browser tab for
          the session and is never stored in the site bundle.
        </p>
      </form>
    </div>
  )
}
