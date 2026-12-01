import { t, numberLocale } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { request, type ScanReport, type ReportEngine, type Session } from '../lib/api'
import { Button } from '../components/ui/button'
import { BackLink } from '../components/section-tabs'
import { Timestamp } from '../components/timestamp'
import { ExceptionBadge, NotAllowedBadge, RuleBadge } from '../components/risk-badge'
import { ExceptionDialog, type ExceptionTarget } from '../components/exception-dialog'

export function reportPollInterval(report?: ScanReport) {
  return report && (['queued', 'running', 'finalizing'].includes(report.status) || report.decision?.action === 'wait') ? 3000 : false
}

function Technical({ scanId, resultId, automation }: { scanId: number; resultId: number; automation: boolean }) {
  const details = useQuery({ queryKey: ['scan-details', automation, scanId, resultId],
    queryFn: ({ signal }) => request(automation ? '/api/ui/v1/api-ledger/scans/{scan_id}/results/{result_id}' : '/api/ui/v1/scans/{scan_id}/results/{result_id}', 'get', { params: { scan_id: scanId, result_id: resultId }, signal }),
    staleTime: 0, gcTime: 0, retry: false })
  return <div className="technical-panel">
    {details.isPending && <p role="status">{t("Loading technical output…")}</p>}
    {details.error && <p role="alert" className="error"><ErrorMessage message={details.error.message || ''} /></p>}
    {details.data && <><p className="muted">{t("On-demand snapshot, not live output. Close and reopen to refresh.")}</p>
      {details.data.truncated.length > 0 && <p className="callout">{t("Truncated previews:")} {details.data.truncated.join(', ')}{t(". Open the full engine output to read more.")}</p>}
      {(['raw_output', 'details_json', 'findings_json'] as const).map(field => <section key={field}>
        <h3>{t(field.replaceAll('_', ' '))}</h3><pre>{details.data![field] || t("(empty)")}</pre></section>)}
    </>}
  </div>
}

function EngineRow({ scanId, engine, automation }: { scanId: number; engine: ReportEngine; automation: boolean }) {
  const [open, setOpen] = useState(false)
  const unavailable = ['failed', 'skipped', 'missing'].includes(engine.status)
  const state = engine.detected ? 'detected' : unavailable ? 'unavailable' : 'normal'
  return <article className={`report-engine report-engine-${state}`}>
    <div className="report-engine-heading"><div className="report-engine-identity">
      <span className="report-engine-indicator" aria-hidden="true" />
      <div><h3>{engine.name}</h3><small>{engine.required ? t("Required detection engine") : t("Additional result")}</small></div></div>
      <strong className="report-engine-state">{engine.detected ? t("Detected") : t(engine.status)}</strong></div>
    {engine.signature && <div className="report-engine-finding"><span>{t("Signature")}</span><strong>{engine.signature}</strong></div>}
    {engine.error && <div className="report-engine-error" role="note">{engine.error}</div>}
    {(engine.duration_ms !== null || engine.engine_version || engine.signature_version) && <dl className="report-engine-facts">
      {engine.duration_ms !== null && <><dt>{t("Duration")}</dt><dd>{engine.duration_ms.toLocaleString(numberLocale())} ms</dd></>}
      {engine.engine_version && <><dt>{t("Engine version")}</dt><dd>{engine.engine_version}</dd></>}
      {engine.signature_version && <><dt>{t("Signature version")}</dt><dd>{engine.signature_version}</dd></>}
    </dl>}
    {engine.result_id !== null && <div className="report-engine-footer"><Button variant="secondary" aria-label={`${open ? t("Hide") : t("Show")} ${t("technical output for")} ${engine.name}`} aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {open ? t("Hide technical output") : t("Show technical output")}</Button>
      <Link to={`${automation ? '/api-ledger' : ''}/scans/${scanId}/results/${engine.result_id}`}>{t("Full output for")} {engine.name}</Link></div>}
    {open && engine.result_id !== null && <Technical automation={automation} scanId={scanId} resultId={engine.result_id} />}
  </article>
}

export default function Report({ automation = false, session }: { automation?: boolean; session?: Session }) {
  const admin = session?.user.role === 'admin'
  const [exceptionFor, setExceptionFor] = useState<ExceptionTarget | null>(null)
  const [exceptionAdded, setExceptionAdded] = useState('')
  const { scanId = '' } = useParams()
  const [searchParams] = useSearchParams()
  const justAccepted = searchParams.get('accepted') === '1'
  const valid = /^\d+$/.test(scanId) && Number.isSafeInteger(Number(scanId)) && Number(scanId) > 0
  const report = useQuery({ queryKey: ['scan-report', automation, scanId], enabled: valid,
    queryFn: ({ signal }) => request(automation ? '/api/ui/v1/api-ledger/scans/{scan_id}' : '/api/ui/v1/scans/{scan_id}', 'get', { params: { scan_id: Number(scanId) }, signal }), retry: false,
    refetchInterval: query => reportPollInterval(query.state.data), refetchIntervalInBackground: false,
    refetchOnWindowFocus: true, refetchOnMount: 'always', gcTime: 60000 })
  const scan = report.data
  if (!valid) return <section className="page"><h1>{t("Invalid scan ID")}</h1><Link to={automation ? "/api-ledger" : "/dashboard"}>{automation ? t("Integration scans") : t("Manual scans")}</Link></section>
  // Do not leave an earlier allow card visible when a refresh fails or expires.
  if (report.error) return <section className="page"><h1>{t("Report unavailable")}</h1><p role="alert" className="error"><ErrorMessage message={report.error.message || ''} /></p>
    <Button onClick={() => { void report.refetch() }}>{t("Retry report")}</Button></section>
  if (!scan) return <section className="page"><p role="status">{t("Loading scan report…")}</p></section>
  return <section className="page"><div className="page-heading"><div><p className="eyebrow">{automation ? t("AUTOMATION") : t("MANUAL")} {t("SCAN #")}{scan.id}</p>
    <h1 className="report-filename">{scan.filename}</h1><p className="muted">{t("Status:")} {t(scan.status)} {t("· Attempt")} {scan.attempt_count}</p></div>
    <div className="report-actions"><BackLink to={automation ? '/api-ledger' : '/dashboard'} />
      <Button variant="secondary" disabled={report.isFetching} onClick={() => { void report.refetch() }}>{report.isFetching ? t("Refreshing…") : t("Refresh report")}</Button>
      <Link className="button button-secondary" to={`${automation ? '/api-ledger' : ''}/scans/${scan.id}/print`}>{t("Printable report")}</Link>
      <Link className="button button-secondary" to={automation ? "/api-ledger" : "/dashboard"}>{automation ? t("Integration scans") : t("Manual scans")}</Link></div></div>
    {justAccepted && <p role="status" className="callout">{t("Scan #")}{scan.id} {t("was stored and queued. This is not a completed scan or a clean verdict: workers run the engines asynchronously and this page updates as they finish.")} <Link to="/scans/new">{t("Submit another sample")}</Link></p>}
    {automation && <p className="callout">{t("Source:")} {t(scan.source)} {t("? Client:")} {scan.service_client_id ?? t("Unassigned")}{t(". Operator view; accepted routing determines coverage.")}</p>}
    {automation && <p><Link to={`/api-ledger/scans/${scan.id}/status-json`}>{t("Integration status JSON")}</Link> ? <Link to={`/api-ledger/scans/${scan.id}/result-json`}>{t("Integration result JSON")}</Link></p>}
    {scan.warning && <p role="alert" className="error">{t(scan.warning)}</p>}
    <section id="report-policy" className={`submission-card report-decision decision-${scan.decision?.action || 'unknown'}`} aria-label={t("Policy decision")}>
      <p className="eyebrow">{t("BACKEND POLICY DECISION")}</p>
      {(scan.not_allowed_label || scan.rule_action === 'light' || scan.rule_action === 'allow' || scan.exception_id != null) && <p className="report-not-allowed">
        {scan.not_allowed_label && <NotAllowedBadge label={scan.not_allowed_label} />}<RuleBadge action={scan.rule_action} /><ExceptionBadge id={scan.exception_id} /></p>}
      <h2>{t(scan.decision?.label) || t("Decision unavailable")}</h2>
      <p>{t(scan.decision?.reason) || t("A reliable decision cannot be shown from the compact report.")}</p>
      {scan.decision && <><small>{t("Policy:")} {scan.decision.policy} {t("· Confidence:")} {t(scan.decision.confidence)}</small>
        <ul>{scan.decision.reasons.map((reason, index) => <li key={index}>{t(reason)}</li>)}</ul></>}
      {scan.exception_id != null && admin && <p><Link to={`/engines/exceptions?state=all&q=${scan.sha256}`}>{t("Review or revoke exception #")}{scan.exception_id}</Link></p>}
      {admin && scan.exception_id == null && scan.decision && ['block', 'review'].includes(scan.decision.action) && !exceptionAdded && <p className="muted"> {t("A known false positive?")} <Button variant="secondary" className="link-button" onClick={() => setExceptionFor({ sha256: scan.sha256,
          filename: scan.filename, clientId: automation ? scan.service_client_id ?? null : null })}>{t("Add an exception for this file")}</Button>{t(". It applies to this exact SHA-256 when it is sent again; this scan keeps its decision.")}</p>}
      {exceptionAdded && <p role="status" className="notice">{exceptionAdded}</p>}
    </section>
    {scan.batch_id !== null && <p className="callout">{t("The risk, coverage and engine results below describe this file. When the profile scans every archive member, the policy decision also includes those members.")}</p>}
    <div className="stats-row"><div><span>{t("Recorded risk")}</span><strong>{scan.risk_score === null ? '—' : `${scan.risk_score}/100`}</strong></div>
      <div><span>{t("Required coverage")}</span><strong>{scan.completed_engines}/{scan.required_engines}</strong></div>
      <div><span>{t("Detecting engines")}</span><strong>{scan.detected_engines}</strong></div></div>
    <p className="callout">{t("Job completion and a low score do not prove full coverage.")} {scan.required_engines === 0 ? t("No required detection engines: metadata-only coverage.") : scan.coverage_basis !== 'legacy_configuration' ? t("Required engines are resolved from the accepted routing snapshot or historical engine jobs.") : ''}</p>
    {scan.coverage_basis === 'legacy_configuration' && <p className="callout">{t("Legacy scan without a routing snapshot or engine jobs: required engines fall back to current configuration.")}</p>}
    {scan.unavailable.length > 0 && <section className="error"><h2>{t("Required engines not completed")}</h2><ul>{scan.unavailable.map((name, index) => <li key={index}>{name}</li>)}</ul></section>}
    {scan.last_error && <section className="error"><h2>{t("Last worker error")}</h2><p>{scan.last_error}</p></section>}
    <dl className="submission-card report-metadata"><dt>SHA-256</dt><dd>{scan.sha256} <Link to={`/files/${scan.sha256}`}>{t("File history")}</Link></dd><dt>{t("Size")}</dt><dd>{scan.size_bytes.toLocaleString(numberLocale())} {t("bytes")}</dd>
      <dt>{t("Case")}</dt><dd>{scan.case_name}</dd><dt>{t("Submitted")}</dt><dd><Timestamp value={scan.created_at} /></dd>
      {scan.note && <><dt>{t("Analyst note")}</dt><dd>{scan.note}</dd></>}</dl>
    <div id="report-engines" className="history-heading"><h2>{t("Engine results")}</h2><p className="muted">{t("Technical output loads only when opened.")}</p></div>
    <div className="report-engines">{scan.engines.map(engine => <EngineRow key={`${scan.attempt_count}-${engine.result_id ?? engine.name}`} scanId={scan.id} engine={engine} automation={automation} />)}</div>
    {scan.engines.length === 0 && <p className="empty">{t("No engine results recorded yet.")}</p>}
    {scan.batch_id !== null && <p className="callout"><Link to={`${automation ? '/api-ledger' : ''}/batches/${scan.batch_id}`}>{t("Open batch overview")}</Link> · <Link to={`${automation ? "/api-ledger" : ""}/scans/${scan.id}/children`}>{t("Browse registered direct children")}</Link></p>}
    {session && <ExceptionDialog target={exceptionFor} session={session} onClose={() => setExceptionFor(null)}
      onAdded={id => { setExceptionFor(null); setExceptionAdded(t("Exception #{0} added. The next copy of this file is allowed; this scan keeps its decision.", id)) }} />}
    <p className="callout"><Link to={`${automation ? '/api-ledger' : ''}/scans/${scan.id}/manage`}>{automation ? t("Scan management") : t("Exports and scan management")}</Link>
      {scan.parent_scan_id && <> · <Link to={`${automation ? '/api-ledger' : ''}/scans/${scan.parent_scan_id}`}>{t("Parent scan")}</Link></>}</p>
  </section>
}
