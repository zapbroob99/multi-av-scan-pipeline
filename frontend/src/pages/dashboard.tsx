import { t, numberLocale } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { useEffect, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowDown, ArrowUpRight, RefreshCw, Search, ShieldAlert } from 'lucide-react'
import { request, type ScanPreview, type Session } from '../lib/api'
import { RISK_LABELS, RiskBadge, isAlertRisk } from '../components/risk-badge'
import { SelectAllCheckbox } from '../components/select-all'
import { Button } from '../components/ui/button'
import { Dialog } from '../components/ui/dialog'
import { Timestamp } from '../components/timestamp'
import { DateRangeFields } from '../components/date-range-fields'
import { withDateWindow } from '../lib/utils'

export function historyPollInterval(before: string) { return before ? false : 20000 }

const ACTIVE = ['queued', 'running', 'finalizing']

export default function Dashboard({ session }: { session: Session }) {
  const client = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [receipt, setReceipt] = useState('')
  const q = params.get('q') || '', status = params.get('status') || 'all', risk = params.get('risk') || 'all'
  const detection = params.get('detection') || 'all'
  const before = params.get('before') || ''
  const from = params.get('from') || '', to = params.get('to') || ''
  const query = withDateWindow(new URLSearchParams({ q, status, risk, detection, limit: '20', ...(before ? { before } : {}),
    ...(from ? { from } : {}), ...(to ? { to } : {}) })).toString()
  const summary = useQuery({ queryKey: ['dashboard', 'summary'],
    queryFn: ({ signal }) => request('/api/ui/v1/dashboard/summary', 'get', { signal }),
    refetchInterval: 30000, refetchIntervalInBackground: false })
  const scans = useQuery({ queryKey: ['dashboard', 'scans', query],
    queryFn: ({ signal }) => request('/api/ui/v1/dashboard/scans', 'get', { query: new URLSearchParams(query), signal }),
    refetchInterval: historyPollInterval(before), refetchIntervalInBackground: false, gcTime: 60000 })
  useEffect(() => { setSelectedIds(new Set()); setReceipt(''); setConfirmDelete(false) }, [query])
  const selected = scans.data?.items.filter(scan => selectedIds.has(scan.id)) ?? []
  const deletion = useMutation({ retry: false, mutationFn: () => request('/api/ui/v1/scans', 'delete', {
      csrf: session.csrf_token, body: { scans: selected.map(scan => ({ scan_id: scan.id,
        attempt: scan.attempt_count, job_revision: scan.job_revision })) },
    }),
    onMutate: async () => { await client.cancelQueries({ queryKey: ['dashboard'] }) },
    onSuccess: result => {
      const parts = [t("Deleted {0} of {1} selected scans.", result.deleted_ids.length, result.requested_count)]
      if (result.blocked_ids.length) parts.push(t("{0} changed or protected scans were not deleted.", result.blocked_ids.length))
      if (result.cleanup_failed_ids.length) parts.push(t("Storage cleanup was not confirmed for scan IDs {0}; ask an administrator to check.", result.cleanup_failed_ids.join(', ')))
      setReceipt(parts.join(' ')); setSelectedIds(new Set())
    },
    onSettled: async () => {
      setConfirmDelete(false)
      await Promise.all([client.invalidateQueries({ queryKey: ['dashboard'] }),
        client.invalidateQueries({ queryKey: ['batch-overview'] }), client.invalidateQueries({ queryKey: ['archive-children'] })])
    },
  })
  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget), next = new URLSearchParams()
    for (const key of ['q', 'status', 'risk', 'detection', 'from', 'to']) {
      const value = String(form.get(key) || '').trim()
      if (value && value !== 'all') next.set(key, value)
    }
    setParams(next)
  }
  function latest() { const next = new URLSearchParams(params); next.delete('before'); setParams(next) }
  function toggle(scanId: number) {
    setSelectedIds(current => { const next = new Set(current); if (next.has(scanId)) next.delete(scanId); else next.add(scanId); return next })
  }
  const isBusy = scans.isFetching || summary.isFetching || deletion.isPending
  return <section className="page dashboard-page">
    <div className="page-heading"><div><p className="eyebrow">{t("MANUAL SCAN ACTIVITY")}</p><h1>{t("Manual scans")}</h1>
      <p className="muted">{t("Recent submissions, processing state and recorded risk.")}</p></div>
      <Link className="button button-primary" to="/scans/new"><ArrowUpRight size={16} />{t("Submit sample")}</Link></div>
    {summary.error && <p role="alert" className="error">{t("Summary unavailable:")} <ErrorMessage message={summary.error.message || ''} /></p>}
    <div className="stats-row dashboard-stats" aria-label={t("Manual scan summary")}>
      <div><span>{t("Samples")}</span><strong>{summary.data?.total.toLocaleString(numberLocale()) ?? '—'}</strong></div>
      <div><span>{t("Active scans")}</span><strong>{summary.data?.active.toLocaleString(numberLocale()) ?? '—'}</strong></div>
      <div><span>{t("High risk")}</span><strong>{summary.data?.high_risk.toLocaleString(numberLocale()) ?? '—'}</strong></div>
      <div><span>{t("Enabled engines")}</span><strong>{summary.data?.enabled_engines.toLocaleString(numberLocale()) ?? '—'}</strong></div>
    </div>
    <div className="history-heading"><div><h2>{t("Scan history")}</h2><p className="muted">{t("Manual submissions only; archive children and API/ICAP scans are excluded.")}</p></div><div className="report-actions">
      {session.user.role === 'admin' && <Button variant="destructive" disabled={isBusy || selected.length === 0}
        onClick={() => setConfirmDelete(true)}>{t("Delete selected (")}{selected.length})</Button>}
      <Button variant="secondary" disabled={isBusy} onClick={() => { void scans.refetch(); void summary.refetch() }}>
        <RefreshCw size={14} />{isBusy ? t("Refreshing…") : t("Refresh")}</Button></div></div>
    {receipt && <p role="status" className="callout">{t(receipt)}</p>}
    {deletion.error && <p role="alert" className="error"><ErrorMessage message={deletion.error.message || ''} /> {t("The request may have partially completed. Refresh history before trying again.")}</p>}
    <form key={params.toString()} className="history-filters" onSubmit={filter} aria-label={t("Scan filters")}>
      <label className="search"><Search size={16} /><input name="q" aria-label={t("Search scans")} maxLength={200}
        defaultValue={q} placeholder={t("Filename, hash or case…")} /></label>
      <label>{t("Status")}<select name="status" defaultValue={status}>
        {['all', 'active', 'queued', 'running', 'finalizing', 'completed', 'partial', 'failed'].map(value =>
          <option key={value} value={value}>{value === 'all' ? t("All statuses") : t(value)}</option>)}
      </select></label>
      <label>{t("Recorded risk")}<select name="risk" defaultValue={risk}>
        {['all', 'pending', 'info', 'metadata_only', 'low', 'medium', 'high', 'critical'].map(value =>
          <option key={value} value={value}>{value === 'all' ? t("All risk levels") : RISK_LABELS[value] || value}</option>)}
      </select></label>
      <label>{t("Engine detections")}<select name="detection" defaultValue={detection}>
        <option value="all">{t("Any result")}</option>
        <option value="detected">{t("An engine reported a detection")}</option>
        <option value="undetected">{t("Finished, no engine reported a detection")}</option>
      </select></label>
      <DateRangeFields params={params} idPrefix="dashboard" />
      <Button variant="secondary">{t("Apply filters")}</Button>
      <Button type="button" variant="secondary" onClick={() => setParams({})}>{t("Reset")}</Button>
    </form>
    {scans.data && scans.data.items.some(scan => !ACTIVE.includes(scan.status) && isAlertRisk(scan.risk_level)) && <p role="alert" className="alert-banner">
      <ShieldAlert size={18} aria-hidden="true" />
      <span><strong>{t("{0} scans on this page recorded high or critical risk.", scans.data.items.filter(scan => !ACTIVE.includes(scan.status) && isAlertRisk(scan.risk_level)).length)}</strong>{' '} {t("Open each report for the engine detections and the policy decision.")}</span></p>}
    <p className="callout">{t("Risk is not a clean verdict. A completed scan may have missing engines. Open a report for detection coverage and the policy decision.")}</p>
    {scans.error && <p role="alert" className="error">{t("History unavailable:")} <ErrorMessage message={scans.error.message || ''} /> {t("Use Refresh to retry.")}</p>}
    {scans.isPending ? <div role="status" className="skeleton">{t("Loading scan history…")}</div> : scans.data && <>
      {scans.data.items.length === 0 ? <div className="empty"><h2>{t("No scans found")}</h2><p>{t("Change the filters or return to the latest submissions.")}</p></div> :
        <div className="history-table-wrap" tabIndex={0} role="region" aria-label={t("Scan history table")}><table className="history-table">
          <thead><tr>{session.user.role === 'admin' && <th scope="col" className="selection-column">
            <SelectAllCheckbox selectable={scans.data.items.filter(scan => !ACTIVE.includes(scan.status)).map(scan => scan.id).slice(0, 20)}
              selected={[...selectedIds]} disabled={deletion.isPending} onChange={ids => setSelectedIds(new Set(ids))} /></th>}<th scope="col" className="sample-column">{t("Sample")}</th><th scope="col">{t("Status")}</th><th scope="col">{t("Recorded risk")}</th><th scope="col">{t("Submitted")}</th></tr></thead>
          <tbody>{scans.data.items.map(scan => <tr key={scan.id} className={!ACTIVE.includes(scan.status) && isAlertRisk(scan.risk_level) ? 'row-alert' : ''}>
            {session.user.role === 'admin' && <td className="selection-column"><input type="checkbox" aria-label={t("Select scan {0}", scan.id)} checked={selectedIds.has(scan.id)}
              disabled={ACTIVE.includes(scan.status) || deletion.isPending} onChange={() => toggle(scan.id)} /></td>}
            <td className="sample-column"><Link className="sample-link" to={`/scans/${scan.id}`}>{scan.filename}</Link>
              <small className="sample-hash" title={scan.sha256}>{scan.sha256}</small>
              <small>#{scan.id} · {(scan.size_bytes / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB{scan.case_name ? ` · ${scan.case_name}` : ''}</small></td>
            <td><span className={`health-pill ${scan.status === 'failed' ? 'health-failed' : ''}`}>{t(scan.status)}</span></td>
            <td><RiskBadge level={scan.risk_level} score={scan.risk_score} pending={ACTIVE.includes(scan.status)} failed={scan.status === 'failed'} unavailable={scan.unavailable_engines} /></td>
            <td><Timestamp value={scan.created_at} /></td>
          </tr>)}</tbody></table></div>}
      <div className="history-pagination"><p className="muted">{scans.data.items.length} {t("shown · Newest submission ID first")}{before ? t(" · History page (auto-refresh paused)") : ''}</p>
        {Boolean(before || scans.data.next_before) && <div>{before && <Button variant="secondary" onClick={latest}>{t("Latest scans")}</Button>}
          <Button variant="secondary" disabled={!scans.data.next_before || scans.isFetching} onClick={() => {
            const next = new URLSearchParams(params); next.set('before', String(scans.data!.next_before)); setParams(next)
          }}>{t("Older scans")}<ArrowDown size={14} /></Button></div>}</div>
    </>}
    <Dialog open={confirmDelete} onOpenChange={open => { if (!deletion.isPending) setConfirmDelete(open) }} title={t("Delete selected scans?")}
      description={t("{0} visible scans will be checked again before deletion. Active, changed, shared, parent and notification-protected scans remain. This action cannot be undone.", selected.length)}>
      <div className="report-actions"><Button variant="secondary" disabled={deletion.isPending} onClick={() => setConfirmDelete(false)}>{t("Cancel")}</Button>
        <Button variant="destructive" disabled={deletion.isPending || selected.length === 0} onClick={() => deletion.mutate()}>{deletion.isPending ? t("Deleting…") : t("Confirm deletion")}</Button></div>
    </Dialog>
    <p className="muted history-footnote">{t("Summary covers all manual history. Refresh: 30 seconds; server cache: up to 30 seconds.")} {summary.data && <> {t("Updated")} <Timestamp value={summary.data.generated_at} />.</>} {t("Enabled does not mean healthy.")}</p>
  </section>
}
