import { t, numberLocale } from '../lib/i18n'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { request, type Session } from '../lib/api'
import type { components } from '../lib/api.generated'
import { formatTimestamp } from '../lib/utils'
import { formatBytes } from '../lib/storage'
import { Button } from '../components/ui/button'
import { Dialog } from '../components/ui/dialog'
import { ErrorMessage } from '../components/error-message'
import { HelpDetails } from '../components/help-details'
import { age } from './intake'
import { Timestamp } from '../components/timestamp'

type Gateway = components['schemas']['IcapGateway']
type IcapRoute = components['schemas']['Route']

function IcapServices({ session }: { session: Session }) {
  const routes = useQuery({ queryKey: ['icap-services'], queryFn: ({ signal }) => request('/api/ui/v1/icap/services', 'get', { signal }), retry: false, gcTime: 0 })
  const [draft, setDraft] = useState<IcapRoute[] | null>(null)
  const [service, setService] = useState('')
  const [clientKey, setClientKey] = useState('')
  const [sourceIps, setSourceIps] = useState('')
  const [saving, setSaving] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [message, setMessage] = useState('')
  const current = draft ?? routes.data?.routes ?? []
  async function refresh() {
    const result = await routes.refetch()
    if (result.data && !result.error) { setDraft(null); setUncertain(false); setMessage('') }
  }
  async function save(next: IcapRoute[]) {
    if (!routes.data || saving || uncertain) return
    setSaving(true); setMessage('')
    try {
      const result = await request('/api/ui/v1/icap/services', 'put', {
        csrf: session.csrf_token, body: { revision: routes.data.revision, routes: next },
      })
      setDraft(result.routes)
      await routes.refetch()
      setService(''); setClientKey(''); setSourceIps('')
      setMessage(t("ICAP services saved. The gateway reads them on the next request."))
    } catch (error) {
      setUncertain(true)
      setMessage(error instanceof Error ? error.message : t("Save outcome is uncertain. Refresh before editing."))
    } finally { setSaving(false) }
  }
  function add() {
    const candidate = { service: service.trim().toLowerCase(), client_key: clientKey.trim().toLowerCase(),
      allowed_ips: sourceIps.split(',').map(value => value.trim()).filter(Boolean) }
    if (!candidate.service || !candidate.client_key || !candidate.allowed_ips.length || current.some(row => row.service === candidate.service)) return
    setDraft([...current, candidate])
  }
  return <article className="submission-card" aria-label={t("ICAP services")}>
    <div className="delivery-card-heading"><h2>{t("ICAP services on this port")}</h2><Button variant="secondary" disabled={saving} onClick={() => { void refresh() }}>{t("Refresh")}</Button></div>
    <p className="muted">{t("Each service path routes to a connected system and its default scan profile. The existing deployment service keeps its current address. Add the source IP that the gateway observes.")}</p>
    {routes.error && <p role="alert"><ErrorMessage message={routes.error.message} /></p>}
    {message && <p role={uncertain ? 'alert' : 'status'}>{t(message)}</p>}
    {routes.data && <>
      <ul>{current.map(row => <li key={row.service}><code>/{row.service}</code> → <code>{row.client_key}</code> · {row.allowed_ips.join(', ')}{' '}
        <Button variant="secondary" disabled={saving || uncertain} onClick={() => setDraft(current.filter(item => item.service !== row.service))}>{t("Remove")}</Button></li>)}</ul>
      <div className="form-rows">
        <label>{t("Service name")}<input value={service} onChange={event => setService(event.target.value)} placeholder="drive" disabled={saving || uncertain} /></label>
        <label>{t("Client key")}<input value={clientKey} onChange={event => setClientKey(event.target.value)} placeholder="drive-test" disabled={saving || uncertain} /></label>
        <label>{t("Allowed source IPs")}<input value={sourceIps} onChange={event => setSourceIps(event.target.value)} placeholder="10.20.30.50,10.20.30.51" disabled={saving || uncertain} /></label>
      </div>
      <div className="report-actions"><Button variant="secondary" disabled={saving || uncertain || current.length >= 20} onClick={add}>{t("Add service")}</Button>
        <Button disabled={saving || uncertain || draft === null} onClick={() => { void save(current) }}>{saving ? t("Saving…") : t("Save services")}</Button></div>
    </>}
  </article>
}

const EVENT_LABEL: Record<string, string> = {
  rejected: t("Refused source"), blocked: t("Blocked upload"), fail_action: t("Fail-closed answer"), error: t("Scan error"), bad_request: t("Malformed request"),
  policy_rejected: t("Rejected by profile policy"),
}
const COUNTER_LABEL: [string, string][] = [['requests', t("Requests")], ['allowed', t("Allowed")], ['blocked', t("Blocked")],
  ['fail_actions', t("Fail-closed")], ['errors', t("Errors")], ['policy_rejected', t("Rejected by policy")], ['connections_rejected', t("Refused connections")]]

function ClientBinding({ gateway }: { gateway: Gateway }) {
  const name = gateway.client_name || gateway.client_key
  const label = <>{name} <small><code>{gateway.client_key}</code></small></>
  if (gateway.binding === 'unresolved') return <>{t("Nothing:")} <code>{gateway.client_key}</code> {t("does not resolve")}</>
  return gateway.client_id ? <Link to={`/service-clients/${gateway.client_id}/setup`}>{label}</Link> : label
}

function BindingNotice({ gateway }: { gateway: Gateway }) {
  const setting = 'MASP_ICAP_SERVICE_CLIENT_KEY'
  if (gateway.binding === 'unresolved') return <p className="notice error" role="alert">{gateway.binding_detail} {t("Every request through this gateway fails, so")} {gateway.fail_closed ? t("every upload is blocked") : t("uploads pass unscanned")}{t(". Enable the client and its profile, or set")} <code>{setting}</code> {t("to an enabled client&apos;s key and restart the icap container.")}</p>
  if (gateway.binding === 'legacy_default') return <p className="notice">{t("The deployment service")} <code>/{gateway.service_name}</code> {t("uses the compatibility client")} {t("Default integration client")}{t(". Add a named ICAP service below to route another integration through this port with its own scan profile.")}</p>
  return null
}

/** Settings the gateway applies on its own; a gateway older than these fields reports none of them. */
function gatewayRules(gateway: Gateway) {
  if (gateway.block_archives == null && gateway.max_bytes == null && gateway.wait_seconds == null) return t("Not reported by this gateway version")
  const archives = gateway.block_archives == null ? t("archives unknown") : gateway.block_archives ? t("refuses archives unless a profile checks them") : t("scans archives as one file")
  const size = gateway.max_bytes == null ? t("size limit unknown") : gateway.max_bytes ? t("size limit {0}", formatBytes(gateway.max_bytes)) : t("no size limit")
  const wait = gateway.wait_seconds == null ? t("wait unknown") : t("waits up to {0} s", gateway.wait_seconds)
  return `${archives[0].toUpperCase()}${archives.slice(1)} · ${size} · ${wait}`
}

function GatewayCard({ gateway }: { gateway: Gateway }) {
  return <article className="submission-card" aria-label={t("ICAP gateway {0}", gateway.client_key)}>
    <div className="delivery-card-heading"><h2>{t("ICAP gateway ·")} {gateway.client_name || gateway.client_key}</h2>
      <span className={`tag tag-dot ${gateway.stale ? 'tag-danger' : 'tag-positive'}`}>{gateway.stale ? t("Not reporting") : t("Reporting")}</span></div>
    {gateway.stale && <p className="notice error" role="alert">{t("No report for")} {age(gateway.age_seconds)}{t(". A stopped fail-closed gateway blocks every upload; check the icap container.")}</p>}
    <BindingNotice gateway={gateway} />
    <dl className="report-metadata">
      <dt>{t("Files scans under")}</dt><dd><ClientBinding gateway={gateway} /></dd>
      <dt>{t("Service")}</dt><dd><code>{gateway.service_name}</code> {t("on port")} {gateway.port}</dd>
      <dt>{t("Policy")}</dt><dd>{gateway.fail_closed ? t("Fail-closed") : t("Fail-open")}{gateway.block_on_review ? t(", review blocks") : ''} {t("· allowlist")} {gateway.allowlist_entries || t("empty (firewall only)")}</dd>
      <dt>{t("Gateway rules")}</dt><dd>{gatewayRules(gateway)}</dd>
      <dt>{t("Running since")}</dt><dd><Timestamp value={gateway.started_at} /></dd>
      <dt>{t("Last request")}</dt><dd>{gateway.last_request_at ? formatTimestamp(gateway.last_request_at) : t("None since start")}</dd>
    </dl>
    <div className="stats-row delivery-counters">{COUNTER_LABEL.map(([key, label]) =>
      <div key={key}><span>{t(label)}</span><strong>{(gateway.counters[key] ?? 0).toLocaleString(numberLocale())}</strong></div>)}</div>
    <h3 className="delivery-subtitle">{t("Recent events")}</h3>
    {!gateway.events.length ? <p className="muted">{t("Nothing notable since the gateway started. Allowed uploads are only counted.")}</p> :
      <div className="history-table-wrap" role="region" aria-label={t("Recent ICAP events for {0}", gateway.client_key)} tabIndex={0}><table className="history-table compact-table">
        <thead><tr><th scope="col">{t("When")}</th><th scope="col">{t("Event")}</th><th scope="col">{t("Detail")}</th></tr></thead>
        <tbody>{gateway.events.map((event, index) => <tr key={`${event.at}-${index}`} className={event.kind === 'blocked' || event.kind === 'policy_rejected' ? '' : 'row-alert'}>
          <td><small><Timestamp value={event.at} /></small></td><td>{EVENT_LABEL[event.kind] ?? event.kind}</td>
          <td className="hash-value">{event.detail}{event.peer && <small>{t("Source")} {event.peer}</small>}
            {event.scan_id && <small><Link to={`/api-ledger/scans/${event.scan_id}`}>{t("Scan #")}{event.scan_id}</Link></small>}</td>
        </tr>)}</tbody></table></div>}
  </article>
}

export default function Delivery({ session, section = 'all', embedded = false }: { session: Session; section?: 'gateways' | 'notifications' | 'all'; embedded?: boolean }) {
  const client = useQueryClient()
  const [confirm, setConfirm] = useState(false)
  const [receipt, setReceipt] = useState('')
  const view = useQuery({ queryKey: ['delivery'], queryFn: ({ signal }) => request('/api/ui/v1/system/delivery', 'get', { signal }),
    retry: false, gcTime: 0, refetchInterval: 30000, refetchIntervalInBackground: false, refetchOnWindowFocus: false })
  const retry = useMutation({ retry: false, mutationFn: () => request('/api/ui/v1/system/notifications/retry', 'post', { csrf: session.csrf_token }),
    onMutate: () => setReceipt(''),
    onSuccess: result => setReceipt(t("{0} notification(s) will be attempted on the next delivery cycle.", result.rescheduled)),
    onSettled: async () => { setConfirm(false); await client.invalidateQueries({ queryKey: ['delivery'] }); await client.invalidateQueries({ queryKey: ['system-health'] }) } })
  const data = view.data, notes = data?.notifications
  return <section className={embedded ? 'settings-workspace-section' : 'page management-page'}>
    <div className="page-heading"><div>{embedded ? <h2>{t("Delivery status")}</h2> : <h1>{section === 'gateways' ? t("ICAP gateways") : section === 'notifications' ? t("Notification delivery") : t("ICAP and SIEM")}</h1>}
      <p className="muted">{section === 'gateways' ? t("Incoming ICAP connections, client bindings and gateway events.") : section === 'notifications' ? t("Outbound SIEM events, delivery outcomes and retry controls.") : t("Upload gateways and outbound detection notifications.")}</p></div>
      <Button variant="secondary" disabled={view.isFetching} onClick={() => { void view.refetch() }}>{t("Refresh")}</Button></div>
    <HelpDetails title={t("Where this information comes from")}>{section !== 'notifications' && <>{t("Each ICAP gateway reports every 30 seconds; a gateway that stops reporting is shown as unavailable. Counters restart with the gateway.")} </>}
      {section !== 'gateways' && <>{t("The notification worker delivers queued scan events to the configured SIEM webhook and retries failures with increasing delays. Folder findings use a separate delivery queue; the status below does not include that queue.")}</>}</HelpDetails>
    {view.isPending && <p role="status">{t("Loading delivery state…")}</p>}
    {view.error && <p role="alert" className="error"><ErrorMessage message={view.error.message || ''} /></p>}
    {receipt && <p role="status" className="callout">{t(receipt)}</p>}
    {retry.error && <p role="alert" className="error"><ErrorMessage message={retry.error.message || ''} /></p>}
    {data && notes && <>
      {section !== 'notifications' && !data.gateways.length && <article className="submission-card"><h2>{t("ICAP gateway")}</h2>
        <p className="muted">{t("No ICAP gateway has reported. Gateways report from this release on; an older gateway, or one that cannot reach the database, does not appear here.")}</p></article>}
      {section !== 'notifications' && data.gateways.map(gateway => <GatewayCard key={gateway.key} gateway={gateway} />)}
      {section !== 'notifications' && <IcapServices session={session} />}

      {section !== 'gateways' && <article className="submission-card" aria-label={t("SIEM notifications")}>
        <div className="delivery-card-heading"><h2>{t("SIEM notifications")}</h2>
          <Button variant="secondary" disabled={!notes.retrying || retry.isPending} onClick={() => setConfirm(true)}>{t("Retry failed now")}</Button></div>
        <dl className="report-metadata">
          <dt>{t("Waiting")}</dt><dd>{notes.pending}{notes.retrying ? t(" ({0} failed at least once)", notes.retrying) : ''}{notes.delivering ? t(" · {0} being sent", notes.delivering) : ''}</dd>
          <dt>{t("Oldest waiting")}</dt><dd>{notes.oldest_pending_at ? formatTimestamp(notes.oldest_pending_at) : t("Nothing waiting")}</dd>
          <dt>{t("Delivered")}</dt><dd>{notes.delivered.toLocaleString(numberLocale())}{notes.last_delivered_at ? t(" · last {0}", formatTimestamp(notes.last_delivered_at)) : ''}</dd>
        </dl>
        {notes.failures.length > 0 && <div className="history-table-wrap" role="region" aria-label={t("Failed notifications")} tabIndex={0}><table className="history-table compact-table">
          <thead><tr><th scope="col">{t("Scan")}</th><th scope="col">{t("Client")}</th><th scope="col">{t("Last error")}</th><th scope="col">{t("Next attempt")}</th></tr></thead>
          <tbody>{notes.failures.map(row => <tr key={row.id} className="row-alert">
            <td><Link to={`/api-ledger/scans/${row.scan_job_id}`}>{t("Scan #")}{row.scan_job_id}</Link><small>{row.event_type}</small></td>
            <td className="cell-name">{row.client_name || t("Unknown client")}</td>
            <td className="hash-value">{row.last_error || t("No error recorded")}<small>{row.attempt_count} {t("attempt(s)")}</small></td>
            <td><small><Timestamp value={row.next_attempt_at} /></small></td>
          </tr>)}</tbody></table></div>}
        {!notes.pending && !notes.delivered && <p className="muted">{t("No notification has been produced. Detections on deferred and API scans create them.")}</p>}
        {notes.pending > 0 && !notes.delivered && !notes.retrying && !notes.delivering && <p className="muted">{t("No delivery has been attempted yet. Detections queue notifications whether or not SIEM delivery is deployed; enable the notifications profile with a SIEM webhook, or ignore this if SIEM is not used.")}</p>}
      </article>}
    </>}
    <Dialog open={confirm} onOpenChange={open => { if (!retry.isPending) setConfirm(open) }} title={t("Retry failed notifications now?")}
      description={t("Failed notifications waiting in backoff are attempted on the next delivery cycle. Delivered notifications are not sent again.")}>
      <div className="dialog-actions"><Button variant="secondary" disabled={retry.isPending} onClick={() => setConfirm(false)}>{t("Cancel")}</Button>
        <Button disabled={retry.isPending} onClick={() => retry.mutate()}>{retry.isPending ? t("Scheduling…") : t("Retry now")}</Button></div>
    </Dialog>
  </section>
}
