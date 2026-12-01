import { t } from '../lib/i18n'
import { ListSearch, listQuery } from '../components/list-search'
import { ErrorMessage } from '../components/error-message'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { request, type Session } from '../lib/api'
import type { components } from '../lib/api.generated'
import { ChevronRight, Server } from 'lucide-react'
import { heartbeatLabel } from '../lib/utils'
import { HelpDetails } from '../components/help-details'
import { Button } from '../components/ui/button'
import { Dialog } from '../components/ui/dialog'

type Worker = components['schemas']['WorkerSummary']
type Lifecycle = components['schemas']['WorkerLifecycleBody']['lifecycle_state']
type Action = { kind: 'lifecycle'; node_id: string; lifecycle_state: Lifecycle } | { kind: 'revoke'; node_id: string }

const LIFECYCLE_TAG: Record<string, string> = { active: 'tag-positive', draining: 'tag-warning', disabled: 'tag-danger' }

function WorkerRow({ worker, busy, open }: { worker: Worker; busy: boolean; open: (worker: Worker) => void }) {
  const running = worker.active_scan_id !== null
  return <li><button type="button" className="entity-row" disabled={busy} aria-label={t("Manage worker {0}", worker.node_id)} onClick={() => open(worker)}>
    <span className={`entity-avatar ${worker.online ? 'is-positive' : 'is-muted'}`} aria-hidden="true"><Server size={17} /></span>
    <span className="entity-identity"><strong>{worker.display_name}</strong><small>{worker.node_id} · {worker.hostname} / {worker.platform}</small></span>
    <span className="entity-facts"><span>{heartbeatLabel(worker.last_heartbeat_at, worker.age_seconds)}</span>
      <span>{t("Capacity")} {worker.capacity}</span>
      <span>{running ? t("Scanning #{0}", worker.active_scan_id) : worker.runtime_state}</span>
      <span>{worker.engine_keys.length} {t("adapter")}{worker.engine_keys.length === 1 ? '' : 's'}</span></span>
    <span className="entity-badges">{worker.metadata_incomplete && <span className="tag tag-danger">{t("Metadata invalid")}</span>}
      <span className={`tag ${LIFECYCLE_TAG[worker.lifecycle_state] || ''}`}>{worker.lifecycle_state}</span>
      <span className={`tag tag-dot ${worker.online ? 'tag-positive' : ''}`}>{worker.online ? t("Online") : t("Offline")}</span></span>
    <ChevronRight className="entity-chevron" size={16} aria-hidden="true" />
  </button></li>
}

function WorkerDialog({ worker, busy, close, confirm }: { worker: Worker; busy: boolean; close: () => void; confirm: (action: Action) => void }) {
  const [lifecycle, setLifecycle] = useState<Lifecycle | ''>('')
  return <Dialog open onOpenChange={open => { if (!open) close() }} title={worker.display_name}
    description={t("{0} · {1} · lifecycle {2}", worker.node_id, worker.online ? 'Online' : 'Offline', worker.lifecycle_state)}>
    <dl className="report-metadata entity-dialog-facts"><dt>{t("Host / platform")}</dt><dd>{worker.hostname} / {worker.platform}</dd>
      <dt>{t("Agent version")}</dt><dd>{worker.agent_version}</dd>
      <dt>{t("Configured capacity")}</dt><dd>{worker.capacity}</dd>
      <dt>{t("Last reported runtime")}</dt><dd>{worker.runtime_state}</dd>
      <dt>{t("Last reported scan")}</dt><dd>{worker.active_scan_id === null ? t("None") : <a href={`/scans/${worker.active_scan_id}`}>{t("Scan #")}{worker.active_scan_id}</a>}</dd>
      <dt>{t("Heartbeat")}</dt><dd>{heartbeatLabel(worker.last_heartbeat_at, worker.age_seconds)}</dd>
      <dt>{t("Advertised adapters")}</dt><dd>{worker.engine_keys.join(', ') || t("None recorded")}</dd>
      <dt>{t("Labels")}</dt><dd>{Object.entries(worker.labels).map(([key, value]) => `${key}=${value}`).join(', ') || t("None recorded")}</dd></dl>
    {worker.metadata_incomplete && <p role="alert" className="error">{t("Labels or adapter metadata are invalid or exceed the display limit. Check the worker configuration.")}</p>}
    <div className="entity-dialog-section"><h3>{t("Lifecycle")}</h3><div className="entity-inline-controls">
      <label>{t("Lifecycle for")} {worker.node_id}<select value={lifecycle} disabled={busy} onChange={event => setLifecycle(event.target.value as Lifecycle | '')}>
        <option value="">{t("Choose a new lifecycle")}</option>
        {(['active', 'draining', 'disabled'] as const).map(state => <option key={state} value={state}>{t(state)}</option>)}
      </select></label>
      <Button disabled={busy || !lifecycle || lifecycle === worker.lifecycle_state}
        onClick={() => { if (lifecycle) confirm({ kind: 'lifecycle', node_id: worker.node_id, lifecycle_state: lifecycle }) }}>{t("Apply lifecycle")}</Button></div></div>
    <div className="entity-dialog-section"><h3>{t("Agent access")}</h3>
      <p className="muted">{t("Revoking signs the node out of the Control API; it must enroll again.")}</p>
      <Button variant="destructive" disabled={busy} onClick={() => confirm({ kind: 'revoke', node_id: worker.node_id })}>{t("Revoke agent credentials")}</Button></div>
  </Dialog>
}

export default function System({ session }: { session: Session }) {
  const client = useQueryClient()
  const [params, setParams] = useSearchParams()
  const after = params.get('after') || ''
  const q = params.get('q') || ''
  const targetNode = params.get('node') || ''
  const openedTarget = useRef<string | null>(null)
  const [confirmation, setConfirmation] = useState<Action | null>(null)
  const [selected, setSelected] = useState<Worker | null>(null)
  const [receipt, setReceipt] = useState('')
  const workers = useQuery({ queryKey: ['system-workers', after, q],
    queryFn: ({ signal }) => request('/api/ui/v1/system/workers', 'get', {
      query: listQuery(after, q), signal }),
    retry: false, gcTime: 60000, refetchOnMount: 'always', refetchOnWindowFocus: false,
    refetchInterval: confirmation ? false : 30000, refetchIntervalInBackground: false })
  // Runtime links carry that list's cursor so the target stays in a bounded read.
  useEffect(() => {
    if (!targetNode) { openedTarget.current = null; return }
    if (!workers.data || workers.error || openedTarget.current === targetNode) return
    const worker = workers.data.items.find(item => item.node_id === targetNode)
    if (worker) { setSelected(worker); openedTarget.current = targetNode }
  }, [targetNode, workers.data, workers.error])
  function closeWorker() {
    setSelected(null)
    if (targetNode) { const next = new URLSearchParams(params); next.delete('node'); setParams(next, { replace: true }) }
  }
  const action = useMutation({ retry: false, mutationFn: async (value: Action) => {
    if (value.kind === 'lifecycle') {
      await request('/api/ui/v1/system/workers/lifecycle', 'post', { csrf: session.csrf_token,
        body: { node_id: value.node_id, lifecycle_state: value.lifecycle_state } })
      return t("Lifecycle for {0} changed to {1}.", value.node_id, value.lifecycle_state)
    }
    const result = await request('/api/ui/v1/system/workers/credentials/revoke', 'post', {
      csrf: session.csrf_token, body: { node_id: value.node_id } })
    return t("Revoked {0} agent credential(s) for {1}. Control API access requires enrollment again.", result.revoked_count, value.node_id)
  }, onMutate: async () => {
    setReceipt('')
    await client.cancelQueries({ queryKey: ['system-workers'] })
  }, onSuccess: message => setReceipt(message), onSettled: async () => {
    setConfirmation(null); closeWorker()
    await Promise.all([client.invalidateQueries({ queryKey: ['system-workers'] }), client.invalidateQueries({ queryKey: ['engines'] })])
  } })
  const busy = workers.isFetching || action.isPending
  return <section className="page"><div className="page-heading"><div><p className="eyebrow">{t("SYSTEM")}</p><h1>{t("Managed worker nodes")}</h1>
    <p className="muted">{t("Worker identity, heartbeat and lifecycle controls.")}</p></div>
    <Button variant="secondary" disabled={busy} onClick={() => { void workers.refetch() }}>{t("Refresh workers")}</Button></div>
    <HelpDetails title={t("How worker status and lifecycle work")}>{t("Heartbeat indicates liveness, not engine health. Active nodes may claim work when capacity and pool rules permit. Draining and disabled nodes finish owned work but do not claim new jobs. Last reported runtime is not a complete list of node activity.")}</HelpDetails>
    {receipt && <p role="status" className="callout">{t(receipt)}</p>}
    {action.error && <p role="alert" className="error"><ErrorMessage message={action.error.message || ''} /> {t("The request may have reached the server. Refresh before trying again.")}</p>}
    <ListSearch label={t("Search workers")} placeholder={t("Node ID, name or hostname…")} />
    {workers.isPending && <p role="status">{t("Loading worker nodes…")}</p>}
    {workers.error && <p role="alert" className="error"><ErrorMessage message={workers.error.message || ''} /></p>}
    {!workers.error && workers.data && <>
      <p className="muted">{workers.data.items.length} {t("shown. A heartbeat expires after")} {workers.data.stale_after_seconds} {t("seconds. Refreshes every 30 seconds.")}</p>
      {targetNode && !workers.data.items.some(worker => worker.node_id === targetNode) && <p role="status" className="callout">{t("The linked worker is no longer on this page. Refresh workers or return to the first page.")}</p>}
      {workers.data.items.length === 0 && <p className="empty">{t("No worker nodes on this page.")}</p>}
      {workers.data.items.length > 0 && <ul className="entity-list" aria-label={t("Worker nodes")}><li className="entity-header" aria-hidden="true"><span /><span>{t("Worker node")}</span><span>{t("Heartbeat and capacity")}</span><span>{t("State")}</span><span /></li>{workers.data.items.map(worker =>
        <WorkerRow key={`${worker.node_id}-${worker.lifecycle_state}`} worker={worker} busy={busy} open={setSelected} />)}</ul>}
      {(after || workers.data.next_after) && <div className="history-pagination"><Button variant="secondary" disabled={!after || busy} onClick={() => setParams({})}>{t("First workers")}</Button>
        <Button variant="secondary" disabled={!workers.data.next_after || busy} onClick={() => setParams({ after: workers.data!.next_after! })}>{t("Next workers")}</Button></div>}
    </>}
    {selected && !confirmation && <WorkerDialog key={selected.node_id} worker={selected} busy={busy} close={closeWorker}
      confirm={action => setConfirmation(action)} />}
    <Dialog open={confirmation !== null} onOpenChange={open => { if (!open && !action.isPending) { setConfirmation(null); closeWorker() } }}
      title={confirmation?.kind === 'revoke' ? t("Revoke agent credentials?") : t("Change worker lifecycle?")}
      description={confirmation?.kind === 'revoke'
        ? t("Revoke all current agent credentials for {0}. Running Control API work loses authorization. The node must enroll again.", confirmation.node_id)
        : t("Set {0} to {1}. Active allows new claims; draining or disabled stops new claims while owned work finishes.", confirmation?.node_id, confirmation?.kind === 'lifecycle' ? confirmation.lifecycle_state : '')}>
      <div className="report-actions"><Button variant="secondary" disabled={action.isPending} onClick={() => { setConfirmation(null); closeWorker() }}>{t("Cancel")}</Button>
        <Button disabled={action.isPending} onClick={() => { if (confirmation) action.mutate(confirmation) }}>{action.isPending ? t("Saving…") : t("Confirm worker action")}</Button></div>
    </Dialog>
  </section>
}
