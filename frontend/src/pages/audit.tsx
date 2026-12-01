import { t } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { request } from '../lib/api'
import { Button } from '../components/ui/button'
import { Timestamp } from '../components/timestamp'
import { DateRangeFields } from '../components/date-range-fields'
import { withDateWindow } from '../lib/utils'

const OUTCOMES = ['all', 'success', 'failure', 'denied'] as const
const OUTCOME_TAG: Record<string, string> = { success: 'tag-positive', failure: 'tag-warning', denied: 'tag-danger' }

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .map(key => [key, sortKeys((value as Record<string, unknown>)[key])]))
  return value
}

/** Legacy parity: complete JSON details are indented with sorted keys. A
 * truncated or non-JSON value is shown exactly as recorded, never repaired. */
export function prettyDetails(details: string, truncated: boolean) {
  if (truncated) return details
  try { return JSON.stringify(sortKeys(JSON.parse(details)), null, 2) } catch { return details }
}

export default function Audit() {
  const [params, setParams] = useSearchParams()
  const query = withDateWindow(params)
  query.set('limit', '20')
  const events = useQuery({ queryKey: ['audit', query.toString()],
    queryFn: ({ signal }) => request('/api/ui/v1/audit', 'get', { query, signal }),
    retry: false, staleTime: 0, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget), next = new URLSearchParams()
    for (const key of ['q', 'outcome', 'from', 'to']) {
      const value = String(form.get(key) || '').trim()
      if (value && value !== 'all') next.set(key, value)
    }
    setParams(next)
  }
  function paginate(before?: number) {
    const next = new URLSearchParams(params)
    if (before) next.set('before', String(before)); else next.delete('before')
    setParams(next)
  }
  return <section className="page management-page"><div className="page-heading"><div><p className="eyebrow">{t("ACCESS &amp; AUDIT")}</p>
    <h1>{t("Audit trail")}</h1><p className="muted">{t("Authentication, administrative changes and destructive actions.")}</p></div>
    <Button variant="secondary" disabled={events.isFetching} onClick={() => { void events.refetch() }}>{t("Refresh audit trail")}</Button></div>
    <p className="callout">{t("This is not an HTTP access log: routine navigation, scan submission, polling, report reads and health checks are excluded. Events are appended after the handled operation and are best effort, so an absent record does not prove an action did not happen. The trail cannot be edited or deleted from this console. Source IP is the direct socket peer, not a forwarded client address.")}</p>
    <form key={params.toString()} onSubmit={filter} className="submission-card" aria-label={t("Audit filters")}><fieldset className="history-filters">
      <label>{t("Actor, action, target or request ID")}<input name="q" maxLength={200} defaultValue={params.get('q') || ''} /></label>
      <label>{t("Outcome")}<select name="outcome" defaultValue={params.get('outcome') || 'all'}>
        {OUTCOMES.map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label>
      <DateRangeFields params={params} idPrefix="audit" />
      <Button type="submit" disabled={events.isFetching}>{t("Apply filters")}</Button>
      <Button type="button" variant="secondary" onClick={() => setParams({})}>{t("Reset filters")}</Button>
    </fieldset><p className="muted">{t("Search matches the text exactly;")} <code>%</code> {t("and")} <code>_</code> {t("are literal characters, not wildcards.")}</p></form>
    {events.isPending && <p role="status">{t("Loading audit events…")}</p>}
    {events.error && <p role="alert" className="error"><ErrorMessage message={events.error.message || ''} /></p>}
    {!events.error && events.data && <>
      {!events.data.items.length && <p className="empty">{t("No audit events match these filters.")}</p>}
      {events.data.items.length > 0 && <div className="history-table-wrap" role="region" aria-label={t("Audit events")} tabIndex={0}>
        <table className="history-table compact-table audit-table"><thead><tr>
          <th scope="col">{t("When")}</th><th scope="col">{t("Action")}</th><th scope="col">{t("Outcome")}</th><th scope="col">{t("Actor")}</th>
          <th scope="col">{t("Target")}</th><th scope="col">{t("Source")}</th><th scope="col">{t("Details")}</th></tr></thead><tbody>
        {events.data.items.map(event => <tr key={event.id} className={event.outcome === 'success' ? '' : 'row-alert'}>
          <td><small title={event.created_at}><Timestamp value={event.created_at} /></small><small>#{event.id}</small></td>
          <td><code>{event.action}</code></td>
          <td><span className={`tag ${OUTCOME_TAG[event.outcome] || ''}`}>{event.outcome}</span></td>
          <td className="cell-name" title={event.actor_name || event.actor_id || t("Anonymous")}>{event.actor_name || event.actor_id || t("Anonymous")}
            <small>{event.actor_type}{event.actor_id ? ` #${event.actor_id}` : ''}</small></td>
          <td>{event.target_type}{event.target_id ? <small>#{event.target_id}</small> : null}</td>
          <td><small>{event.source_ip || t("IP not recorded")}</small><small title={event.request_id}>{event.request_id}</small></td>
          <td><details><summary>{t("Show details")}</summary>
            <div className="technical-panel"><pre tabIndex={0} aria-label={t("Audit event {0} details text", event.id)}>{prettyDetails(event.details, event.details_truncated)}</pre></div>
            {event.details_truncated && <p className="muted">{t("Details truncated for display.")}</p>}
          </details></td>
        </tr>)}</tbody></table></div>}
      {Boolean(params.get('before') || events.data.next_before) && <div className="history-pagination"><Button variant="secondary" disabled={events.isFetching || !params.get('before')} onClick={() => paginate()}>{t("Newest events")}</Button>
        <Button variant="secondary" disabled={events.isFetching || !events.data.next_before} onClick={() => paginate(events.data!.next_before!)}>{t("Older events")}</Button></div>}
      <p className="muted">{t("Pages are bounded and no total is calculated. Newer events can arrive while you page through older ones.")}</p>
    </>}
  </section>
}
