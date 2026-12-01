import { t, numberLocale } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { request } from '../lib/api'
import { Button } from '../components/ui/button'
import { Timestamp } from '../components/timestamp'

export default function ScanPrint({ automation = false }: { automation?: boolean }) {
  const { scanId = '' } = useParams()
  const valid = /^\d+$/.test(scanId) && Number.isSafeInteger(Number(scanId)) && Number(scanId) > 0
  const base = automation ? '/api-ledger' : ''
  const printable = useQuery({ queryKey: ['scan-print', automation, scanId], enabled: valid,
    queryFn: ({ signal }) => request(automation ? '/api/ui/v1/api-ledger/scans/{scan_id}/print' : '/api/ui/v1/scans/{scan_id}/print', 'get', {
      params: { scan_id: Number(scanId) }, signal }),
    staleTime: 0, gcTime: 0, retry: false, refetchOnMount: 'always',
    refetchOnWindowFocus: false, refetchOnReconnect: false, refetchInterval: false })
  if (!valid) return <section className="page"><h1>{t("Invalid scan ID")}</h1><Link to="/dashboard">{t("Manual scans")}</Link></section>
  const data = !printable.error && !printable.isFetching ? printable.data : undefined
  return <section className="page print-report"><div className="page-heading print-hidden"><div>
    <p className="eyebrow">{automation ? t("AUTOMATION") : t("MANUAL")} {t("SCAN #")}{scanId}</p><h1>{t("Printable report")}</h1>
    <p className="muted">{t("A print-oriented view of the recorded scan. Opening it runs no engine and changes no data.")}</p></div>
    <div className="report-actions"><Button variant="secondary" disabled={printable.isFetching}
      onClick={() => { void printable.refetch() }}>{t("Refresh report")}</Button>
      <Button disabled={!data} onClick={() => window.print()}>{t("Print")}</Button></div></div>
    <p className="print-hidden"><Link to={`${base}/scans/${scanId}`}>{t("Back to report")}</Link> · <Link to={`${base}/scans/${scanId}/manage`}>{t("Exports and scan management")}</Link></p>
    <p className="callout print-hidden">{t("Engine output is bounded for printing; each result links to its complete text. Recorded risk and coverage describe what was stored, not a guarantee of complete extraction or a clean verdict.")}</p>
    {printable.isFetching && <p role="status">{t("Loading printable report…")}</p>}
    {printable.error && <p role="alert" className="error"><ErrorMessage message={printable.error.message || ''} /></p>}
    {data && <article className="print-sheet">
      <header className="print-header"><div><p className="eyebrow">{t("MASP ANALYST REPORT")}</p>
        <h1 className="report-filename">{data.filename}</h1>
        <p className="muted">{t("Scan #")}{data.scan_id} · {t(data.source)} · {data.case_name || t("No case")} {t("· generated")} {data.generated_at}</p></div>
        <p className="muted">{t(data.status)} {t("· recorded risk")} {data.summary.risk_score === null ? t("not scored") : `${data.summary.risk_score} / 100`} · {t(data.summary.verdict)}</p>
      </header>

      <section aria-label={t("Sample")}><h2>{t("Sample")}</h2><dl className="report-metadata">
        <dt>SHA-256</dt><dd>{data.sha256}</dd>
        <dt>{t("Size")}</dt><dd>{data.size_bytes.toLocaleString(numberLocale())} {t("bytes")}</dd>
        <dt>{t("Content type")}</dt><dd>{data.content_type || t("Unknown")}</dd>
        <dt>{t("Submitted")}</dt><dd><Timestamp value={data.created_at} /></dd>
        <dt>{t("Completed")}</dt><dd>{data.completed_at || t("Not completed")}</dd>
        <dt>{t("Attempt")}</dt><dd>{data.attempt_count}</dd>
        {data.note && <><dt>{t("Note")}</dt><dd>{data.note}</dd></>}
      </dl></section>

      <section aria-label={t("Decision")}><h2>{t("Backend policy decision")}</h2>
        {data.decision_warning && <p role="alert" className="error">{data.decision_warning}</p>}
        {data.decision ? <><p><strong>{t(data.decision.label)}</strong> — {t(data.decision.action)} · {t(data.decision.confidence)} {t("confidence ·")} {data.decision.policy}</p>
          <p>{t(data.decision.reason)}</p>
          {data.decision.reasons.length > 0 && <ul>{data.decision.reasons.map((reason, index) => <li key={index}>{t(reason)}</li>)}</ul>}</>
          : <p>{t("No decision is recorded for this scan.")}</p>}
      </section>

      <section aria-label={t("Detection and coverage")}><h2>{t("Detection and coverage")}</h2><dl className="report-metadata">
        <dt>{t("Detection")}</dt><dd>{t(data.summary.detection_label)}. {t(data.summary.detection_detail)}</dd>
        <dt>{t("Coverage")}</dt><dd>{t(data.summary.coverage_label)} ({data.summary.coverage_ran} {t("of")} {data.summary.coverage_total}). {t(data.summary.coverage_detail)}</dd>
        {data.summary.coverage_unavailable.length > 0 && <><dt>{t("Unavailable")}</dt><dd>{data.summary.coverage_unavailable.join('; ')}</dd></>}
        {data.summary.assessment_reasons.length > 0 && <><dt>{t("Assessment")}</dt><dd>{data.summary.assessment_reasons.map(reason => t(reason)).join('; ')}</dd></>}
      </dl></section>

      <section aria-label={t("Normalized findings")}><h2>{t("Normalized findings")}</h2>
        {!data.findings.length && <p>{t("No normalized findings were produced for this scan.")}</p>}
        {data.findings.length > 0 && <div className="history-table-wrap"><table className="history-table"><thead><tr>
          <th>{t("Engine")}</th><th>{t("Severity")}</th><th>{t("Finding")}</th><th>{t("Title")}</th><th>{t("Evidence")}</th><th>{t("Classification")}</th></tr></thead><tbody>
          {data.findings.map((finding, index) => <tr key={index}><td>{finding.engine}</td><td>{t(finding.severity)}</td>
            <td>{finding.finding}</td><td>{finding.title}</td><td>{finding.matched_evidence.join(', ') || '-'}</td>
            <td>{finding.classification.join(', ') || '-'}</td></tr>)}</tbody></table></div>}
        {data.findings_truncated && <p className="muted">{t("Findings list truncated for printing. Download the full export for every finding.")}</p>}
      </section>

      <section aria-label={t("Engine results")}><h2>{t("Engine results")}</h2>
        {!data.engines.length && <p>{t("No engine results are available yet.")}</p>}
        {data.engines.map((engine, index) => <section key={index} className="print-engine" aria-label={t("{0} result", engine.engine_name)}>
          <h3>{engine.engine_name}</h3>
          <p className="muted">{t(engine.status)} · {engine.detected ? 'detected' : t("no detection")} · {t(engine.severity)} · {t(engine.confidence)}{t("% confidence")} {engine.duration_ms === null ? '' : ` · ${engine.duration_ms} ms`}{engine.signature ? ` · ${engine.signature}` : ''}</p>
          {engine.error_message && <p role="alert" className="error">{engine.error_message}</p>}
          <div className="technical-panel"><pre tabIndex={0} aria-label={t("{0} raw output text", engine.engine_name)}>{engine.raw_output || t("(empty)")}</pre></div>
          {engine.output_truncated && <p className="muted">{t("Output truncated for printing. Open the scan report to download this engine's complete output.")}</p>}
        </section>)}
      </section>
    </article>}
  </section>
}
