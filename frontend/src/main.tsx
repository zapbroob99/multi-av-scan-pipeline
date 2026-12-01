import { t } from './lib/i18n'
import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { BrowserRouter, Link, Navigate, Route, Routes, Outlet, useLocation, useParams } from 'react-router-dom'
import { LogOut } from 'lucide-react'
import { ApiError, request } from './lib/api'
import { locationTrail } from './lib/navigation'
import { Button } from './components/ui/button'
import { ThemeToggle } from './components/theme-toggle'
import { LanguageSelect } from './components/language-select'
import { BrandMark } from './components/brand-mark'
import { WorkspaceNavigation, AreaNavigation } from './components/workspace-navigation'
import { ErrorMessage } from './components/error-message'
import { NotificationBell } from './components/notifications'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-ext-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-ext-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-sans/latin-ext-600.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
import './styles.css'

const Users = lazy(() => import('./pages/users'))
const Account = lazy(() => import('./pages/account'))
const Engines = lazy(() => import('./pages/engines'))
const Dashboard = lazy(() => import('./pages/dashboard'))
const NewScan = lazy(() => import('./pages/new-scan'))
const Report = lazy(() => import('./pages/scan-report'))
const AutomationResult = lazy(() => import('./pages/automation-result'))
const EngineOutput = lazy(() => import('./pages/engine-output'))
const ArchiveChildren = lazy(() => import('./pages/archive-children'))
const ScanManagement = lazy(() => import('./pages/scan-management'))
const BatchJson = lazy(() => import('./pages/batch-json'))
const BatchOverview = lazy(() => import('./pages/batch-overview'))
const System = lazy(() => import('./pages/system'))
const WorkerPools = lazy(() => import('./pages/worker-pools'))
const Runtime = lazy(() => import('./pages/runtime'))
const SystemOverview = lazy(() => import('./pages/system-overview'))
const Retention = lazy(() => import('./pages/retention'))
const ScanPolicy = lazy(() => import('./pages/scan-policy'))
const Configuration = lazy(() => import('./pages/configuration'))
const ConnectionSettings = lazy(() => import('./pages/connection-settings'))
const HashScan = lazy(() => import('./pages/hash-scan'))
const FileHistory = lazy(() => import('./pages/file-history'))
const AutomationManagement = lazy(() => import('./pages/automation-management'))
const ApiLedger = lazy(() => import('./pages/api-ledger'))
const ServiceClients = lazy(() => import('./pages/service-clients'))
const ClientCredentials = lazy(() => import('./pages/client-credentials'))
const ClientSetup = lazy(() => import('./pages/client-setup'))
const ClientOverview = lazy(() => import('./pages/client-overview'))
const Audit = lazy(() => import('./pages/audit'))
const HashList = lazy(() => import('./pages/hash-list'))
// Only the sign-in screen draws it, so it loads in its own chunk.
const LoginScene = lazy(() => import('./components/login-scene').then(module => ({ default: module.LoginScene })))
const Exceptions = lazy(() => import('./pages/exceptions'))
const Intake = lazy(() => import('./pages/intake'))
const Delivery = lazy(() => import('./pages/delivery'))
const About = lazy(() => import('./pages/about'))
const ScanPrint = lazy(() => import('./pages/scan-print'))
const Storage = lazy(() => import('./pages/storage'))

const StorageLocation = lazy(() => import('./pages/storage-location'))
const StorageLocationForm = lazy(() => import('./pages/storage-location-form'))
const StorageFindings = lazy(() => import('./pages/storage-findings'))
const ClientScope = lazy(() => import('./pages/client-scope'))
const Notifications = lazy(() => import('./pages/notification-settings'))
const client = new QueryClient({ defaultOptions: {
  queries: { staleTime: 15000, retry: false, refetchOnWindowFocus: false, refetchIntervalInBackground: false },
  mutations: { retry: false },
} })

function ClientAreaRedirect({ kind }: { kind: 'profiles' | 'storage' }) {
  const { clientId } = useParams()
  const location = useLocation()
  return <Navigate replace to={`${kind === 'storage' ? '/storage/access' : '/policies/profiles'}/${encodeURIComponent(clientId ?? '')}${location.search}${location.hash}`} />
}

function initials(name: string) {
  const parts = name.split(/[^A-Za-z0-9]+/).filter(Boolean)
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2)).toUpperCase()
}

function clearPrivateQueries() {
  // Keep the mounted session observer attached; clearing its query while it is
  // pending can leave the login screen stuck on "Connecting".
  client.removeQueries({ predicate: query => query.queryKey[0] !== 'session' })
}

function App() {
  const location = useLocation()
  const session = useQuery({ queryKey: ['session'], queryFn: ({ signal }) => request('/api/ui/v1/session', 'get', { signal }), retry: false })
  const loginOptions = useQuery({ queryKey: ['login-options'], enabled: session.isFetched && !session.data,
    queryFn: ({ signal }) => request('/api/ui/v1/session/options', 'get', { signal }), retry: false, staleTime: 60000 })
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const expired = () => { clearPrivateQueries(); client.setQueryData(['session'], null) }
    window.addEventListener('masp-session-expired', expired)
    return () => window.removeEventListener('masp-session-expired', expired)
  }, [])
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setNotice(''); setBusy(true)
    const form = new FormData(event.currentTarget)
    try {
      const result = await request('/api/ui/v1/session/login', 'post', { body: { username: String(form.get('username') || ''), password: String(form.get('password') || '') } })
      clearPrivateQueries(); client.setQueryData(['session'], result)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  async function logout() {
    setError(''); setBusy(true)
    try {
      await request('/api/ui/v1/session/logout', 'post', { csrf: session.data!.csrf_token })
      clearPrivateQueries(); client.setQueryData(['session'], null)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  // Not being signed in is the reason this form is shown, not an error to report.
  const sessionError = session.error && !(session.error instanceof ApiError && session.error.status === 401) ? session.error.message : ''
  const aside = <aside className="login-aside">
    <div><span className="brand"><BrandMark size={30} /><span>MASP<small>{t("Scan orchestration")}</small></span></span>
      <h2>{t("Multi-engine malware scanning on your own infrastructure.")}</h2></div>
    <footer>{t("Authorized personnel only. Activity is recorded.")}</footer>
  </aside>
  if (session.isPending) return <main className="login-shell">{aside}<div className="login-main"><ThemeToggle className="login-theme-toggle" /><p role="status">{t("Connecting to MASP…")}</p></div></main>
  // The form lives on the rail; the area to its right is the scene alone.
  if (!session.data) return <main className="login-shell login-shell-scene"><aside className="login-aside login-aside-form">
    <div><div className="login-aside-header"><span className="brand"><BrandMark size={30} /><span>MASP<small>{t("Scan orchestration")}</small></span></span>
      <div className="login-header-actions"><LanguageSelect /><ThemeToggle /></div></div>
      <h2>{t("Multi-engine malware scanning on your own infrastructure.")}</h2></div>
    <form className="login-card" onSubmit={login}>
      <BrandMark size={48} label="MASP" />
      <h1>{t("Sign in to MASP")}</h1><p className="muted">{t("Use your MASP account")}{loginOptions.data?.directory_login_enabled ? t(" or your directory credentials") : ''}.</p>
      {notice && <p role="status" className="callout">{notice}</p>}
      <label>{t("Username")}<input name="username" autoComplete="username" required autoFocus /></label>
      <label>{t("Password")}<input name="password" type="password" autoComplete="current-password" required /></label>
      {(error || sessionError) && <p role="alert" className="error"><ErrorMessage message={error || sessionError} /></p>}
      <Button disabled={busy}>{busy ? t("Signing in…") : t("Sign in")}</Button>
    </form>
    <footer>{t("Authorized personnel only. Activity is recorded.")}</footer>
  </aside><div className="login-main login-main-scene"><Suspense fallback={null}><LoginScene /></Suspense></div></main>
  const [section, title] = locationTrail(location.pathname)
  return <div className="app-shell"><a className="skip-link" href="#workspace-content">{t("Skip to content")}</a><aside className="sidebar">
    <Link className="brand" to="/dashboard"><BrandMark size={28} /><span>MASP<small>{t("Scan orchestration")}</small></span></Link>
    <WorkspaceNavigation admin={session.data.user.role === 'admin'} />
  </aside><main className="workspace"><header className="topbar">
    <ol className="breadcrumb" aria-label={t("Location")}><li>MASP</li><li>{t(section)}</li><li>{t(title)}</li></ol>
    <div className="topbar-status"><span className="offline-label">{t("SELF-HOSTED")}</span>
      <NotificationBell admin={session.data.user.role === 'admin'} csrf={session.data.csrf_token} />
      <span className="topbar-divider" aria-hidden="true" />
      <div className="topbar-user"><span className="user-avatar" aria-hidden="true">{initials(session.data.user.username)}</span>
        <span className="user-identity"><strong>{session.data.user.username}</strong><small>{t(session.data.user.role)}</small></span>
        <LanguageSelect /><ThemeToggle /><Button variant="secondary" disabled={busy} onClick={logout} aria-label={t("Sign out")} title={t("Sign out")}><LogOut size={16} /></Button></div></div>
  </header>
    {error && <p role="alert" className="error"><ErrorMessage message={error} /></p>}
      <AreaNavigation admin={session.data.user.role === 'admin'} />
      <div id="workspace-content" tabIndex={-1}><Suspense fallback={<p role="status">{t("Loading page…")}</p>}><Routes>
        <Route path="/account" element={<Account session={session.data} onPasswordChanged={() => {
          clearPrivateQueries(); client.setQueryData(['session'], null); setError(''); setNotice(t("Password updated. All your sessions were signed out. Sign in with your new password."))
        }} />} />
        <Route path="/users" element={session.data.user.role === 'admin' ? <Users session={session.data} /> : <section className="empty"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/about" element={<About session={session.data} />} />
        <Route path="/audit" element={session.data.user.role === 'admin' ? <Audit /> : <section className="empty"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/dashboard" element={<Dashboard session={session.data} />} />
        <Route path="/scans/new" element={<NewScan session={session.data} />} />
        <Route path="/api-ledger/scans/:scanId" element={<Report key={location.pathname} automation session={session.data} />} />
        <Route path="/api-ledger/scans/:scanId/results/:resultId" element={<EngineOutput key={location.pathname} automation />} />
        <Route path="/api-ledger/scans/:scanId/status-json" element={<AutomationResult key={location.pathname} status />} />
        <Route path="/api-ledger/scans/:scanId/result-json" element={<AutomationResult key={location.pathname} />} />
        <Route path="/api-ledger/scans/:scanId/manage" element={<AutomationManagement key={location.pathname} session={session.data} />} />
        <Route path="/api-ledger/batches/:batchId/status-json" element={<BatchJson key={location.pathname} status />} />
        <Route path="/api-ledger/batches/:batchId/result-json" element={<BatchJson key={location.pathname} />} />
        <Route path="/api-ledger/batches/:batchId" element={<BatchOverview key={location.pathname} automation />} />
        <Route path="/api-ledger" element={<ApiLedger session={session.data} />} />
        <Route path="/hash-scan" element={<HashScan session={session.data} />} />
        <Route path="/files/:sha256" element={<FileHistory key={location.pathname} session={session.data} />} />
        <Route element={<Outlet />}>
          <Route path="/storage" element={<Storage session={session.data} />} />
          <Route path="/storage/findings" element={<StorageFindings />} />
        </Route>
        <Route path="/storage/locations/new" element={session.data.user.role === 'admin' ? <StorageLocationForm key={location.pathname} session={session.data} /> : <section className="page"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/storage/locations/:locationId/edit" element={session.data.user.role === 'admin' ? <StorageLocationForm key={location.pathname} session={session.data} /> : <section className="page"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/storage/locations/:locationId" element={<StorageLocation key={location.pathname} session={session.data} />} />
        <Route path="/scans/:scanId" element={<Report session={session.data} />} />
        <Route path="/scans/:scanId/results/:resultId" element={<EngineOutput />} />
        <Route path="/scans/:scanId/manage" element={<ScanManagement key={location.pathname} session={session.data} />} />
        <Route path="/scans/:scanId/print" element={<ScanPrint key={location.pathname} />} />
        <Route path="/api-ledger/scans/:scanId/print" element={<ScanPrint key={location.pathname} automation />} />
        <Route path="/api-ledger/scans/:scanId/children" element={<ArchiveChildren key={location.pathname} automation />} />
        <Route path="/scans/:scanId/children" element={<ArchiveChildren />} />
        <Route path="/batches/:batchId" element={<BatchOverview />} />
        <Route path="/service-clients/new" element={session.data.user.role === 'admin' ? <ClientCredentials key={location.pathname} create session={session.data} /> : <section className="empty"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/service-clients/:clientId/credentials" element={session.data.user.role === 'admin' ? <ClientCredentials key={location.pathname} session={session.data} /> : <section className="empty"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/service-clients/:clientId/overview" element={session.data.user.role === 'admin' ? <ClientOverview key={location.pathname} session={session.data} /> : <section className="page"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/service-clients/:clientId/setup" element={session.data.user.role === 'admin' ? <ClientSetup key={location.pathname} /> :
          <section className="empty"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/service-clients/:clientId/profiles" element={session.data.user.role === 'admin' ? <ClientAreaRedirect kind="profiles" /> :
          <section className="empty"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/service-clients/:clientId/storage" element={session.data.user.role === 'admin' ? <ClientAreaRedirect kind="storage" /> :
          <section className="empty"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/service-clients" element={session.data.user.role === 'admin' ? <ServiceClients session={session.data} /> :
          <section className="empty"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/configuration" element={session.data.user.role === 'admin' ? <Configuration /> : <section className="empty"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/administration/connections" element={session.data.user.role === 'admin' ? <ConnectionSettings session={session.data} /> : <section className="empty"><h1>{t("Administrator access required")}</h1></section>} />
        <Route path="/scan-policy" element={session.data.user.role === 'admin' ? <ScanPolicy session={session.data} area="limits" /> :
          <section className="empty"><h1>{t("Administrator access required")}</h1></section>} />
        <Route element={session.data.user.role === 'admin' ? <Outlet /> : <section className="empty"><h1>{t("Administrator access required")}</h1><p>{t("Your session does not have system-management permissions.")}</p></section>}>
          <Route path="/system/pools" element={<WorkerPools session={session.data} />} />
          <Route path="/system/runtime" element={<Runtime />} />
          <Route path="/system/intake" element={<Navigate to="/storage/intake" replace />} />
          <Route path="/storage/intake" element={<Intake session={session.data} />} />
          <Route path="/system/delivery" element={<section className="page"><h1>{t("Connection and delivery monitoring")}</h1><p>{t("These tasks now have dedicated workspaces.")}</p><div className="report-actions"><Link to="/integrations/gateways">{t("ICAP gateways")}</Link><Link to="/administration/notifications">{t("Notifications")}</Link></div></section>} />
          <Route path="/integrations/gateways" element={<Delivery session={session.data} section="gateways" />} />
          <Route path="/administration/notifications" element={<Notifications session={session.data} />} />
          <Route path="/storage/access" element={<ClientScope key={location.pathname} kind="storage" session={session.data} />} />
          <Route path="/storage/access/:clientId" element={<ClientScope key={location.pathname} kind="storage" session={session.data} />} />
          <Route path="/policies/profiles" element={<ClientScope key={location.pathname} kind="profiles" session={session.data} />} />
          <Route path="/policies/profiles/:clientId" element={<ClientScope key={location.pathname} kind="profiles" session={session.data} />} />
          <Route path="/system/retention" element={<Retention session={session.data} />} />
          <Route path="/system/overview" element={<SystemOverview session={session.data} />} />
          <Route path="/system" element={<System session={session.data} />} />
          <Route path="/engines/hash-list" element={<HashList session={session.data} />} />
          <Route path="/engines/exceptions" element={<Exceptions session={session.data} />} />
          <Route path="/engines" element={<Engines session={session.data} />} />
        </Route>
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes></Suspense></div>
  </main></div>
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}><BrowserRouter basename="/console"><App /></BrowserRouter></QueryClientProvider>,
)
