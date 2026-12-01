import { t, numberLocale } from '../lib/i18n'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { request, type Session } from '../lib/api'
import { shortAge } from '../lib/utils'
import { STATE_LABELS, locationPath, type LocationSummary } from '../lib/storage'
import { ErrorMessage } from '../components/error-message'
import { HelpDetails } from '../components/help-details'
import { Button } from '../components/ui/button'
import { Timestamp } from '../components/timestamp'

export function cycleProblem(location: LocationSummary): string | null {
  if (!location.enabled) return null
  if (location.last_cycle_invalid) return t("The recorded cycle is unreadable.")
  if (!location.last_cycle) return t("No cycle has run for this location yet.")
  if (location.last_cycle.error) return location.last_cycle.error
  if (location.last_cycle.directory_errors) return t("{0} director{1} could not be read; removals are not recorded until a pass reads everything.", location.last_cycle.directory_errors, location.last_cycle.directory_errors === 1 ? 'y' : 'ies')
  return null
}

export default function Storage({ session }: { session: Session }) {
  const admin = session.user.role === 'admin'
  const view = useQuery({ queryKey: ['storage-overview'], queryFn: ({ signal }) => request('/api/ui/v1/storage/overview', 'get', { signal }),
    retry: false, staleTime: 0, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  const data = view.data, worker = data?.worker

  return <section className="page management-page">
    <div className="page-heading"><div><p className="eyebrow">{t("STORAGE")}</p><h1>{t("Watched folders")}</h1>
      <p className="muted">{t("Folders MASP discovers and checks, with a profile and access scope for each connected system.")}</p></div>
      <div className="report-actions">{admin && <><Link className="button button-secondary" to="/storage/access">{t("Sources &amp; access")}</Link><Link className="button" to="/storage/locations/new">{t("Watch a folder")}</Link></>}
        <Button variant="secondary" disabled={view.isFetching} onClick={() => { void view.refetch() }}>{t("Refresh")}</Button></div></div>
    <p className="callout">{t("Each file follows the rules of its folder's scan profile. Light check and Block are applied here; a file a Scan rule matches waits as")} <strong>{t("Awaiting antivirus scan")}</strong> {t("until antivirus scanning of folders is available. A light check never runs an antivirus engine.")}</p>
    <HelpDetails title={t("How folder scanning works")}>{t("The storage protection worker walks each enabled location in bounded slices, records every file in an inventory, and inspects a file once its size and modification time have stopped changing. Nothing on the share is modified: findings are reported here and sent to SIEM, never quarantined. This page is a point-in-time read and does not refresh itself.")}</HelpDetails>
    {view.isPending && <p role="status">{t("Loading protected locations…")}</p>}
    {view.error && <p role="alert" className="error"><ErrorMessage message={view.error.message || ''} /></p>}
    {!view.error && data && <>
      <article className="submission-card" aria-label={t("Folder scanning worker")}>
        <h2>{t("Worker")}</h2>
        {data.worker_record_invalid && <p className="notice error" role="alert">{t("The recorded worker state is unreadable. Check the storage protection worker log.")}</p>}
        {!worker && !data.worker_record_invalid && <p className="muted">{t("No storage protection worker has reported. Either the storage-protection service is not deployed, or it has never completed a sweep against this database.")}</p>}
        {worker && <>
          {worker.stale && <p className="notice error" role="alert">{t("Last sweep was")} {shortAge(worker.age_seconds)} {t("ago. The worker has stopped or is stuck; locations are not being read.")}</p>}
          {!worker.ok && <p className="notice error" role="alert">{t("The last sweep failed:")} {worker.error || t("no detail recorded")}</p>}
          <dl className="report-metadata">
            <dt>{t("Last sweep")}</dt><dd><Timestamp value={worker.at} /> ({shortAge(worker.age_seconds)} {t("ago)")}</dd>
            <dt>{t("Locations run")}</dt><dd>{worker.locations}</dd>
            <dt>{t("Mounted backends")}</dt><dd>{worker.backends.length ? worker.backends.map(key => <code key={key}>{key} </code>) : t("None")}</dd>
            <dt>{t("Worker")}</dt><dd><code>{worker.worker_id || 'unknown'}</code></dd>
          </dl>
        </>}
      </article>

      {!data.locations.length && <p className="empty">{t("No folder is watched yet.")}{admin ? t(" Choose Watch a folder to select a connected system, source and scan profile.") : ''}</p>}
      {data.locations.length > 0 && <div className="history-table-wrap" role="region" aria-label={t("Watched folders")} tabIndex={0}>
        <table className="history-table compact-table"><thead><tr>
          <th scope="col">{t("Folder")}</th><th scope="col">{t("Detected")}</th><th scope="col">{t("Awaiting antivirus scan")}</th>
          <th scope="col">{t("Light check passed")}</th><th scope="col">{t("Allowed unscanned")}</th><th scope="col">{t("Waiting")}</th><th scope="col">{t("Unreadable")}</th><th scope="col">{t("Last cycle")}</th>
        </tr></thead><tbody>
        {data.locations.map(location => {
          const problem = cycleProblem(location), counts = location.counts
          return <tr key={location.id} className={location.detected_findings || problem ? 'row-alert' : ''}>
            <td className="cell-name"><Link to={`/storage/locations/${location.id}`}>{location.name}</Link>
              <small><code>{locationPath(location)}</code>{location.enabled ? '' : t(" · disabled")}</small>
              <small>{location.client.name} · {location.profile.name}</small></td>
            <td>{counts.light_detected.toLocaleString(numberLocale())}<small>{location.detected_findings.toLocaleString(numberLocale())} {t("finding(s)")}</small></td>
            <td>{counts.full_pending.toLocaleString(numberLocale())}</td>
            <td title={STATE_LABELS.light_passed}>{counts.light_passed.toLocaleString(numberLocale())}</td>
            <td title={STATE_LABELS.allowed}>{(counts.allowed ?? 0).toLocaleString(numberLocale())}</td>
            <td>{(counts.waiting + counts.changed).toLocaleString(numberLocale())}</td>
            <td>{counts.unreadable.toLocaleString(numberLocale())}</td>
            <td>{location.last_cycle ? <small>{shortAge(location.last_cycle.age_seconds)} {t("ago")}{location.last_cycle.ok ? '' : t(" · failed")}</small> : <small>{t("Never")}</small>}
              {problem && <small className="error">{problem}</small>}
              {location.last_completed_pass && <small>{t("Last complete crawl")} <Timestamp value={location.last_completed_pass.finished_at} /></small>}</td>
          </tr>
        })}</tbody></table></div>}
      {data.locations_truncated && <p className="muted">{t("Only the first")} {data.locations.length} {t("locations are shown.")}</p>}
    </>}
  </section>
}
