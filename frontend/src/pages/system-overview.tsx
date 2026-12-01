import { t, numberLocale } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { request } from '../lib/api'
import { Button } from '../components/ui/button'
import { HelpDetails } from '../components/help-details'
import { HealthPanel } from '../components/health-panel'
import { SupportBundleButton } from '../components/support-bundle'
import type { Session } from '../lib/api'
import { Timestamp } from '../components/timestamp'

export default function SystemOverview({ session }: { session: Session }) {
  const [params, setParams] = useSearchParams()
  const after = params.get('after') || ''
  const [showMetrics, setShowMetrics] = useState(Boolean(after))
  const summary = useQuery({ queryKey: ['system-summary'], queryFn: ({ signal }) => request('/api/ui/v1/system/summary', 'get', { signal }),
    retry: false, gcTime: 60000, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  const metrics = useQuery({ queryKey: ['system-engine-metrics', after], enabled: showMetrics,
    queryFn: ({ signal }) => request('/api/ui/v1/system/engine-metrics', 'get', {
      query: new URLSearchParams({ limit: '20', ...(after ? { after } : {}) }), signal }),
    retry: false, gcTime: 60000, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  return <section className="page management-page"><div className="page-heading"><div><p className="eyebrow">{t("SYSTEM")}</p><h1>{t("Health &amp; overview")}</h1>
    <p className="muted">{t("Recorded scan totals, worker liveness and historical result statistics.")}</p></div>
    <div className="heading-actions"><SupportBundleButton session={session} />
      <Button variant="secondary" disabled={summary.isFetching} onClick={() => { void summary.refetch() }}>{t("Refresh overview")}</Button></div></div>
    <HealthPanel />
    <h2 className="overview-section-title">{t("Scan totals")}</h2>
    <p className="callout">{t("Recorded outcomes do not prove complete coverage or a policy allow decision.")}</p>
    <HelpDetails title={t("About these totals")}>{t("Totals include all scan sources and archive children. Counts can be cached for 30 seconds.")}</HelpDetails>
    {summary.isPending && <p role="status">{t("Loading system overview…")}</p>}
    {summary.error && <p role="alert" className="error"><ErrorMessage message={summary.error.message || ''} /></p>}
    {!summary.error && summary.data && <>
      <div className="stats-row dashboard-stats">{(['total', 'queued', 'running', 'finalizing', 'completed', 'failed'] as const).map(key =>
        <div key={key}><span>{key[0].toUpperCase() + key.slice(1)}</span><strong>{summary.data![key].toLocaleString(numberLocale())}</strong></div>)}</div>
      <section className="submission-card"><h2>{t("Worker liveness")}</h2><dl className="report-metadata">
        <dt>{t("Registered nodes")}</dt><dd>{summary.data.registered_nodes}</dd><dt>{t("Online nodes")}</dt><dd>{summary.data.online_nodes}</dd>
        <dt>{t("Online and active")}</dt><dd>{summary.data.active_online_nodes}</dd></dl>
        <p className="muted">{t("Online and active nodes may still lack capacity, matching adapters or eligible pool assignments.")}</p>
        <div className="report-actions"><Link to="/system">{t("Inspect worker nodes")}</Link><Link to="/engines">{t("Check engine health")}</Link><Link to="/system/runtime">{t("Open active queue")}</Link></div></section>
      <p className="muted">{t("Overview generated")} <Timestamp value={summary.data.generated_at} /></p>
    </>}
    <div className="history-heading"><div><h2>{t("Historical engine metrics")}</h2><p className="muted">{t("Statistics by the engine name recorded on retained results.")}</p></div>
      <Button variant="secondary" disabled={metrics.isFetching} onClick={() => { if (showMetrics) { void metrics.refetch() } else setShowMetrics(true) }}>
        {showMetrics ? t("Refresh engine metrics") : t("Load engine metrics")}</Button></div>
    <HelpDetails title={t("How historical metrics are calculated")}>{t("Metrics include retained results across all sources, including historical engine names. A name is not a stable deployment identity: renames split history and reused names can combine it. Latency is recorded engine duration, not end-to-end scan latency. Retries and retention can remove results; pages are not a frozen history. No automatic polling.")}</HelpDetails>
    {showMetrics && metrics.isPending && <p role="status">{t("Loading historical metrics…")}</p>}
    {metrics.error && <p role="alert" className="error"><ErrorMessage message={metrics.error.message || ''} /></p>}
    {showMetrics && !metrics.error && metrics.data && <>
      <div className="history-table-wrap" role="region" aria-label={t("Historical engine metrics")} tabIndex={0}><table className="history-table"><thead><tr>
        <th>{t("Recorded engine name")}</th><th>{t("Total")}</th><th>{t("Completed")}</th><th>{t("Failed")}</th><th>{t("Skipped")}</th><th>{t("Detections")}</th><th>{t("Avg / max duration")}</th><th>{t("Last result")}</th></tr></thead><tbody>
        {metrics.data.items.map(metric => <tr key={metric.first_result_id}><td>{metric.engine_name}{metric.name_truncated && <small>{t("Name truncated")}</small>}</td>
          <td>{metric.total}</td><td>{metric.completed}</td><td>{metric.failed}</td><td>{metric.skipped}</td><td>{metric.detections}</td>
          <td>{metric.avg_duration_ms === null ? t("Unknown") : `${metric.avg_duration_ms.toFixed(1)} ms`} / {metric.max_duration_ms === null ? t("Unknown") : `${metric.max_duration_ms} ms`}</td>
          <td><small><Timestamp value={metric.last_result_at} /></small></td></tr>)}</tbody></table></div>
      {!metrics.data.items.length && <p className="empty">{t("No recorded engine results on this page.")}</p>}
      <p className="muted">{t("Metrics generated")} <Timestamp value={metrics.data.generated_at} />{t("; cached for up to 30 seconds.")}</p>
      {Boolean(after || metrics.data.next_after) && <div className="history-pagination"><Button variant="secondary" disabled={!after || metrics.isFetching} onClick={() => setParams({})}>{t("First engine names")}</Button>
        <Button variant="secondary" disabled={!metrics.data.next_after || metrics.isFetching} onClick={() => setParams({ after: String(metrics.data!.next_after) })}>{t("Next engine names")}</Button></div>}
    </>}
  </section>
}
