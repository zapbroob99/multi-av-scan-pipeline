import { t, numberLocale } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { useContext, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Database, FolderSearch, Plus, RefreshCw } from 'lucide-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { request, type Session } from '../lib/api'
import type { components } from '../lib/api.generated'
import { Button } from '../components/ui/button'
import { Dialog } from '../components/ui/dialog'
import { ClientNavigation } from '../components/client-navigation'
import { ClientWorkspace, useClientPanelGuard } from '../components/client-workspace'
import { locationPath } from '../lib/storage'

type Access = components['schemas']['ClientStorageAccess']
type Change = components['schemas']['StorageAccessUpdate']
type Grant = components['schemas']['StorageGrant']
type Draft = { access: 'none' | 'all' | 'prefixes'; prefixes: string }

function GrantSummary({ grants, backends }: { grants: Grant[]; backends: string[] }) {
  return grants.length ? <ul className="client-storage-summary">{grants.map(grant => <li key={grant.backend_key}>
    <strong>{grant.backend_key}</strong><span>{grant.access === 'all' ? t("Entire backend") : grant.prefixes?.join(', ')}
      {!backends.includes(grant.backend_key) && t(" · Not configured on this server; access unavailable")}</span>
  </li>)}</ul> : <p className="muted">{t("No backend access is granted.")}</p>
}

function StorageForm({ data, disabled, review }: { data: Access; disabled: boolean; review: (change: Change) => void }) {
  const [mode, setMode] = useState(data.mode)
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(data.grants.map(grant =>
    [grant.backend_key, { access: grant.access, prefixes: grant.prefixes?.join('\n') || '' }])))
  const keys = [...new Set([...data.backends, ...data.grants.map(grant => grant.backend_key)])].sort()
  function update(key: string, value: Partial<Draft>) {
    setDrafts(current => ({ ...current, [key]: { ...(current[key] ?? { access: 'none', prefixes: '' }), ...value } }))
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const grants: Grant[] = mode === 'environment' ? [] : keys.flatMap(key => {
      const draft = drafts[key]
      return !draft || draft.access === 'none' ? [] : [{ backend_key: key, access: draft.access,
        prefixes: draft.access === 'all' ? [] : draft.prefixes.split(/\r?\n/).map(prefix => prefix.trim()).filter(Boolean) }]
    })
    review({ mode, grants, expected_revision: data.revision, expected_environment_fingerprint: data.environment_fingerprint })
  }
  return <form onSubmit={submit}><fieldset disabled={disabled || data.managed}>
    <label>{t("Access source")}<select value={mode} onChange={event => setMode(event.target.value as Access['mode'])}>
      <option value="environment">{t("Deployment settings")}</option><option value="custom">{t("Custom client access")}</option>
    </select></label>
    {mode === 'environment' ? <div className="submission-card"><h2>{t("Deployment access")}</h2>
      <p className="muted">{t("These grants come from the server configuration. Switch to custom access to manage this client here.")}</p>
      <GrantSummary grants={data.environment_grants} backends={data.backends} /></div>
      : <><p className="callout">{t("Custom access replaces this client's deployment grants. Leave every backend at “No access” to deny all deferred storage access.")}</p>
        {!keys.length && <p>{t("No storage backends are configured on this server. A deployment administrator must configure them first.")}</p>}
        <div className="client-storage-list">{keys.map(key => {
          const draft = drafts[key] || { access: 'none', prefixes: '' }
          const available = data.backends.includes(key)
          return <article key={key} className="submission-card client-storage-card">
            <div className="client-section-heading"><h2><Database size={18} aria-hidden="true" /> {key}</h2>
              <span className="client-badge">{available ? t("Configured") : t("Unavailable")}</span></div>
            {!available && <p role="alert">{t("This backend is no longer configured here. Set it to No access before saving.")}</p>}
            <label>{t("Access for")} {key}<select value={draft.access} onChange={event => update(key, { access: event.target.value as Draft['access'] })}>
              <option value="none">{t("No access")}</option><option value="prefixes" disabled={!available}>{t("Specific prefixes")}</option>
              <option value="all" disabled={!available}>{t("Entire backend")}</option>
            </select></label>
            {draft.access === 'prefixes' && <label>{t("Allowed prefixes for")} {key}<textarea rows={3} required maxLength={16416}
              value={draft.prefixes} onChange={event => update(key, { prefixes: event.target.value })} placeholder={t("incoming/client-a/\narchive/client-a/")} />
              <small>{t("One relative folder or object prefix per line, up to 32. No absolute paths or parent-directory traversal.")}</small></label>}
          </article>
        })}</div></>}
    <div className="client-form-footer"><Button type="submit">{t("Review storage access")}</Button></div>
  </fieldset></form>
}

/** The folders MASP reads for this client. Each uses the access below, and its files follow the client's profile rules. */
function WatchedFolders({ clientId }: { clientId: number }) {
  const overview = useQuery({ queryKey: ['storage-overview', 'client', clientId], queryFn: ({ signal }) => request('/api/ui/v1/storage/overview', 'get', { signal }),
    retry: false, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  const folders = overview.data?.locations?.filter(location => location.client.id === clientId) ?? []
  return <section className="client-watched-folders" aria-label={t("Watched folders")}>
    <div className="client-section-heading"><h2><FolderSearch size={18} aria-hidden="true" /> {t("Watched folders")}</h2>
      <Link className="button button-secondary" to={`/storage/locations/new?client=${clientId}`}><Plus size={14} aria-hidden="true" />{t("Watch a folder")}</Link></div>
    <p className="muted client-note">{t("Folders MASP reads itself for this client. Every file takes the first matching rule of the folder's scan profile, and the folder must lie inside the storage access below.")}</p>
    {overview.isPending && <p role="status">{t("Loading watched folders…")}</p>}
    {overview.error && <p role="alert" className="error"><ErrorMessage message={overview.error.message || ''} /></p>}
    {overview.data && !folders.length && <p className="muted">{t("No folder is watched for this client.")}</p>}
    {folders.length > 0 && <ul className="client-storage-summary">{folders.map(folder => <li key={folder.id}>
      <strong><Link to={`/storage/locations/${folder.id}`}>{folder.name}</Link></strong>
      <span><code>{locationPath(folder)}</code> {t("· rules of")} {folder.profile.name}{folder.enabled ? '' : t(" · disabled")}
        {folder.counts.light_detected > 0 && t(" · {0} detected", folder.counts.light_detected.toLocaleString(numberLocale()))}</span>
    </li>)}</ul>}
  </section>
}

export default function ClientStorage({ session }: { session: Session }) {
  const route = useParams()
  const workspace = useContext(ClientWorkspace)
  const clientId = Number(workspace?.clientId || route.clientId)
  const [confirmation, setConfirmation] = useState<Change | null>(null)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const access = useQuery({ queryKey: ['client-storage', clientId], queryFn: ({ signal }) => request('/api/ui/v1/service-clients/{client_id}/storage', 'get', {
    params: { client_id: clientId }, signal }), retry: false, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  const save = useMutation({ retry: false, mutationFn: (body: Change) => request('/api/ui/v1/service-clients/{client_id}/storage', 'put', {
    params: { client_id: clientId }, csrf: session.csrf_token, body }),
    onSettled: () => { setConfirmation(null); setNeedsRefresh(true) } })
  useClientPanelGuard('storage', confirmation !== null || save.isPending)
  const busy = access.isFetching || save.isPending || confirmation !== null
  return <section className="page management-page client-page"><ClientNavigation clientId={clientId} />
    <div className="page-heading"><div><p className="eyebrow">{t("STORAGE")}</p><h1>{workspace?.mode === 'route' ? t("Sources & access") : t("Storage")}</h1><p className="muted">{t("Watched folders, and where this client may have MASP read files.")}</p></div>
      <Button variant="secondary" disabled={busy} onClick={async () => { save.reset(); const result = await access.refetch(); if (!result.error) setNeedsRefresh(false) }}>
        <RefreshCw size={14} aria-hidden="true" />{t("Refresh storage access")}</Button></div>
    {workspace?.mode !== 'route' && <WatchedFolders clientId={clientId} />}
    <h2 className="client-storage-access-title">{t("Storage access")}</h2>
    <p className="callout">{t("Where this client may have MASP read files: watched folders, large files it names over the API, and manifests. Backend locations stay deployment-managed. Access is checked when a file is named or read, and again before copying.")}</p>
    {access.isPending && <p role="status">{t("Loading storage access…")}</p>}
    {access.error && <p role="alert" className="error"><ErrorMessage message={access.error.message || ''} /></p>}
    {save.isSuccess && <p role="status" className="callout">{t("Storage access saved. Refresh before editing again.")}</p>}
    {save.error && <p role="alert" className="error"><ErrorMessage message={save.error.message || ''} /> {t("Refresh and reconcile before another save; requests are not automatically retried.")}</p>}
    {needsRefresh && <p>{t("Refresh storage access to load the current policy.")}</p>}
    {!needsRefresh && !access.error && access.data && <>
      <div className="client-section-heading"><h2>{t("Current access")}</h2><span className="client-badge">{access.data.mode === 'custom' ? t("Custom client access") : t("Deployment settings")}</span></div>
      <GrantSummary grants={access.data.grants} backends={access.data.backends} />
      {access.data.managed && <p>{t("Managed compatibility storage access is read-only.")}</p>}
      <StorageForm key={access.dataUpdatedAt} data={access.data} disabled={busy} review={setConfirmation} />
      <p className="muted client-note">{t("Configured here does not prove that an intake worker can reach the backend. Deployment settings can differ between processes.")}</p>
    </>}
    {workspace?.mode === 'route' && <WatchedFolders clientId={clientId} />}
    <Dialog open={confirmation !== null} locked={save.isPending} onOpenChange={open => { if (!open && !save.isPending) setConfirmation(null) }}
      title={t("Update storage access?")} description={confirmation?.mode === 'environment'
        ? t("Return client #{0} to deployment-managed access? The grants below will apply on this server.", clientId)
        : t("Replace all storage grants for client #{0}? Pending deferred work will use the current access policy before copying.", clientId)}>
      <GrantSummary grants={confirmation?.mode === 'environment' ? access.data?.environment_grants || [] : confirmation?.grants || []} backends={access.data?.backends || []} />
      <div className="report-actions"><Button variant="secondary" disabled={save.isPending} onClick={() => setConfirmation(null)}>{t("Cancel")}</Button>
        <Button disabled={save.isPending} onClick={() => { if (confirmation) save.mutate(confirmation) }}>{save.isPending ? t("Saving…") : t("Confirm storage access")}</Button></div>
    </Dialog>
  </section>
}
