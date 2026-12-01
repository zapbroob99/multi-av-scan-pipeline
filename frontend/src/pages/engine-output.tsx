import { t } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { request } from '../lib/api'
import { Button } from '../components/ui/button'

export default function EngineOutput({ automation = false }: { automation?: boolean }) {
  const { scanId = '', resultId = '' } = useParams()
  const valid = [scanId, resultId].every(id => /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) && Number(id) > 0)
  const output = useQuery({ queryKey: ['engine-output', automation, scanId, resultId], enabled: valid,
    queryFn: ({ signal }) => request(automation ? '/api/ui/v1/api-ledger/scans/{scan_id}/results/{result_id}/full' : '/api/ui/v1/scans/{scan_id}/results/{result_id}/full', 'get', {
      params: { scan_id: Number(scanId), result_id: Number(resultId) }, signal }),
    staleTime: 0, gcTime: 0, retry: false, refetchOnMount: 'always',
    refetchOnWindowFocus: false, refetchOnReconnect: false, refetchInterval: false })
  if (!valid) return <section className="page"><h1>{t("Invalid scan or result ID")}</h1><Link to="/dashboard">{t("Manual scans")}</Link></section>
  // Hide the previous output while refreshing or after a failure. Never show a
  // cached result as evidence that a deleted/retried scan still has this output.
  const data = !output.error && !output.isFetching ? output.data : undefined
  return <section className="page"><div className="page-heading"><div><p className="eyebrow">{automation ? t("AUTOMATION") : t("MANUAL")} {t("SCAN #")}{scanId}</p>
    <h1>{t("Full engine output")}</h1></div><Button variant="secondary" disabled={output.isFetching}
      onClick={() => { void output.refetch() }}>{t("Refresh output")}</Button></div>
    <p><Link to={`${automation ? '/api-ledger' : ''}/scans/${scanId}`}>{t("Back to report")}</Link> · <Link to={`${automation ? '/api-ledger' : ''}/scans/${scanId}/manage`}>{automation ? t("Scan management") : t("Exports and scan management")}</Link></p>
    <p className="callout">{t("One recorded engine result, loaded on request. This is not live output or a policy decision. Complete text is shown up to the 2 MiB browser limit. Above it, download the raw output as plain text instead; the download is served directly and is never held in this page.")}</p>
    <p><a href={`/api/ui/v1${automation ? '/api-ledger' : ''}/scans/${scanId}/results/${resultId}/output`}>{t("Download raw output (plain text)")}</a></p>
    {output.isFetching && <p role="status">{t("Loading full engine output…")}</p>}
    {output.error && <p role="alert" className="error"><ErrorMessage message={output.error.message || ''} /> {t("Return to the report for current results.")}</p>}
    {data && <><h2 className="report-filename">{data.engine_name}</h2><p className="muted">{t("Attempt")} {data.attempt_count} {t("· Result #")}{data.result_id}</p>
      <div className="technical-panel">{([
        ['raw_output', t("Raw output")], ['details_json', t("Details JSON")], ['findings_json', t("Findings JSON")],
      ] as const).map(([field, label]) => <section key={field} aria-label={label}><h3>{t(label)}</h3>
        <pre tabIndex={0} aria-label={t("{0} text", label)}>{data[field] || t("(empty)")}</pre></section>)}</div>
    </>}
  </section>
}
