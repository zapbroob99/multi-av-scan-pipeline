import { t, numberLocale } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import type { FormEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { request, type ArchivePage } from '../lib/api'
import { Button } from '../components/ui/button'
import { RiskBadge } from '../components/risk-badge'

const active = (status: string) => ['queued', 'running', 'finalizing'].includes(status)
export function archivePollInterval(after: string, page?: ArchivePage) {
  return !after && page && (active(page.parent_status) || page.items.some(item => active(item.status))) ? 3000 : false
}

export default function ArchiveChildren({ automation = false }: { automation?: boolean }) {
  const scope = automation ? '/api-ledger' : ''
  const { scanId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const after = params.get('after') || '', q = params.get('q') || '', status = params.get('status') || 'all'
  const query = new URLSearchParams({ limit: '20', q, status,
    ...(after ? { after, attempt: params.get('attempt') || '' } : {}) }).toString()
  const valid = /^\d+$/.test(scanId) && Number.isSafeInteger(Number(scanId)) && Number(scanId) > 0
  const children = useQuery({ queryKey: ['archive-children', automation, scanId, query], enabled: valid,
    queryFn: ({ signal }) => request(automation ? '/api/ui/v1/api-ledger/scans/{scan_id}/children' : '/api/ui/v1/scans/{scan_id}/children', 'get', { params: { scan_id: Number(scanId) }, query: new URLSearchParams(query), signal }), retry: false,
    refetchInterval: query => archivePollInterval(after, query.state.data), refetchIntervalInBackground: false,
    refetchOnWindowFocus: !after, refetchOnMount: 'always', gcTime: 60000 })
  const page = children.error ? undefined : children.data
  function firstPage() { const next = new URLSearchParams(params); next.delete('after'); next.delete('attempt'); setParams(next) }
  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget), next = new URLSearchParams()
    for (const key of ['q', 'status']) {
      const value = String(data.get(key) || '').trim()
      if (value && value !== 'all') next.set(key, value)
    }
    setParams(next)
  }
  if (!valid) return <section className="page"><h1>{t("Invalid scan ID")}</h1><Link to={automation ? "/api-ledger" : "/dashboard"}>{automation ? t("Integration scans") : t("Manual scans")}</Link></section>
  return <section className="page"><div className="page-heading"><div><p className="eyebrow">{t("REGISTERED CHILD SCANS")}</p>
    <h1>{t("Archive contents")}</h1><p className="muted report-filename">{page?.parent_filename || t("Scan #{0}", scanId)}</p></div>
    <div className="report-actions"><Link className="button button-secondary" to={`${scope}/scans/${scanId}`}>{t("Parent report")}</Link>
      <Button variant="secondary" disabled={children.isFetching} onClick={() => { void children.refetch() }}>{t("Refresh contents")}</Button></div></div>
    <p className="callout">{t("Only direct, registered child scans are shown, not a complete archive inventory. Empty or completed rows do not prove clean/full coverage. Reading this page never extracts or executes files.")}</p>
    <form key={`${scanId}-${params.toString()}`} className="history-filters" onSubmit={filter} aria-label={t("Archive filters")}>
      <label className="search"><input name="q" aria-label={t("Search archive paths")} defaultValue={q} maxLength={200} placeholder={t("Path or filename…")} /></label>
      <label>{t("Status")}<select name="status" defaultValue={status}>{['all', 'active', 'queued', 'running', 'finalizing', 'completed', 'partial', 'failed', 'skipped'].map(value =>
        <option key={value} value={value}>{value === 'all' ? t("All statuses") : value}</option>)}</select></label>
      <Button variant="secondary">{t("Apply filters")}</Button><Button variant="secondary" type="button" onClick={() => setParams({})}>{t("Reset")}</Button>
    </form>
    {children.isPending && <p className="skeleton" role="status">{t("Loading child scans…")}</p>}
    {children.error ? <section className="error" role="alert"><p><ErrorMessage message={children.error.message || ''} /></p>
      <Button variant="secondary" onClick={firstPage}>{t("Return to first page")}</Button></section> : page && <>
      <p className="muted archive-context">{t("Parent:")} {page.parent_status} {t("· Attempt")} {page.attempt_count} {t("· Mode:")} {page.archive_mode || t("Unknown")}.
        {' '}{t("Retries may retain previously registered children; this is not a fresh-extraction guarantee.")}</p>
      {page.items.length === 0 ? <section className="empty"><h2>{t("No registered children on this page")}</h2>
        <p>{t("Filters may exclude records. Lazy extraction may not have run, may have been skipped or may have failed. Check the parent report.")}</p></section> :
        <div className="history-table-wrap" tabIndex={0} role="region" aria-label={t("Archive child scans")}><table className="history-table">
          <thead><tr><th scope="col">{t("Archive path")}</th><th scope="col">{t("Status")}</th><th scope="col">{t("Recorded risk")}</th><th scope="col">{t("Navigation")}</th></tr></thead>
          <tbody>{page.items.map(child => <tr key={child.id}><td><Link className="sample-link" to={`${scope}/scans/${child.id}`}>{child.path}{child.path_truncated ? '…' : ''}</Link>
            <small>{t("Scan #")}{child.id} · {child.size_bytes.toLocaleString(numberLocale())} {t("bytes")}{child.path_truncated ? t(" · Path preview truncated") : ''}</small></td>
            <td><span className={`health-pill ${['failed', 'skipped'].includes(child.status) ? 'health-failed' : ''}`}>{t(child.status)}</span></td>
            <td><RiskBadge level={child.risk_level} score={child.risk_score} pending={active(child.status)} failed={child.status === 'failed'} /></td>
            <td>{child.has_children ? <Link to={`${scope}/scans/${child.id}/children`}>{t("Browse children of #")}{child.id}</Link> : <Link to={`${scope}/scans/${child.id}`}>{t("Open report #")}{child.id}</Link>}</td>
          </tr>)}</tbody></table></div>}
      <div className="history-pagination"><p className="muted">{page.items.length} {t("shown · Registration ID order")}{after ? t(" · Historical page: auto-refresh paused") : ''}</p>
        {Boolean(after || page.next_after) && <div>{after && <Button variant="secondary" onClick={firstPage}>{t("First page")}</Button>}
          <Button variant="secondary" disabled={!page.next_after || children.isFetching} onClick={() => {
            const next = new URLSearchParams(params); next.set('after', String(page.next_after)); next.set('attempt', String(page.attempt_count)); setParams(next)
          }}>{t("Next page")}</Button></div>}</div>
      <p className="callout">{page.parent_scan_id && <><Link to={`${scope}/scans/${page.parent_scan_id}/children`}>{t("Up one level")}</Link> · </>}
        {page.batch_id && <><Link to={`${scope}/batches/${page.batch_id}`}>{t("Batch overview")}</Link> · </>}
        <Link to={`${scope}/scans/${scanId}`}>{t("Report")}</Link></p>
    </>}
  </section>
}
