import { t, numberLocale } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { request, type Session } from '../lib/api'
import { ExceptionBadge, NotAllowedBadge, RISK_LABELS, RiskBadge, RuleBadge, isAlertRisk } from '../components/risk-badge'
import { Dialog } from '../components/ui/dialog'
import { Button } from '../components/ui/button'
import { SelectAllCheckbox } from '../components/select-all'
import { Timestamp } from '../components/timestamp'
import { DateRangeFields } from '../components/date-range-fields'
import { withDateWindow } from '../lib/utils'
import { ExceptionDialog, type ExceptionTarget } from '../components/exception-dialog'

type Candidate = { scan_id: number; attempt: number; job_revision: number }

const ACTIVE = ['queued', 'running', 'finalizing']

type Row = { status: string; risk_level: string; not_allowed_label?: string | null; rule_action?: string | null; exception_id?: number | null }

/** A finished row that something stopped or flagged, and no exception let through yet. */
export function offersException(scan: Row) {
  if (ACTIVE.includes(scan.status) || scan.exception_id != null) return false
  return isAlertRisk(scan.risk_level) || scan.risk_level === 'medium' || Boolean(scan.not_allowed_label) || scan.rule_action === 'block'
}

export default function ApiLedger({ session }: { session?: Session }) {
  const [selected, setSelected] = useState<number[]>([])
  const [draft, setDraft] = useState<Candidate[] | null>(null)
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const [requiresRefresh, setRequiresRefresh] = useState(false)
  const [receipt, setReceipt] = useState('')
  const [error, setError] = useState('')
  const admin = session?.user.role === 'admin'
  const [exceptionFor, setExceptionFor] = useState<ExceptionTarget | null>(null)
  const [params, setParams] = useSearchParams()
  const query = withDateWindow(params)
  query.set('limit', '20')
  const scans = useQuery({ queryKey: ['api-ledger', query.toString()],
    queryFn: ({ signal }) => request('/api/ui/v1/api-ledger', 'get', { query, signal }),
    retry: false, staleTime: 0, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  const queryKey = query.toString()
  useEffect(() => { setSelected([]); setDraft(null); setRequiresRefresh(false); setReceipt(''); setError('') }, [queryKey])
  const locked = busy || draft !== null
  async function refresh() {
    setSelected([])
    const updated = await scans.refetch()
    if (!updated.isError) setRequiresRefresh(false)
  }
  async function deleteSelected() {
    if (!session || !draft || sending.current) return
    sending.current = true; setBusy(true); setError(''); setReceipt('')
    try {
      const result = await request('/api/ui/v1/api-ledger/scans', 'delete', {
        csrf: session.csrf_token, body: { scans: draft },
      })
      const ids = (values: number[]) => values.length ? values.join(', ') : 'none'
      setReceipt(t("Deleted IDs: {0}. Blocked IDs: {1}. File cleanup unconfirmed IDs: {2}.", ids(result.deleted_ids), ids(result.blocked_ids), ids(result.cleanup_failed_ids)))
    } catch (failure) {
      setError(t("{0} The request may have partially completed. Refresh and review current records before another deletion.", failure instanceof Error ? failure.message : 'Deletion failed.'))
    } finally {
      setRequiresRefresh(true); setSelected([]); setDraft(null); setBusy(false); sending.current = false
    }
  }
  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (locked) return
    const form = new FormData(event.currentTarget), next = new URLSearchParams()
    for (const key of ['q', 'source', 'status', 'risk', 'client_id', 'from', 'to']) {
      const value = String(form.get(key) || '').trim()
      if (value && value !== 'all') next.set(key, value)
    }
    if (form.get('unassigned')) { next.delete('client_id'); next.set('unassigned', 'true') }
    setParams(next)
  }
  // Names for the client filter; the ledger itself stays readable if this fails.
  const clientChoices = useQuery({ queryKey: ['ledger-clients'], queryFn: ({ signal }) => request('/api/ui/v1/api-ledger/clients', 'get', { signal }),
    retry: false, staleTime: 60000, gcTime: 300000, refetchOnWindowFocus: false })
  function paginate(before?: number) {
    const next = new URLSearchParams(params)
    if (before) next.set('before', String(before)); else next.delete('before')
    setParams(next)
  }
  return <section className="page management-page"><div className="page-heading"><div><p className="eyebrow">{t("AUTOMATION HISTORY")}</p>
    <h1>{t("Integration scans")}</h1><p className="muted">{t("API and ICAP submissions. Manual scans and archive children are excluded.")}</p></div>
    <Button variant="secondary" disabled={scans.isFetching || locked} onClick={() => { void refresh() }}>{t("Refresh ledger")}</Button></div>
    {admin && <Button variant="destructive" disabled={locked || scans.isFetching || !!scans.error || requiresRefresh || selected.length === 0}
      onClick={() => setDraft((scans.data?.items ?? []).filter(scan => selected.includes(scan.id)).map(scan => ({
        scan_id: scan.id, attempt: scan.attempt_count, job_revision: scan.job_revision,
      })))}>{t("Delete selected (")}{selected.length})</Button>}
    {receipt && <p role="status" className="callout">{t(receipt)}</p>}
    {error && <p role="alert" className="error"><ErrorMessage message={error} /></p>}
    {requiresRefresh && <p className="callout">{t("Refresh ledger to review the current records before selecting again.")}</p>}
    <p className="callout">{t("Recorded risk is not a clean verdict or proof of complete coverage. Open a report to review the backend decision. Deferred intake appears only after a scan is created. Client names reflect current configuration; IDs identify recorded ownership.")}</p>
    <form key={params.toString()} onSubmit={filter} className="submission-card" aria-label={t("Ledger filters")}><fieldset disabled={locked} className="history-filters">
      <label>{t("Filename, hash or case")}<input name="q" maxLength={200} defaultValue={params.get('q') || ''} /></label>
      <label>{t("Source")}<select name="source" defaultValue={params.get('source') || 'all'}><option value="all">{t("API and ICAP")}</option><option value="api">API</option><option value="icap">ICAP</option></select></label>
      <label>{t("Status")}<select name="status" defaultValue={params.get('status') || 'all'}>{['all', 'active', 'queued', 'running', 'finalizing', 'completed', 'partial', 'failed', 'skipped'].map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label>
      <label>{t("Recorded risk")}<select name="risk" defaultValue={params.get('risk') || 'all'}>{['all', 'pending', 'info', 'metadata_only', 'low', 'medium', 'high', 'critical', 'not_allowed'].map(value => <option key={value} value={value}>{value === 'all' ? t("All risk levels") : value === 'not_allowed' ? t("Not allowed (client rules)") : RISK_LABELS[value] || value}</option>)}</select></label>
      <label>{t("Client")}<select name="client_id" defaultValue={params.get('client_id') || ''} disabled={!clientChoices.data && !clientChoices.error}>
        <option value="">{t("All clients")}</option>
        {clientChoices.data?.items.map(choice => <option key={choice.id} value={choice.id}>{choice.display_name} ({choice.client_key}) · #{choice.id}</option>)}
        {params.get('client_id') && !clientChoices.data?.items.some(choice => String(choice.id) === params.get('client_id')) &&
          <option value={params.get('client_id')!}>{t("Client #")}{params.get('client_id')}</option>}
      </select></label>
      <label><input name="unassigned" type="checkbox" defaultChecked={params.get('unassigned') === 'true'} /> {t("Unassigned only (overrides client)")}</label>
      <DateRangeFields params={params} idPrefix="ledger" />
      <Button type="submit" disabled={scans.isFetching}>{t("Apply filters")}</Button><Button type="button" variant="secondary" onClick={() => setParams({})}>{t("Reset filters")}</Button>
    </fieldset></form>
    {scans.isPending && <p role="status">{t("Loading automation history…")}</p>}
    {scans.error && <p role="alert" className="error"><ErrorMessage message={scans.error.message || ''} /></p>}
    {!requiresRefresh && !scans.error && scans.data && <>
      {!scans.data.items.length && <p>{t("No automation scans match these filters.")}</p>}
      {scans.data.items.length > 0 && <div className="history-table-wrap" role="region" aria-label={t("Automation history")} tabIndex={0}>
        <table className="history-table compact-table"><thead><tr>
          {admin && <th scope="col" className="selection-column">
            <SelectAllCheckbox selectable={scans.data.items.filter(scan => !ACTIVE.includes(scan.status)).map(scan => scan.id).slice(0, 20)}
              selected={selected} disabled={locked || scans.isFetching} onChange={setSelected} /></th>}
          <th scope="col">{t("Sample")}</th><th scope="col">{t("Source")}</th><th scope="col">{t("Client")}</th>
          <th scope="col">{t("Status")}</th><th scope="col">{t("Recorded risk")}</th><th scope="col">{t("Submitted")}</th><th scope="col">{t("Open")}</th>
        </tr></thead><tbody>
        {scans.data.items.map(scan => <tr key={scan.id} className={!ACTIVE.includes(scan.status) && isAlertRisk(scan.risk_level) && scan.exception_id == null ? 'row-alert' : ''}>
          {admin && <td className="selection-column"><input type="checkbox" aria-label={t("Select scan {0}", scan.id)} checked={selected.includes(scan.id)}
            disabled={locked || scans.isFetching || ACTIVE.includes(scan.status) || (!selected.includes(scan.id) && selected.length >= 20)}
            onChange={() => setSelected(current => current.includes(scan.id) ? current.filter(id => id !== scan.id) : [...current, scan.id])} /></td>}
          <td className="cell-name"><Link to={`/api-ledger/scans/${scan.id}`} title={scan.filename}>{scan.filename}</Link>
            <small title={scan.sha256}>#{scan.id} · {scan.sha256.slice(0, 16)}… · {scan.size_bytes.toLocaleString(numberLocale())} B{scan.case_name ? ` · ${scan.case_name}` : ''}</small></td>
          <td>{scan.source.toUpperCase()}</td>
          <td className="cell-name">{scan.service_client_id === null ? <span className="muted">{t("Unassigned")}</span>
            : <Button variant="secondary" className="link-button" disabled={locked} onClick={() => {
                const next = new URLSearchParams(params); next.set('client_id', String(scan.service_client_id)); next.delete('unassigned'); next.delete('before'); setParams(next)
              }} aria-label={t("Filter client #{0}", scan.service_client_id)} title={t("Filter client #{0}", scan.service_client_id)}>#{scan.service_client_id} {scan.client_name || t("Name unavailable")}</Button>}</td>
          <td>{t(scan.status)}</td>
          <td><div className="risk-cell"><RiskBadge level={scan.risk_level} score={scan.risk_score} pending={ACTIVE.includes(scan.status)} failed={scan.status === 'failed'} unavailable={scan.unavailable_engines} />
            {scan.not_allowed_label && <NotAllowedBadge label={scan.not_allowed_label} />}<RuleBadge action={scan.rule_action} />
            <ExceptionBadge id={scan.exception_id} /></div></td>
          <td><small><Timestamp value={scan.created_at} /></small></td>
          <td className="cell-actions"><Link to={`/api-ledger/scans/${scan.id}`}>{t("Report")}</Link>
            {scan.batch_id !== null && <Link to={`/api-ledger/batches/${scan.batch_id}`}>{t("Batch")}</Link>}
            {admin && offersException(scan) && <Button variant="secondary" className="link-button" disabled={locked}
              aria-label={t("Add exception for scan {0}", scan.id)} onClick={() => { setReceipt(''); setExceptionFor({
                sha256: scan.sha256, filename: scan.filename, clientId: scan.service_client_id, clientName: scan.client_name }) }}>{t("Add exception")}</Button>}</td>
        </tr>)}</tbody></table></div>}
      {Boolean(params.get('before') || scans.data.next_before) && <div className="history-pagination"><Button variant="secondary" disabled={locked || scans.isFetching || !params.get('before')} onClick={() => paginate()}>{t("Newest scans")}</Button>
        <Button variant="secondary" disabled={locked || scans.isFetching || !scans.data.next_before} onClick={() => paginate(scans.data!.next_before!)}>{t("Older scans")}</Button></div>}
    </>}
    {session && <ExceptionDialog target={exceptionFor} session={session} onClose={() => setExceptionFor(null)}
      onAdded={(id, target) => { setExceptionFor(null); setReceipt(t("Exception #{0} added for {1}. The next copy of this file is allowed; recorded scans keep their decisions.", id, target.filename)) }} />}
    <Dialog open={draft !== null} onOpenChange={open => { if (!open && !busy) setDraft(null) }} title={t("Delete selected automation scans?")}
      description={t("Only these records will be checked and deleted individually. Active scans, registered parents, shared samples and pending notifications remain protected. This does not delete batches recursively.")}>
      <p>{t("Scan IDs:")} {draft?.map(row => row.scan_id).join(', ')}</p>
      <div className="report-actions"><Button variant="secondary" disabled={busy} onClick={() => setDraft(null)}>{t("Cancel")}</Button>
        <Button variant="destructive" disabled={busy || !draft?.length} onClick={() => { void deleteSelected() }}>{busy ? t("Deleting?") : t("Confirm deletion")}</Button></div>
    </Dialog>
  </section>
}
