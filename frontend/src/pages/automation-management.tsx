import { t } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { request, type Session } from '../lib/api'
import { Button } from '../components/ui/button'
import { Dialog } from '../components/ui/dialog'
import { AutomationExports } from '../components/automation-exports'

export default function AutomationManagement({ session }: { session: Session }) {
  const scanId = Number(useParams().scanId)
  const [confirm, setConfirm] = useState(false)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const scan = useQuery({ queryKey: ['automation-management', scanId],
    queryFn: ({ signal }) => request('/api/ui/v1/api-ledger/scans/{scan_id}', 'get', { params: { scan_id: scanId }, signal }),
    retry: false, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false })
  const deletion = useMutation({ retry: false, mutationFn: (fence: { attempt: number; job_revision: number }) =>
    request('/api/ui/v1/api-ledger/scans/{scan_id}', 'delete', { params: { scan_id: scanId }, csrf: session.csrf_token, body: fence }),
    onSettled: () => { setConfirm(false); setNeedsRefresh(true) } })
  const current = !scan.error && !scan.isFetching && !needsRefresh ? scan.data : undefined
  return <section className="page management-page"><h1>{t("Automation scan management")}</h1>
    <nav className="report-actions"><Link to="/api-ledger">{t("Integration scans")}</Link>{!deletion.isSuccess && <Link to={`/api-ledger/scans/${scanId}`}>{t("Back to report")}</Link>}</nav>
    <p className="callout">{t("Delete only this scan. Active jobs, registered children, shared samples and undelivered notifications prevent deletion. Database deletion commits before sample cleanup; a cleanup failure is reported separately. No automatic retry is performed.")}</p>
    {scan.error && !deletion.isSuccess && <p role="alert" className="error"><ErrorMessage message={scan.error.message || ''} /></p>}
    {deletion.error && <p role="alert" className="error"><ErrorMessage message={deletion.error.message || ''} /> {t("The request may have reached the server. Refresh and reconcile before continuing.")}</p>}
    {deletion.data ? <p role="status" className="callout">{t("Scan #")}{deletion.data.scan_id} {t("deleted.")} {deletion.data.sample_removed ? t(" Sample cleanup confirmed.") : t(" Sample cleanup was not confirmed; ask an administrator to check storage.")}</p> : <>
      <Button variant="secondary" disabled={scan.isFetching || deletion.isPending || confirm} onClick={async () => {
        deletion.reset(); const result = await scan.refetch(); if (!result.error) setNeedsRefresh(false)
      }}>{t("Refresh scan")}</Button>
      {scan.isFetching && <p role="status">{t("Loading current scan…")}</p>}
      {current && <AutomationExports scanId={scanId} disabled={confirm || deletion.isPending} />}
      {current && <article className="submission-card report-engine"><h2>{current.filename}</h2>
        <p>#{scanId} · {t(current.source)} {t("· Client")} {current.service_client_id ?? t("Unassigned")} · {t(current.status)} {t("· Attempt")} {current.attempt_count}</p>
        {session.user.role === 'admin' ? <Button variant="destructive" disabled={confirm || deletion.isPending || ['queued', 'running', 'finalizing'].includes(current.status)} onClick={() => setConfirm(true)}>{t("Delete scan")}</Button>
          : <p>{t("Administrator access is required to delete scans.")}</p>}
      </article>}
    </>}
    <Dialog open={confirm} onOpenChange={open => { if (!deletion.isPending) setConfirm(open) }} title={t("Delete automation scan?")}
      description={t("Permanently delete scan #{0} ({1}) and attempt sample cleanup. This does not delete a batch or its children.", scanId, current?.filename || '')}>
      <div className="report-actions"><Button variant="secondary" disabled={deletion.isPending} onClick={() => setConfirm(false)}>{t("Cancel")}</Button>
        <Button variant="destructive" disabled={deletion.isPending || !current} onClick={() => { if (current) deletion.mutate({ attempt: current.attempt_count, job_revision: current.job_revision ?? 0 }) }}>{t("Confirm deletion")}</Button></div>
    </Dialog>
  </section>
}
