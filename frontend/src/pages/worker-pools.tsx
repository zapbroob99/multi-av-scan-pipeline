import { t } from '../lib/i18n'
import { ListSearch, listQuery } from '../components/list-search'
import { ErrorMessage } from '../components/error-message'
import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { request, type Session } from '../lib/api'
import type { components } from '../lib/api.generated'
import { ChevronRight, Layers, Plus, RefreshCw } from 'lucide-react'
import { Button } from '../components/ui/button'
import { Dialog } from '../components/ui/dialog'

type Pool = components['schemas']['PoolSummary']
type Values = components['schemas']['PoolUpdateBody']
type Action = { kind: 'create'; values: Values } | { kind: 'update'; id: number; values: Values } | { kind: 'delete'; id: number; name: string }

function PoolForm({ pool, busy, submit }: { pool?: Pool; busy: boolean; submit: (values: Values) => void }) {
  const [name, setName] = useState(pool?.name || '')
  const [selector, setSelector] = useState(pool?.selector || '')
  const [enabled, setEnabled] = useState(pool?.enabled ?? true)
  function save(event: FormEvent) { event.preventDefault(); submit({ name, selector, enabled }) }
  return <form onSubmit={save} aria-label={pool ? t("Edit pool {0}", pool.id) : t("Create worker pool")}>
    <fieldset disabled={busy || pool?.metadata_incomplete}>
      <label>{t("Pool name")}<input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
      <label>{t("Label selector")}<textarea required maxLength={4096} value={selector} onChange={event => setSelector(event.target.value)} placeholder="site=istanbul,os=windows" /></label>
      {pool && <label>{t("Pool state")}<select value={enabled ? 'enabled' : 'disabled'} onChange={event => setEnabled(event.target.value === 'enabled')}>
        <option value="enabled">{t("Enabled")}</option><option value="disabled">{t("Disabled")}</option></select></label>}
      <Button>{pool ? t("Save pool") : t("Create pool")}</Button>
    </fieldset>
  </form>
}

export default function WorkerPools({ session }: { session: Session }) {
  const client = useQueryClient()
  const [params, setParams] = useSearchParams()
  const after = params.get('after') || ''
  const q = params.get('q') || ''
  const [confirmation, setConfirmation] = useState<Action | null>(null)
  const [receipt, setReceipt] = useState('')
  const [editor, setEditor] = useState<{ pool?: Pool } | null>(null)
  const pools = useQuery({ queryKey: ['system-pools', after, q], queryFn: ({ signal }) => request('/api/ui/v1/system/pools', 'get', {
    query: listQuery(after, q), signal }),
    retry: false, gcTime: 60000, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  const action = useMutation({ retry: false, mutationFn: async (value: Action) => {
    if (value.kind === 'delete') {
      await request('/api/ui/v1/system/pools/{pool_id}', 'delete', { params: { pool_id: value.id }, csrf: session.csrf_token })
      return t("Deleted pool #{0}.", value.id)
    }
    if (value.kind === 'create') {
      const result = await request('/api/ui/v1/system/pools', 'post', { csrf: session.csrf_token,
        body: { name: value.values.name, selector: value.values.selector } })
      return t("Created pool #{0}. Assign engine instances from Engines.", result.id)
    }
    await request('/api/ui/v1/system/pools/{pool_id}', 'put', { params: { pool_id: value.id }, csrf: session.csrf_token, body: value.values })
    return t("Updated pool #{0}.", value.id)
  }, onMutate: async () => { setReceipt(''); await client.cancelQueries({ queryKey: ['system-pools'] }) },
  onSuccess: message => setReceipt(message),
  onSettled: async () => { setConfirmation(null); setEditor(null); await Promise.all([
    client.invalidateQueries({ queryKey: ['system-pools'] }), client.invalidateQueries({ queryKey: ['engines'] }),
  ]) } })
  const busy = pools.isFetching || action.isPending
  return <section className="page management-page"><div className="page-heading"><div><p className="eyebrow">{t("SYSTEM")}</p><h1>{t("Worker groups")}</h1>
    <p className="muted">{t("Route engine instances to workers with matching labels.")}</p></div>
    <div className="heading-actions"><Button variant="secondary" disabled={busy} onClick={() => { void pools.refetch() }}><RefreshCw size={14} aria-hidden="true" />{t("Refresh pools")}</Button>
      <Button disabled={busy} onClick={() => setEditor({})}><Plus size={16} aria-hidden="true" />{t("New pool")}</Button></div></div>
    <p className="callout">{t("Every selector label must match exactly. Worker lifecycle, capacity and advertised adapters also apply. New pools are enabled and have no engine assignments. Disabling a pool stops new claims for its assigned engines; owned work finishes. Remove engine assignments before deleting a pool. A pool does not prove engine health or scan coverage.")}</p>
    <ListSearch label={t("Search worker pools")} placeholder={t("Pool name…")} />
    {receipt && <p className="callout" role="status">{t(receipt)}</p>}
    {action.error && <p className="error" role="alert"><ErrorMessage message={action.error.message || ''} /> {t("The request may have reached the server. Refresh before trying again.")}</p>}
    {pools.isPending && <p role="status">{t("Loading worker pools…")}</p>}
    {pools.error && <p className="error" role="alert"><ErrorMessage message={pools.error.message || ''} /></p>}
    {!pools.error && pools.data && <>
      {pools.data.items.length > 0 && <ul className="entity-list" aria-label={t("Worker pools")}><li className="entity-header" aria-hidden="true"><span /><span>{t("Pool")}</span><span>{t("Label selector")}</span><span>{t("Status")}</span><span /></li>{pools.data.items.map(pool => <li key={pool.id}>
        <button type="button" className="entity-row" disabled={busy} aria-label={t("Manage pool {0}", pool.id)} onClick={() => setEditor({ pool })}>
          <span className={`entity-avatar ${pool.enabled ? '' : 'is-muted'}`} aria-hidden="true"><Layers size={17} /></span>
          <span className="entity-identity"><strong>{pool.name}</strong><small>{t("Pool #")}{pool.id}</small></span>
          <span className="entity-facts"><span title={pool.selector}><code>{pool.selector.length > 60 ? `${pool.selector.slice(0, 60)}…` : pool.selector}</code></span></span>
          <span className="entity-badges">{pool.metadata_incomplete && <span className="tag tag-danger">{t("Metadata invalid")}</span>}
            <span className="tag">{pool.has_assignments ? t("Engines assigned") : t("No engines")}</span>
            <span className={`tag tag-dot ${pool.enabled ? 'tag-positive' : ''}`}>{pool.enabled ? t("Enabled") : t("Disabled")}</span></span>
          <ChevronRight className="entity-chevron" size={16} aria-hidden="true" />
        </button></li>)}</ul>}
      {!pools.data.items.length && <p className="empty">{t("No worker pools on this page.")}</p>}
      {Boolean(after || pools.data.next_after) && <div className="history-pagination"><Button variant="secondary" disabled={!after || busy} onClick={() => setParams({})}>{t("First pools")}</Button>
        <Button variant="secondary" disabled={!pools.data.next_after || busy} onClick={() => setParams({ after: String(pools.data!.next_after) })}>{t("Next pools")}</Button></div>}</>}
    {editor && !confirmation && <Dialog open onOpenChange={open => { if (!open && !action.isPending) setEditor(null) }}
      title={editor.pool ? editor.pool.name : t("New worker pool")}
      description={editor.pool ? t("Pool #{0} · {1}", editor.pool.id, editor.pool.has_assignments ? 'engine assignments present' : 'no engine assignments')
        : t("Use comma-separated key=value labels or a JSON object.")}>
      {editor.pool?.metadata_incomplete && <p role="alert" className="error">{t("Pool metadata is invalid or exceeds the editor limit. Editing is unavailable to prevent saving incomplete routing settings.")}</p>}
      <PoolForm key={editor.pool?.id ?? 'new'} pool={editor.pool} busy={busy} submit={values => setConfirmation(editor.pool
        ? { kind: 'update', id: editor.pool.id, values } : { kind: 'create', values })} />
      {editor.pool && <div className="entity-dialog-section"><h3>{t("Delete")}</h3>
        <p className="muted">{editor.pool.has_assignments ? t("Remove its engine assignments from Engines before deleting this pool.") : t("The server checks engine assignments again before deleting.")}</p>
        <Button variant="destructive" disabled={busy || editor.pool.has_assignments}
          onClick={() => setConfirmation({ kind: 'delete', id: editor.pool!.id, name: editor.pool!.name })}>{t("Delete pool")}</Button></div>}
    </Dialog>}
    <Dialog open={confirmation !== null} onOpenChange={open => { if (!open && !action.isPending) { setConfirmation(null); setEditor(null) } }} title={t("Confirm pool change")}
      description={confirmation?.kind === 'delete' ? t("Delete {0} (#{1})? The server checks engine assignments again.", confirmation.name, confirmation.id)
        : t("{0} {1}? Changes affect subsequent worker claims.", confirmation?.kind === 'create' ? 'Create enabled pool' : 'Update pool', confirmation ? confirmation.values.name : '')}>
      {confirmation && confirmation.kind !== 'delete' && <p className="pool-confirmation">{t("Selector:")} {confirmation.values.selector}<br />{t("State:")} {confirmation.values.enabled ? t("Enabled") : t("Disabled")}</p>}
      <div className="report-actions"><Button variant="secondary" disabled={action.isPending} onClick={() => { setConfirmation(null); setEditor(null) }}>{t("Cancel")}</Button>
        <Button disabled={action.isPending} onClick={() => { if (confirmation) action.mutate(confirmation) }}>{t("Confirm pool change")}</Button></div>
    </Dialog>
  </section>
}
