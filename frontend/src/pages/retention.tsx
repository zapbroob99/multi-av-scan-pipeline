import { t } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { formatTimestamp } from '../lib/utils'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { request, type Session } from '../lib/api'
import type { components } from '../lib/api.generated'
import { Button } from '../components/ui/button'
import { Dialog } from '../components/ui/dialog'
import { Timestamp } from '../components/timestamp'

type RunBody = components['schemas']['RetentionRunBody']

export default function Retention({ session }: { session: Session }) {
  const client = useQueryClient()
  const [params, setParams] = useSearchParams()
  const after = params.get('after') || ''
  const [confirmation, setConfirmation] = useState<RunBody | null>(null)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const preview = useQuery({ queryKey: ['retention-preview', after],
    queryFn: ({ signal }) => request('/api/ui/v1/system/retention', 'get', { signal,
      query: new URLSearchParams(after ? { after } : {}) }),
    retry: false, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  const action = useMutation({ retry: false, mutationFn: (body: RunBody) =>
    request('/api/ui/v1/system/retention/run', 'post', { csrf: session.csrf_token, body }),
    onSettled: () => {
      setConfirmation(null); setNeedsRefresh(true)
      void client.invalidateQueries({ predicate: q => q.queryKey[0] !== 'retention-preview' && q.queryKey[0] !== 'session' })
    } })
  const busy = preview.isFetching || action.isPending || confirmation !== null
  const data = !preview.error && !needsRefresh ? preview.data : undefined
  return <section className="page management-page"><div className="page-heading"><div><p className="eyebrow">{t("SYSTEM")}</p>
    <h1>{t("Retention &amp; cleanup")}</h1><p className="muted">{t("Review expired records before permanently deleting a bounded batch.")}</p></div>
    <Button variant="secondary" disabled={busy} onClick={async () => { action.reset(); const result = await preview.refetch(); if (!result.error) setNeedsRefresh(false) }}>{t("Refresh preview")}</Button></div>
    <p className="callout">{t("Includes all scan sources and archive children. Each run is limited to 20 displayed records or the smaller server batch limit. Active scans, records with children, shared samples and undelivered notifications are protected. Records can become blocked after preview.")}</p>
    {preview.isPending && <p role="status">{t("Loading retention preview…")}</p>}
    {preview.error && <p role="alert" className="error"><ErrorMessage message={preview.error.message || ''} /></p>}
    {action.error && <p role="alert" className="error"><ErrorMessage message={action.error.message || ''} /> {t("Some records may already have been deleted. Refresh and reconcile before any new run; this request will not be replayed.")}</p>}
    {action.data && <div role="status" className="callout"><p>{t("Deleted IDs:")} {action.data.deleted_ids.join(', ') || t("None")}</p>
      <p>{t("Blocked IDs:")} {action.data.blocked_ids.join(', ') || t("None")}</p><p>{t("File cleanup failed for deleted IDs:")} {action.data.cleanup_failed_ids.join(', ') || t("None")}</p></div>}
    {needsRefresh && <p>{t("Refresh the preview before reviewing another batch.")}</p>}
    {data && <>
      <p className="muted">{t("Server policy:")} {data.days} {t("days; batch limit")} {data.batch_size}. {data.cutoff ? t("Candidates created before {0}.", formatTimestamp(data.cutoff)) : t("Retention cleanup is disabled.")}</p>
      {!!data.items.length && <div className="history-table-wrap" role="region" aria-label={t("Retention candidates")} tabIndex={0}>
        <table className="history-table"><thead><tr><th>{t("Scan")}</th><th>{t("Filename")}</th><th>{t("Source")}</th><th>{t("Status")}</th><th>{t("Created")}</th></tr></thead><tbody>
          {data.items.map(item => <tr key={item.scan_id}><td>#{item.scan_id}</td><td>{item.filename}</td><td>{t(item.source)}</td><td>{t(item.status)}</td><td><Timestamp value={item.created_at} /></td></tr>)}
        </tbody></table></div>}
      {!data.items.length && data.cutoff && <p>{t("No expired inactive records on this page.")}</p>}
      <div className="history-pagination">{Boolean(after || data.next_after) && <><Button variant="secondary" disabled={busy || !after} onClick={() => setParams({})}>{t("First candidates")}</Button>
        <Button variant="secondary" disabled={busy || !data.next_after} onClick={() => setParams({ after: String(data.next_after) })}>{t("Next candidates")}</Button></>}
        <Button variant="destructive" disabled={busy || !data.items.length || !data.cutoff} onClick={() => setConfirmation({ days: data.days, batch_size: data.batch_size,
          scans: data.items.map(({ scan_id, attempt, job_revision }) => ({ scan_id, attempt, job_revision })) })}>{t("Review deletion")}</Button></div>
    </>}
    <Dialog open={confirmation !== null} onOpenChange={open => { if (!open && !action.isPending) setConfirmation(null) }}
      title={t("Permanently delete expired records?")} description={t("Delete scan records and stored sample files for IDs {0}. Each record commits separately. Protected or changed records will be blocked.", confirmation?.scans.map(row => row.scan_id).join(', ') || '')}>
      <div className="report-actions"><Button variant="secondary" disabled={action.isPending} onClick={() => setConfirmation(null)}>{t("Cancel")}</Button>
        <Button variant="destructive" disabled={action.isPending} onClick={() => { if (confirmation) action.mutate(confirmation) }}>{action.isPending ? t("Deleting…") : t("Confirm retention deletion")}</Button></div>
    </Dialog>
  </section>
}
