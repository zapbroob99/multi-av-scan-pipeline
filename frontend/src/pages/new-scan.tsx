import { t, numberLocale } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Upload } from 'lucide-react'
import { request, ApiError, type Session } from '../lib/api'
import { Button } from '../components/ui/button'
import { formatBytes } from '../lib/storage'

/** Which admission layer actually refuses this file, named so "exceeds the
 * limit" is never the only thing an operator is told. The file size policy can
 * only tighten this deployment's own HTTP request ceiling, never raise it, so
 * an oversize that the policy did not cause still names the ceiling. */
export function sizeLimitMessage(file: File, options: { file_max_bytes: number | null; body_max_bytes: number }): string | null {
  const { file_max_bytes: fileMax, body_max_bytes: bodyMax } = options
  const limit = Math.min(fileMax ?? Infinity, bodyMax)
  if (file.size < bodyMax && file.size <= limit) return null
  if (fileMax !== null && fileMax < bodyMax && file.size > fileMax) {
    return t("This file is larger than this deployment's {0} upload size policy. No upload was sent.", formatBytes(fileMax))
  }
  return t("This file is larger than this deployment's {0} HTTP request ceiling. No upload was sent.", formatBytes(bodyMax))
}

export default function NewScan({ session }: { session: Session }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const [validation, setValidation] = useState('')
  const options = useQuery({ queryKey: ['submission-options'],
    queryFn: ({ signal }) => request('/api/ui/v1/scans/options', 'get', { signal }), staleTime: 0 })
  const upload = useMutation({ mutationFn: (body: FormData) => request('/api/ui/v1/scans', 'post', {
    body, csrf: session.csrf_token,
  }), retry: false, onSuccess: accepted => {
    void client.invalidateQueries({ queryKey: ['dashboard'] })
    navigate(`/scans/${accepted.scan_id}?accepted=1`)
  } })
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (upload.isPending || upload.isSuccess) return
    setValidation('')
    const body = new FormData(event.currentTarget)
    const file = (event.currentTarget.elements.namedItem('sample') as HTMLInputElement).files?.[0]
    if (!file?.name) { setValidation(t("Select one sample file.")); return }
    body.set('sample', file)
    if (!options.data) { setValidation(t("Load submission limits before uploading.")); return }
    const message = sizeLimitMessage(file, options.data)
    if (message) { setValidation(message); return }
    upload.mutate(body)
  }
  const uncertain = upload.error && (!(upload.error instanceof ApiError) || upload.error.status >= 500)
  return <section className="page"><div className="page-heading"><div><p className="eyebrow">{t("MANUAL INTAKE")}</p>
    <h1>{t("Submit sample")}</h1><p className="muted">{t("Store a file and queue it for the configured scan engines.")}</p></div>
    <Link className="button button-secondary" to="/dashboard">{t("Manual scans")}</Link></div>
    {upload.data ? <section className="submission-card" aria-live="polite"><h2>{t("Scan accepted")}</h2>
      <p className="notice">{t("Scan #")}{upload.data.scan_id} {t("was stored and queued. This is not a completed scan or a clean verdict.")}</p>
      <p className="muted">{t("Workers execute the engines asynchronously. The report shows progress, detection coverage and the policy decision.")}</p>
      <div className="dialog-actions"><Button variant="secondary" onClick={() => upload.reset()}>{t("Submit another sample")}</Button>
        <Link className="button button-primary" to={`/scans/${upload.data.scan_id}`}><ArrowUpRight size={16} />{t("Open scan report")}</Link></div>
    </section> : <div className="submission-layout"><form className="submission-card" onSubmit={submit}>
      <fieldset disabled={upload.isPending}>
        <label>{t("Sample file")}<input type="file" name="sample" required /></label>
        <p className="muted submission-help">{t("One file per submission. Archives use the existing lazy-extraction workflow. File contents are never previewed or executed in the browser.")}</p>
        <div className="field-grid"><label>{t("Case name")}<input name="case_name" maxLength={200} placeholder="IR-2026-001" /></label>
          <label>{t("Priority")}<select name="priority" defaultValue="Normal"><option>{t("Normal")}</option><option>{t("High")}</option><option>{t("Low")}</option></select></label></div>
        <label>{t("Analyst note")}<textarea name="note" rows={4} maxLength={4000} placeholder={t("Source, ticket or handling notes")} /></label>
        {validation && <p role="alert" className="error">{validation}</p>}
        {upload.error && <p role="alert" className="error"><ErrorMessage message={upload.error.message || ''} />{uncertain && t(" Submission may have reached the server. Check Dashboard before retrying to avoid duplicate scans.")}</p>}
        <div className="dialog-actions"><Button disabled={upload.isPending || !options.data || !options.data.enabled_engine_count}>
          <Upload size={16} />{upload.isPending ? t("Sending sample…") : t("Create scan")}</Button></div>
      </fieldset>
      {upload.isPending && <p role="status" className="muted">{t("Uploading and awaiting acceptance. Keep this page open; do not submit the file again.")}</p>}
    </form><aside className="submission-card"><h2>{t("Submission policy")}</h2>
      {options.isPending && <p role="status" className="muted">{t("Loading limits…")}</p>}
      {options.error && <><p role="alert" className="error"><ErrorMessage message={options.error.message || ''} /></p><Button variant="secondary" onClick={() => { void options.refetch() }}>{t("Retry limits")}</Button></>}
      {options.data && <><dl className="submission-policy"><dt>{t("Enabled file engines")}</dt><dd>{options.data.enabled_engine_count}</dd>
        <dt>{t("File size policy")}</dt><dd>{options.data.file_max_bytes === null ? t("No separate file limit") : t("{0} bytes", options.data.file_max_bytes.toLocaleString(numberLocale()))}</dd>
        <dt>{t("HTTP request ceiling")}</dt><dd>{options.data.body_max_bytes.toLocaleString(numberLocale())} {t("bytes, including multipart overhead")}</dd></dl>
        {!options.data.enabled_engine_count && <p className="error">{t("No eligible engines are enabled. Ask an administrator to configure an engine.")}</p>}
        <p className="callout">{t("Enabled does not mean healthy. Missing workers may delay scanning. Manual scans can use configured external reputation services and their quota.")}</p>
        <p className="muted submission-help">{t("Server and proxy limits are authoritative and may change. Acceptance does not wait for engines. Uploads are not automatically retried.")}</p></>}
    </aside></div>}
  </section>
}
