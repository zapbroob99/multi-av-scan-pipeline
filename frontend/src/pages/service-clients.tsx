import { t } from '../lib/i18n'
import { ListSearch, listQuery } from '../components/list-search'
import { ErrorMessage } from '../components/error-message'
import { lazy, Suspense, useCallback, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Cable, ChevronRight, Database, GitBranch, KeyRound, Plus, RefreshCw, Settings2 } from 'lucide-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { request, type Session } from '../lib/api'
import type { components } from '../lib/api.generated'
import { Button } from '../components/ui/button'
import { Dialog } from '../components/ui/dialog'
import { ClientWorkspace, type ClientTab } from '../components/client-workspace'

const ClientSetup = lazy(() => import('./client-setup'))
const ClientOverview = lazy(() => import('./client-overview'))
const ClientProfiles = lazy(() => import('./client-profiles'))
const ClientStorage = lazy(() => import('./client-storage'))
const ClientCredentials = lazy(() => import('./client-credentials'))
type Client = components['schemas']['ServiceClientSummary']
type Values = components['schemas']['ServiceClientUpdate']
const tabs = [
  { key: 'overview', label: t("Overview"), icon: Cable },
  { key: 'settings', label: t("Settings"), icon: Settings2 },
  { key: 'setup', label: t("Connection"), icon: Cable },
  { key: 'profiles', label: t("Scan profiles"), icon: GitBranch },
  { key: 'storage', label: t("Storage"), icon: Database },
  { key: 'credentials', label: t("Credentials"), icon: KeyRound },
] as const

function ClientEditor({ client, session, close, updated }: { client: Client; session: Session; close: () => void; updated: () => void }) {
  const [tab, setTab] = useState<ClientTab>('overview')
  const [visited, setVisited] = useState<Set<ClientTab>>(() => new Set(['overview']))
  const [guards, setGuards] = useState<Record<string, boolean>>({})
  const guard = useCallback((panel: string, blocked: boolean) => setGuards(current => current[panel] === blocked ? current : { ...current, [panel]: blocked }), [])
  const [confirmation, setConfirmation] = useState<Values | null>(null)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const action = useMutation({ retry: false, mutationFn: (values: Values) => request('/api/ui/v1/service-clients/{client_id}', 'put', {
    params: { client_id: client.id }, csrf: session.csrf_token, body: values }),
    onSettled: () => { setConfirmation(null); setNeedsRefresh(true); updated() } })
  const blocked = action.isPending || confirmation !== null || Object.values(guards).some(Boolean)
  function select(next: ClientTab) {
    if (blocked) return
    setVisited(current => new Set([...current, next]))
    setTab(next)
    requestAnimationFrame(() => document.getElementById(`client-tab-${next}`)?.focus())
  }
  function tabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null
    if (next === null || blocked) return
    event.preventDefault()
    select(tabs[next].key)
    document.getElementById(`client-tab-${tabs[next].key}`)?.focus()
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setConfirmation({ display_name: String(data.get('display_name') || ''), enabled: data.get('enabled') === 'enabled' })
  }
  return <Dialog open onOpenChange={open => { if (!open && !blocked) close() }} locked={blocked}
    className="client-dialog client-page" title={client.managed ? t("Default integration client") : client.display_name} description={t("{0} · Client #{1}", client.client_key, client.id)}>
    <ClientWorkspace.Provider value={{ clientId: client.id, tab, select, guard }}>
      <div className="client-modal-tabs" role="tablist" aria-label={t("Client settings")}>
        {tabs.map(({ key, label, icon: Icon }, index) => <button key={key} type="button" role="tab" id={`client-tab-${key}`} aria-selected={tab === key}
          aria-controls={`client-panel-${key}`} tabIndex={tab === key ? 0 : -1} disabled={blocked} onClick={() => select(key)} onKeyDown={event => tabKey(event, index)}>
          <Icon size={16} aria-hidden="true" />{t(label)}</button>)}
      </div>
      {tabs.map(({ key, label }) => <div key={key} role="tabpanel" id={`client-panel-${key}`} aria-labelledby={`client-tab-${key}`} hidden={tab !== key} tabIndex={0} className="client-modal-panel">
        {visited.has(key) && <Suspense fallback={<p role="status">{t("Loading")} {label.toLowerCase()}…</p>}>
          {key === 'settings' && <section className="client-general-settings">
            <div className="client-section-heading"><div><h2>{t("General settings")}</h2><p className="muted">{t("Manage this integration's display name and submission access.")}</p></div>
              <span className="client-badge">{client.managed ? t("Deployment managed") : needsRefresh ? t("Refresh required") : client.enabled ? t("Enabled") : t("Disabled")}</span></div>
            {client.managed && <p className="callout">{t("Managed compatibility client. Edit deployment configuration through the existing administration workflow.")}</p>}
            {client.metadata_incomplete && <p role="alert" className="error">{t("Metadata exceeds the console limit, so editing is disabled to avoid saving truncated values.")}</p>}
            {action.isSuccess && <p role="status" className="callout">{t("Service client updated. Close this window and refresh clients to see the current state.")}</p>}
            {action.error && <p role="alert" className="error"><ErrorMessage message={action.error.message || ''} /> {t("The request may have reached the server. Close this window and refresh clients before saving again; no automatic retry is performed.")}</p>}
            {!needsRefresh && <form onSubmit={submit} aria-label={t("Edit client {0}", client.id)}><fieldset disabled={blocked || client.managed || client.metadata_incomplete}>
              <div className="form-rows">
                <div className="form-row"><span>{t("Client key")}</span><span><code>{client.client_key}</code>
                  <small>{t("Fixed identity used by ICAP (MASP_ICAP_SERVICE_CLIENT_KEY), manifest and storage settings. It cannot be changed.")}</small></span></div>
                <label>{t("Display name")}<input name="display_name" required maxLength={100} defaultValue={client.display_name} /></label>
                <div className="form-row"><label htmlFor={`client-state-${client.id}`}>{t("Client state")}</label><span>
                  <select id={`client-state-${client.id}`} name="enabled" aria-describedby={`client-state-help-${client.id}`} defaultValue={client.enabled ? 'enabled' : 'disabled'}><option value="enabled">{t("Enabled")}</option><option value="disabled">{t("Disabled")}</option></select>
                  <small id={`client-state-help-${client.id}`}>{t("Disabling prevents new submissions. Existing scans and credentials are preserved. Concurrent edits use the last successful save.")}</small></span></div>
              </div>
              <div className="client-form-footer"><Button type="submit">{t("Review client changes")}</Button></div>
            </fieldset></form>}
          </section>}
          {key === 'overview' && <ClientOverview session={session} />}
          {key === 'setup' && <ClientSetup />}
          {key === 'profiles' && <ClientProfiles session={session} />}
          {key === 'storage' && <ClientStorage session={session} />}
          {key === 'credentials' && <ClientCredentials session={session} />}
        </Suspense>}
      </div>)}
      <Dialog open={confirmation !== null} onOpenChange={open => { if (!open && !action.isPending) setConfirmation(null) }} locked={action.isPending} title={t("Update service client?")}
        description={t("Set {0} to {1}, {2}. Disabling can prevent integration submissions. No credentials are revoked.", client.client_key, confirmation?.display_name || '', confirmation?.enabled ? 'enabled' : 'disabled')}>
        <div className="report-actions"><Button variant="secondary" disabled={action.isPending} onClick={() => setConfirmation(null)}>{t("Cancel")}</Button>
          <Button disabled={action.isPending} onClick={() => { if (confirmation) action.mutate(confirmation) }}>{action.isPending ? t("Saving…") : t("Confirm client changes")}</Button></div>
      </Dialog>
    </ClientWorkspace.Provider>
  </Dialog>
}

export default function ServiceClients({ session }: { session: Session }) {
  const [params, setParams] = useSearchParams()
  const after = params.get('after') || ''
  const q = params.get('q') || ''
  const [selected, setSelected] = useState<Client | null>(null)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const opener = useRef<HTMLButtonElement | null>(null)
  const refresh = useRef<HTMLButtonElement | null>(null)
  const clients = useQuery({ queryKey: ['service-clients', after, q], queryFn: ({ signal }) => request('/api/ui/v1/service-clients', 'get', {
    query: listQuery(after, q), signal }),
    retry: false, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  const busy = clients.isFetching || selected !== null
  return <section className="page management-page client-page"><div className="page-heading"><div><p className="eyebrow">{t("INTEGRATIONS")}</p><h1>{t("Connected systems")}</h1>
    <p className="muted">{t("Select a client to manage its settings and integration access.")}</p></div><div className="client-heading-actions">
    <Button ref={refresh} variant="secondary" disabled={busy} onClick={async () => { const result = await clients.refetch(); if (!result.error) setNeedsRefresh(false) }}><RefreshCw size={14} aria-hidden="true" />{t("Refresh clients")}</Button>
    <Link className="button button-primary" to="/service-clients/new"><Plus size={16} aria-hidden="true" />{t("Create service client")}</Link></div></div>
    <ListSearch label={t("Search service clients")} placeholder={t("Name or client key…")} />
    {clients.isPending && <p role="status">{t("Loading service clients…")}</p>}
    {clients.error && <p role="alert" className="error"><ErrorMessage message={clients.error.message || ''} /></p>}
    {needsRefresh && <p role="status" className="callout">{t("Refresh clients to load current settings before editing another record.")}</p>}
    {!needsRefresh && !clients.error && clients.data && <>
      <div className="client-list-heading"><h2>{t("Integration directory")} <span className="client-badge">{clients.data.items.length} {t("on this page")}</span></h2>
        <p className="muted">{t("Enabled state does not prove connection readiness.")}</p></div>
      {!clients.data.items.length && <div className="empty"><Cable size={28} aria-hidden="true" /><h2>{t("No service clients on this page.")}</h2><p>{t("Create a client or return to the first page.")}</p></div>}
      <ul className="client-list">{clients.data.items.map(client => <li key={client.id}>
        <button type="button" className="client-list-row" disabled={clients.isFetching} aria-label={t("Manage {0}", client.managed ? t("Default integration client") : client.display_name)} onClick={event => { opener.current = event.currentTarget; setSelected(client) }}>
          <span className="client-icon"><Cable size={20} aria-hidden="true" /></span><span className="client-list-identity"><strong>{client.managed ? t("Default integration client") : client.display_name}</strong><span className="muted"><code>{client.client_key}</code> · #{client.id}</span></span>
          <span className="client-badges">{client.managed && <span className="client-badge">{t("Managed")}</span>}<span className={`client-badge ${client.enabled ? 'client-badge-enabled' : ''}`}>{client.enabled ? t("Enabled") : t("Disabled")}</span></span>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </li>)}</ul>
      {Boolean(after || clients.data.next_after) && <div className="history-pagination"><Button variant="secondary" disabled={busy || !after} onClick={() => setParams({})}>{t("First clients")}</Button>
        <Button variant="secondary" disabled={busy || !clients.data.next_after} onClick={() => setParams({ after: String(clients.data!.next_after) })}>{t("Next clients")}</Button></div>}
    </>}
    {selected && <ClientEditor key={selected.id} client={selected} session={session} updated={() => setNeedsRefresh(true)} close={() => {
      setSelected(null)
      requestAnimationFrame(() => { (needsRefresh ? refresh.current : opener.current)?.focus() })
    }} />}
  </section>
}
