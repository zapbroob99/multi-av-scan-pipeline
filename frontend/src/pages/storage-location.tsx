import { t, numberLocale } from '../lib/i18n'
import { Fragment, type FormEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { request, type Session } from '../lib/api'
import { formatTimestamp, shortAge } from '../lib/utils'
import { STATE_LABELS, STATE_ORDER, formatBytes, locationPath, type LocationDetail } from '../lib/storage'
import { ErrorMessage } from '../components/error-message'
import { BackLink } from '../components/section-tabs'
import { Button } from '../components/ui/button'
import { cycleProblem } from './storage'
import { Timestamp } from '../components/timestamp'

/** A folder's own settings; what happens to each file is its profile's rules. */
function SettingsSummary({ detail }: { detail: LocationDetail }) {
  const settings = detail.policy
  return <dl className="report-metadata">
    <dt>{t("Rules")}</dt><dd>{t("Each file takes the first rule of the profile")} <Link to={`/policies/profiles/${detail.client.id}`}>{detail.profile.name}</Link> {t("it matches. Light check and Block are applied here; a file a Scan rule matches waits for antivirus scanning of folders.")}</dd>
    <dt>{t("Ignored names")}</dt><dd>{settings.ignore_patterns?.length ? settings.ignore_patterns.map(item => <code key={item}>{item} </code>) : t("None")}</dd>
    <dt>{t("Timing")}</dt><dd>{t("Settles after")} {settings.stability_seconds} {t("s; crawled every")} {settings.crawl_interval_seconds} s,
      {' '}{settings.crawl_entries_per_cycle?.toLocaleString(numberLocale())} {t("entries and")} {settings.inspections_per_cycle?.toLocaleString(numberLocale())} {t("inspections per cycle")}</dd>
  </dl>
}

export default function StorageLocation({ session }: { session: Session }) {
  const locationId = Number(useParams().locationId)
  const [params, setParams] = useSearchParams()
  const valid = Number.isInteger(locationId) && locationId > 0
  const detail = useQuery({ queryKey: ['storage-location', locationId], enabled: valid,
    queryFn: ({ signal }) => request('/api/ui/v1/storage/locations/{location_id}', 'get', { params: { location_id: locationId }, signal }),
    retry: false, staleTime: 0, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  const query = new URLSearchParams(params)
  query.set('limit', '25')
  const objects = useQuery({ queryKey: ['storage-objects', locationId, query.toString()], enabled: valid,
    queryFn: ({ signal }) => request('/api/ui/v1/storage/locations/{location_id}/objects', 'get', { params: { location_id: locationId }, query, signal }),
    retry: false, staleTime: 0, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget), next = new URLSearchParams()
    for (const key of ['q', 'state']) {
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
  if (!valid) return <section className="empty"><h1>{t("Location not found")}</h1></section>
  const data = detail.data
  const problem = data ? cycleProblem(data) : null

  return <section className="page management-page">
    <div className="page-heading"><div><p className="eyebrow">{t("FOLDER SCANNING")}</p><h1>{data?.name ?? t("Location #{0}", locationId)}</h1>
      {data && <p className="muted"><code>{locationPath(data)}</code> · {data.client.name} {t("· profile")} {data.profile.name}{data.enabled ? '' : t(" · disabled")}</p>}</div>
      <div className="report-actions"><BackLink to="/storage" label={t("Folders")} />
        {session.user.role === 'admin' && data && <Link className="button button-secondary" to={`/storage/locations/${locationId}/edit`}>{t("Edit folder")}</Link>}
        <Link className="button button-secondary" to={`/storage/findings?location_id=${locationId}`}>{t("Findings")}</Link>
        <Button variant="secondary" disabled={detail.isFetching || objects.isFetching}
          onClick={() => { void detail.refetch(); void objects.refetch() }}>{t("Refresh")}</Button></div></div>
    {detail.isPending && <p role="status">{t("Loading location…")}</p>}
    {detail.error && <p role="alert" className="error"><ErrorMessage message={detail.error.message || ''} /></p>}
    {data && <>
      {!data.enabled && <p className="notice">{t("This folder is disabled. Its inventory and findings are kept; nothing is crawled or inspected.")}</p>}
      {problem && <p className="notice error" role="alert">{problem}</p>}
      {data.policy_invalid && <p className="notice error" role="alert">{t("The stored folder settings could not be read. The worker skips this folder until an administrator saves valid settings; the values below are defaults, not the stored settings.")}</p>}
      <article className="submission-card" aria-label={t("Coverage")}>
        <h2>{t("Coverage")}</h2>
        <dl className="report-metadata">
          {STATE_ORDER.map(state => <Fragment key={state}><dt>{STATE_LABELS[state]}</dt>
            <dd>{(data.counts[state] ?? 0).toLocaleString(numberLocale())}</dd></Fragment>)}
          <dt>{t("Detected findings")}</dt><dd>{data.detected_findings.toLocaleString(numberLocale())}</dd>
          <dt>{t("Last cycle")}</dt><dd>{data.last_cycle ? t("{0} ({1} ago): ", formatTimestamp(data.last_cycle.at), shortAge(data.last_cycle.age_seconds))
            + t("{0} entries read, {1} inspected, ", data.last_cycle.crawled.toLocaleString(numberLocale()), data.last_cycle.inspected.toLocaleString(numberLocale()))
            + t("{0} new finding(s)", data.last_cycle.findings.toLocaleString(numberLocale())) : t("Never")}</dd>
          <dt>{t("Current crawl")}</dt><dd>{data.current_pass ? t("Started {0}; ", formatTimestamp(data.current_pass.started_at))
            + t("{0} files seen so far", data.current_pass.objects_seen.toLocaleString(numberLocale())) : t("None running")}</dd>
          <dt>{t("Last complete crawl")}</dt><dd>{data.last_completed_pass ? `${formatTimestamp(data.last_completed_pass.finished_at)}: `
            + t("{0} files, {1} new, ", data.last_completed_pass.objects_seen.toLocaleString(numberLocale()), data.last_completed_pass.objects_new.toLocaleString(numberLocale()))
            + t("{0} changed, {1} removed", data.last_completed_pass.objects_changed.toLocaleString(numberLocale()), data.last_completed_pass.objects_removed.toLocaleString(numberLocale()))
            : t("No crawl has read the whole location yet")}</dd>
        </dl>
        <p className="muted">{t("Counts cover the whole inventory. \"")}{STATE_LABELS.light_passed}{t("\" means the rule's light checks found nothing; it is not a clean antivirus result.")}</p>
      </article>
      <article className="submission-card" aria-label={t("Rules and settings")}>
        <h2>{t("Rules and settings")} <small className="muted">{t("settings revision")} {data.policy_revision}</small></h2>
        <SettingsSummary detail={data} />
        <p className="muted">{t("A rule or settings change applies to files inspected afterwards. Files already inspected are judged again only when they change.")}</p>
      </article>
    </>}

    <form key={params.toString()} onSubmit={filter} className="submission-card" aria-label={t("File filters")}><fieldset className="history-filters">
      <label>{t("Path contains")}<input name="q" maxLength={200} defaultValue={params.get('q') || ''} /></label>
      <label>{t("State")}<select name="state" defaultValue={params.get('state') || 'all'}>
        <option value="all">{t("all")}</option>{STATE_ORDER.map(state => <option key={state} value={state}>{STATE_LABELS[state]}</option>)}</select></label>
      <Button type="submit" disabled={objects.isFetching}>{t("Apply filters")}</Button>
      <Button type="button" variant="secondary" onClick={() => setParams({})}>{t("Reset filters")}</Button>
    </fieldset><p className="muted">{t("Newest files first.")} <code>%</code> {t("and")} <code>_</code> {t("match themselves.")}</p></form>
    {objects.isPending && <p role="status">{t("Loading files…")}</p>}
    {objects.error && <p role="alert" className="error"><ErrorMessage message={objects.error.message || ''} /></p>}
    {objects.data && <>
      {!objects.data.items.length && <p className="empty">{t("No files match these filters.")}</p>}
      {objects.data.items.length > 0 && <div className="history-table-wrap" role="region" aria-label={t("Files")} tabIndex={0}>
        <table className="history-table compact-table"><thead><tr>
          <th scope="col">{t("File")}</th><th scope="col">{t("State")}</th><th scope="col">{t("Content")}</th><th scope="col">{t("Size")}</th><th scope="col">{t("Changed")}</th>
        </tr></thead><tbody>
        {objects.data.items.map(item => <tr key={item.id} className={item.state === 'light_detected' ? 'row-alert' : ''}>
          <td className="cell-name" title={item.object_id}><code>{item.object_id}</code>
            {item.sha256 && <small className="hash-value">{item.sha256}</small>}</td>
          <td>{STATE_LABELS[item.state]}{item.finding_count > 0 && <small>{item.finding_count} {t("finding(s)")}</small>}
            {item.last_error && <small className="error">{item.last_error}</small>}</td>
          <td><small>{item.detected_type || 'unrecognized'}</small><small>{item.families.join(', ')}</small>
            {item.hash_list_kind && <small>hash {item.hash_list_kind}{t("listed")}</small>}</td>
          <td><small>{formatBytes(item.size_bytes)}</small></td>
          <td><small><Timestamp value={item.last_changed_at} /></small>
            {item.processed_at && <small>{t("inspected")} <Timestamp value={item.processed_at} /></small>}</td>
        </tr>)}</tbody></table></div>}
      {Boolean(params.get('before') || objects.data.next_before) && <div className="history-pagination">
        <Button variant="secondary" disabled={objects.isFetching || !params.get('before')} onClick={() => paginate()}>{t("Newest files")}</Button>
        <Button variant="secondary" disabled={objects.isFetching || !objects.data.next_before} onClick={() => paginate(objects.data!.next_before!)}>{t("Older files")}</Button></div>}
    </>}
  </section>
}
