import { t } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { formatTimestamp } from '../lib/utils'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { request, type Session } from '../lib/api'
import { Button } from '../components/ui/button'
import { Dialog } from '../components/ui/dialog'
import { HelpDetails } from '../components/help-details'
import { Timestamp } from '../components/timestamp'

export function age(seconds: number) {
  if (seconds < 90) return `${seconds} s`
  if (seconds < 90 * 60) return t("{0} min", Math.round(seconds / 60))
  if (seconds < 48 * 3600) return `${Math.round(seconds / 3600)} h`
  return `${Math.round(seconds / 86400)} d`
}

const when = formatTimestamp

type Action = { kind: 'retry'; id: number; label: string } | { kind: 'dismiss'; backend_key: string; manifest_object_id: string; label: string }

export default function Intake({ session }: { session: Session }) {
  const client = useQueryClient()
  const [action, setAction] = useState<Action | null>(null)
  const [receipt, setReceipt] = useState('')
  const act = useMutation({ retry: false, mutationFn: async (value: Action) => {
    if (value.kind === 'retry') {
      await request('/api/ui/v1/system/intake/{submission_id}/retry', 'post', { params: { submission_id: value.id }, csrf: session.csrf_token })
      return t("Submission #{0} is queued for another copy attempt.", value.id)
    }
    await request('/api/ui/v1/system/intake/rejections/dismiss', 'post', { csrf: session.csrf_token,
      body: { backend_key: value.backend_key, manifest_object_id: value.manifest_object_id } })
    return t("Rejection dismissed. If the manifest is still inside the lookback window and still invalid, it is recorded again.")
  }, onMutate: () => setReceipt(''), onSuccess: message => setReceipt(message), onSettled: async () => {
    setAction(null)
    await Promise.all([client.invalidateQueries({ queryKey: ['intake'] }), client.invalidateQueries({ queryKey: ['system-health'] })])
  } })
  const view = useQuery({ queryKey: ['intake'], queryFn: ({ signal }) => request('/api/ui/v1/system/intake', 'get', { signal }),
    retry: false, staleTime: 0, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  const data = view.data, worker = data?.manifest_worker

  return <section className="page management-page">
    <div className="page-heading"><div><p className="eyebrow">{t("STORAGE")}</p><h1>{t("File intake")}</h1>
      <p className="muted">{t("Storage manifests and deferred submissions before they become scans.")}</p></div>
      <Button variant="secondary" disabled={view.isFetching} onClick={() => { void view.refetch() }}>{t("Refresh intake")}</Button></div>
    <p className="muted">{t("Snapshot of the recorded state. Failed copies can be retried and rejections dismissed from the tables below.")}</p>
    <HelpDetails title={t("About manifest and deferred intake")}>{t("A producer that drops manifests receives no delivery or error feedback, so this page is where a stopped worker, a growing backlog or a rejected drop becomes visible. It is a point-in-time read: it does not refresh itself.")}</HelpDetails>
    {receipt && <p role="status" className="callout">{t(receipt)}</p>}
    {act.error && <p role="alert" className="error"><ErrorMessage message={act.error.message || ''} /> {t("Refresh before trying again.")}</p>}
    {view.isPending && <p role="status">{t("Loading intake state…")}</p>}
    {view.error && <p role="alert" className="error"><ErrorMessage message={view.error.message || ''} /></p>}
    {!view.error && data && <>
      <article className="submission-card" aria-label={t("Manifest worker")}>
        <h2>{t("Manifest worker")}</h2>
        {data.manifest_record_invalid && <p className="notice error" role="alert">{t("The recorded worker state is unreadable. Check the manifest intake worker log.")}</p>}
        {!worker && !data.manifest_record_invalid && <p className="muted">{t("No manifest intake cycle has been recorded. Either manifest intake is not deployed, or its worker has never completed a cycle against this database.")}</p>}
        {worker && <>
          {worker.stale && <p className="notice error" role="alert">{t("Last cycle was")} {age(worker.age_seconds)} {t("ago. The worker has stopped or is stuck; manifests are not being read.")}</p>}
          {!worker.ok && <p className="notice error" role="alert">{t("The last cycle failed:")} {worker.error || t("no detail recorded")}</p>}
          <dl className="report-metadata">
            <dt>{t("Last cycle")}</dt><dd>{when(worker.at)} ({age(worker.age_seconds)} {t("ago)")}{worker.ok ? '' : t(" · failed")}</dd>
            <dt>{t("Last cycle result")}</dt><dd>{worker.accepted} {t("accepted ·")} {worker.duplicates} {t("already known ·")} {worker.rejected} {t("rejected")}</dd>
            <dt>{t("Watching")}</dt><dd>{t("Backend")} <code>{worker.backend_key || 'unset'}</code>{t(", prefix")} <code>{worker.root_prefix || t("(root)")}</code>
              {worker.date_layout ? t(", {0} dated partition(s) as {1}", worker.lookback_days, worker.date_layout) : t(", no date partitions")}</dd>
            <dt>{t("Client")}</dt><dd><code>{worker.client_key || 'unset'}</code></dd>
            <dt>{t("Polling")}</dt><dd>{t("Every")} {worker.poll_seconds} {t("s, up to")} {worker.batch_limit} {t("manifests per cycle")}</dd>
          </dl>
          <p className="muted">{t("Configuration is what the worker itself reported, not the API process's environment.")}</p>
        </>}
      </article>

      <article className="submission-card" aria-label={t("Deferred queue")}>
        <h2>{t("Deferred queue")}</h2>
        <dl className="report-metadata">
          <dt>{t("Waiting to be copied")}</dt><dd>{data.queue.pending}{data.queue.retrying ? t(" ({0} retrying after an error)", data.queue.retrying) : ''}</dd>
          <dt>{t("Being copied")}</dt><dd>{data.queue.claimed}</dd>
          <dt>{t("Handed to the scan queue")}</dt><dd>{data.queue.queued}</dd>
          <dt>{t("Oldest waiting")}</dt><dd>{data.queue.oldest_pending_age_seconds === null ? t("Nothing waiting")
            : t("{0} (since {1})", age(data.queue.oldest_pending_age_seconds), formatTimestamp(data.queue.oldest_pending_at))}</dd>
        </dl>
        <p className="muted">{t("Covers every deferred submission, from manifests and from the deferred API. Waiting includes submissions in retry backoff.")}</p>
      </article>

      <article className="submission-card" aria-label={t("Rejected manifests")}>
        <h2>{t("Rejected manifests")}</h2>
        <p className="muted">{data.rejections_total} {t("recorded")}{data.rejections_total > data.rejections.length ? t(", newest {0} shown", data.rejections.length) : ''}{t(". A rejection clears itself once the same manifest is accepted. The table keeps at most 1000 records.")}</p>
        {!data.rejections.length && <p className="empty">{t("No manifest is currently rejected.")}</p>}
        {data.rejections.length > 0 && <div className="history-table-wrap" role="region" aria-label={t("Rejected manifests table")} tabIndex={0}>
          <table className="history-table compact-table"><thead><tr>
            <th scope="col">Manifest</th><th scope="col">{t("Reason")}</th><th scope="col">{t("Seen")}</th><th scope="col"><span className="sr-only">{t("Actions")}</span></th>
          </tr></thead><tbody>
          {data.rejections.map(row => <tr key={`${row.backend_key}/${row.manifest_object_id}`} className="row-alert">
            <td className="cell-name" title={row.manifest_object_id}><code>{row.manifest_object_id}</code><small>{row.backend_key}</small></td>
            <td className="hash-value">{row.reason}</td>
            <td><small>{row.occurrences}{t("× · last")} {when(row.last_seen_at)}</small><small>{t("first")} {when(row.first_seen_at)}</small></td>
            <td><Button variant="secondary" disabled={act.isPending} aria-label={t("Dismiss rejection of {0}", row.manifest_object_id)}
              onClick={() => setAction({ kind: 'dismiss', backend_key: row.backend_key, manifest_object_id: row.manifest_object_id, label: row.manifest_object_id })}>{t("Dismiss")}</Button></td>
          </tr>)}</tbody></table></div>}
      </article>

      <article className="submission-card" aria-label={t("Failed before scanning")}>
        <h2>{t("Failed before scanning")}</h2>
        <p className="muted">{t("Submissions that failed permanently while being copied or verified. They never became scans, so no report shows them.")}</p>
        {!data.failures.length && <p className="empty">{t("No deferred submission has failed before scanning.")}</p>}
        {data.failures.length > 0 && <div className="history-table-wrap" role="region" aria-label={t("Failed submissions table")} tabIndex={0}>
          <table className="history-table compact-table"><thead><tr>
            <th scope="col">{t("Submission")}</th><th scope="col">{t("Client")}</th><th scope="col">{t("Error")}</th><th scope="col">{t("Updated")}</th><th scope="col"><span className="sr-only">{t("Actions")}</span></th>
          </tr></thead><tbody>
          {data.failures.map(row => <tr key={row.id}>
            <td className="cell-name" title={row.object_id}>#{row.id} {row.original_filename}<small>{row.backend_key}/{row.object_id} {t("· request")} {row.client_request_id}</small></td>
            <td className="cell-name">{row.client_name || `#${row.service_client_id}`}</td>
            <td className="hash-value">{row.last_error || t("No error recorded")}<small>{row.attempt_count} {t("attempt(s)")}</small></td>
            <td><small><Timestamp value={row.updated_at} /></small></td>
            <td><Button variant="secondary" disabled={act.isPending} aria-label={t("Retry submission {0}", row.id)}
              onClick={() => setAction({ kind: 'retry', id: row.id, label: `#${row.id} ${row.original_filename}` })}>{t("Retry")}</Button></td>
          </tr>)}</tbody></table></div>}
        {data.failures_truncated && <p className="muted">{t("Only the newest")} {data.failures.length} {t("failures are shown.")}</p>}
      </article>
    </>}
    <Dialog open={action !== null} onOpenChange={open => { if (!open && !act.isPending) setAction(null) }}
      title={action?.kind === 'retry' ? t("Retry this submission?") : t("Dismiss this rejection?")}
      description={action?.kind === 'retry'
        ? t("{0} goes back to the copy queue. It fails again if the source file is still missing or different.", action.label)
        : t("{0} is removed from the list. Nothing is changed on the share.", action?.label ?? '')}>
      <div className="dialog-actions"><Button variant="secondary" disabled={act.isPending} onClick={() => setAction(null)}>{t("Cancel")}</Button>
        <Button disabled={act.isPending || !action} onClick={() => { if (action) act.mutate(action) }}>
          {act.isPending ? t("Working…") : action?.kind === 'retry' ? t("Retry submission") : t("Dismiss")}</Button></div>
    </Dialog>
  </section>
}
