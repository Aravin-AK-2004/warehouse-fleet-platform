import { useEffect, useState } from 'react'
import { getAccessPassword } from './access'
import { api } from './api'
import AccessGate from './components/AccessGate'
import Layout from './components/Layout'
import Alerts from './pages/Alerts'
import Analytics from './pages/Analytics'
import Demo from './pages/Demo'
import Fleet from './pages/Fleet'
import Overview from './pages/Overview'
import Routes from './pages/Routes'
import Settings from './pages/Settings'
import Simulation from './pages/Simulation'
import Tasks from './pages/Tasks'
import { connectSocket, disconnectSocket, useFleet, type PageKey } from './store'

function PageRouter({ page }: { page: PageKey }) {
  switch (page) {
    case 'simulation':
      return <Simulation />
    case 'fleet':
      return <Fleet />
    case 'tasks':
      return <Tasks />
    case 'routes':
      return <Routes />
    case 'analytics':
      return <Analytics />
    case 'alerts':
      return <Alerts />
    case 'settings':
      return <Settings />
    case 'demo':
      return <Demo />
    case 'overview':
    default:
      return <Overview />
  }
}

type AccessState = 'checking' | 'needed' | 'granted'

export default function App() {
  const page = useFleet((s) => s.page)
  const [access, setAccess] = useState<AccessState>('checking')

  // Deployment-only access protection: when WFP_ACCESS_PASSWORD is configured on the backend,
  // read /api/access/status and show the unlock gate before connecting the WebSocket or
  // rendering the dashboard. Unprotected local/dev deployments go straight to 'granted'.
  useEffect(() => {
    let alive = true
    api
      .accessStatus()
      .then((status) => {
        if (!alive) return
        setAccess(status.protected && !getAccessPassword() ? 'needed' : 'granted')
      })
      .catch(() => {
        // Backend unreachable: continue to the normal UI so it can show its own connection errors.
        if (alive) setAccess('granted')
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (access !== 'granted') return
    connectSocket()
    return () => disconnectSocket()
  }, [access])

  if (access === 'checking') {
    return (
      <div className="flex h-full min-h-screen w-full items-center justify-center bg-ink-950 text-sm text-slate-400">
        Connecting to FleetOps…
      </div>
    )
  }
  if (access === 'needed') {
    return <AccessGate onUnlocked={() => setAccess('granted')} />
  }

  return (
    <Layout>
      <PageRouter page={page} />
    </Layout>
  )
}
