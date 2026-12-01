import { t, numberLocale } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { request, type BatchPage, type BatchScan } from '../lib/api'
import { Button } from '../components/ui/button'
import { RiskBadge } from '../components/risk-badge'
import { Timestamp } from '../components/timestamp'

const active = (status: string) => ['queued', 'running', 'finalizing'].includes(status)

export function batchPollInterval(afterId: string, page?: BatchPage) {
  return !afterId && page && (active(page.status) || page.items.some(item => active(item.status))) ? 3000 : false
}



function riskText(scan: BatchScan) {
  return <RiskBadge level={scan.risk_level} score={scan.risk_score} pending={active(scan.status)} failed={scan.status === 'failed'} />
}

export default function BatchOverview({ automation = false }: { automation?: boolean }) {
  const { batchId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const afterId = params.get('after_id') || ''
  const afterCreated = params.get('after_created') || ''
  const query = new URLSearchParams({ limit: '20',
    ...(afterId ? { after_id: afterId } : {}), ...(afterCreated ? { after_created: afterCreated } : {}) })
  const valid = /^\d+$/.test(batchId) && Number.isSafeInteger(Number(batchId)) && Number(batchId) > 0
  const batch = useQuery({ queryKey: ['batch-overview', automation, batchId, query.toString()], enabled: valid,
    queryFn: ({ signal }) => request(automation ? '/api/ui/v1/api-ledger/batches/{batch_id}' : '/api/ui/v1/batches/{batch_id}', 'get', {
      params: { batch_id: Number(batchId) }, query, signal,
    }), retry: false, refetchInterval: query => batchPollInterval(afterId, query.state.data),
    refetchIntervalInBackground: false, refetchOnWindowFocus: !afterId,
    refetchOnMount: 'always', gcTime: 60000 })
  const page = batch.error ? undefined : batch.data
  function firstPage() { const next = new URLSearchParams(params); next.delete('after_id'); next.delete('after_created'); setParams(next) }
  if (!valid) return <section className="page"><h1>{t("Invalid batch ID")}</h1><Link to={automation ? "/api-ledger" : "/dashboard"}>{automation ? t("Integration scans") : t("Manual scans")}</Link></section>
  return <section className="page"><div className="page-heading"><div><p className="eyebrow">{automation ? t("AUTOMATION") : t("MANUAL")} {t("ARCHIVE BATCH #")}{batchId}</p>
    <h1>{t("Batch overview")}</h1><p className="muted report-filename">{page?.filename || t("Batch #{0}", batchId)}{page?.filename_truncated ? '…' : ''}</p></div>
    <div className="report-actions"><Link className="button button-secondary" to={automation ? "/api-ledger" : "/dashboard"}>{automation ? t("Integration scans") : t("Manual scans")}</Link>
      <Button variant="secondary" disabled={batch.isFetching} onClick={() => { void batch.refetch() }}>{t("Refresh batch")}</Button></div></div>
    <p className="callout">{t("This page lists registered")} {automation ? t("automation scans matching the batch source and client") : t("manual scans")}{t(". Recorded counts and risk may lag active workers and do not prove clean coverage or complete extraction. Open each report for the backend policy decision and required-engine coverage.")}</p>
    {automation && <p><Link to={`/api-ledger/batches/${batchId}/status-json`}>{t("Batch status JSON")}</Link> ? <Link to={`/api-ledger/batches/${batchId}/result-json`}>{t("Batch result JSON")}</Link></p>}
    {batch.isPending && <p className="skeleton" role="status">{t("Loading batch…")}</p>}
    {batch.error ? <section className="error" role="alert"><p><ErrorMessage message={batch.error.message || ''} /></p>
      {afterId && <Button variant="secondary" onClick={firstPage}>{t("Return to first page")}</Button>}</section> : page && <>
      <div className="stats-row dashboard-stats" aria-label={t("Recorded batch counts")}>
        <div><span>{t("Registered")}</span><strong>{page.counts.total.toLocaleString(numberLocale())}</strong></div>
        <div><span>{t("Active")}</span><strong>{(page.counts.queued + page.counts.running).toLocaleString(numberLocale())}</strong></div>
        <div><span>{t("Completed")}</span><strong>{page.counts.completed.toLocaleString(numberLocale())}</strong></div>
        <div><span>{t("High risk")}</span><strong>{page.counts.malicious.toLocaleString(numberLocale())}</strong></div>
      </div>
      <p className="muted archive-context">{t("Batch:")} {t(page.status)} {t("· Mode:")} {page.archive_mode} {t("· Recorded")} <Timestamp value={page.updated_at} /> {t("· Failed:")} {page.counts.failed} {t("· Skipped:")} {page.counts.skipped}</p>
      {page.items.length === 0 ? <section className="empty"><h2>{t("No registered scans on this page")}</h2>
        <p>{t("The batch may be empty, the cursor may be beyond its last item, or extraction may not have registered children.")}</p></section> :
        <div className="history-table-wrap" tabIndex={0} role="region" aria-label={t("Batch scans")}><table className="history-table">
          <thead><tr><th scope="col">{t("Registered sample")}</th><th scope="col">{t("Role")}</th><th scope="col">{t("Status")}</th><th scope="col">{t("Recorded risk")}</th><th scope="col">{t("Submitted")}</th></tr></thead>
          <tbody>{page.items.map(scan => <tr key={scan.id}><td><Link className="sample-link" to={`${automation ? '/api-ledger' : ''}/scans/${scan.id}`}>{scan.path}{scan.path_truncated ? '…' : ''}</Link>
            <small>{t("Scan #")}{scan.id} · {scan.size_bytes.toLocaleString(numberLocale())} {t("bytes")}{scan.parent_scan_id ? t(" · Parent #{0}", scan.parent_scan_id) : ''}</small></td>
            <td>{scan.role}</td><td><span className={`health-pill ${['failed', 'skipped'].includes(scan.status) ? 'health-failed' : ''}`}>{t(scan.status)}</span></td>
            <td>{riskText(scan)}</td>
            <td><Timestamp value={scan.created_at} /></td></tr>)}</tbody></table></div>}
      <div className="history-pagination"><p className="muted">{page.items.length} {t("shown · Registration time/ID order")}{afterId ? t(" · Historical page: auto-refresh paused") : ''}</p>
        {Boolean(afterId || page.next_after_id) && <div>{afterId && <Button variant="secondary" onClick={firstPage}>{t("First page")}</Button>}
          <Button variant="secondary" disabled={!page.next_after_id || !page.next_after_created || batch.isFetching} onClick={() => {
            const next = new URLSearchParams(params); next.set('after_id', String(page.next_after_id)); next.set('after_created', String(page.next_after_created)); setParams(next)
          }}>{t("Next page")}</Button></div>}</div>
    </>}
  </section>
}
