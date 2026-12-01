import { t, numberLocale } from '../lib/i18n'
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { components } from '../lib/api.generated'
import { request, type Session } from '../lib/api'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { ErrorMessage } from './error-message'

type Info = components['schemas']['PackageInfo']

export function YaraPackageManager({ instanceId, session }: { instanceId: number; session: Session }) {
  const params = { instance_id: instanceId }
  const snapshot = useQuery({ queryKey: ['yara-package', instanceId], retry: false, gcTime: 0,
    refetchOnWindowFocus: false, refetchOnReconnect: false, networkMode: 'always',
    queryFn: ({ signal }) => request('/api/ui/v1/engines/{instance_id}/rule-packages', 'get', { params, signal }) })
  const [candidate, setCandidate] = useState<Info | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const [review, setReview] = useState<'activate' | 'rollback' | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  async function validate() {
    const selected = file.current?.files?.[0]
    if (!selected || active.current) return
    if (selected.size > 4 * 1024 * 1024) { setError(t("ZIP packages can be up to 4 MiB.")); return }
    const controller = new AbortController()
    active.current = controller
    setBusy(true); setCandidate(null); setError(''); setNotice('')
    const timer = window.setTimeout(() => controller.abort(), 90000)
    try {
      const archive = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = () => reject(new Error(t("Could not read this ZIP file.")))
        reader.readAsDataURL(selected)
      })
      if (controller.signal.aborted) return
      const result = await request('/api/ui/v1/engines/{instance_id}/rule-packages', 'post', {
        params, csrf: session.csrf_token, signal: controller.signal, body: { archive_base64: archive } })
      if (!controller.signal.aborted) setCandidate(result)
    } catch (failure) {
      setError(controller.signal.aborted ? t("Validation timed out. Refresh the package state before trying again.") : (failure as Error).message)
    } finally {
      window.clearTimeout(timer); active.current = null; setBusy(false)
      if (file.current) file.current.value = ''
    }
  }
  async function change() {
    const data = snapshot.data
    const chosen = review === 'rollback' ? data?.previous : candidate
    if (!data || !chosen || !review || active.current) return
    const operation = review
    setReview(null); setBusy(true); setError(''); setNotice('')
    const controller = new AbortController()
    active.current = controller
    const timer = window.setTimeout(() => controller.abort(), 90000)
    try {
      await request(operation === 'rollback' ? '/api/ui/v1/engines/{instance_id}/rule-packages/rollback'
        : '/api/ui/v1/engines/{instance_id}/rule-packages/activate', 'post', {
        params, csrf: session.csrf_token, signal: controller.signal,
        body: { expected_revision: data.revision, package_id: chosen.id } })
      setNeedsRefresh(true)
      const result = await snapshot.refetch()
      if (!result.error) {
        setCandidate(null); setNeedsRefresh(false)
        setNotice(t("Active rules updated. New scans use this package. Request a worker health check to verify deployment."))
      }
    } catch (failure) {
      setNeedsRefresh(true)
      setError(controller.signal.aborted ? t("The request timed out. Refresh to check which package is active.") : (failure as Error).message)
    } finally { window.clearTimeout(timer); active.current = null; setBusy(false) }
  }
  const disabled = busy || snapshot.isFetching || !!review
  return <section className="settings-panel" aria-label={t("YARA packages")}>
    <header className="settings-panel-header"><h3>{t("Rule packages")}</h3>
      <Button variant="secondary" disabled={disabled} onClick={async () => {
        const result = await snapshot.refetch()
        if (!result.error) { setNeedsRefresh(false); setError(''); setNotice('') }
      }}>{t("Refresh package")}</Button></header>
    <div className="configuration-task-body">
      {snapshot.isPending && <p role="status">{t("Loading active package…")}</p>}
      {(error || snapshot.error) && <p role="alert" className="error"><ErrorMessage message={error || snapshot.error?.message || ''} /></p>}
      {notice && <p role="status" className="notice">{t(notice)}</p>}
      {needsRefresh && <p className="callout">{t("Refresh and check the active package before another change.")}</p>}
      {snapshot.data && !snapshot.error && <>
        {snapshot.data.current ? <div>
          <strong>{snapshot.data.current.name} · {snapshot.data.current.version}</strong>
          <p>{snapshot.data.current.rule_count.toLocaleString(numberLocale())} {t("rules ·")} {snapshot.data.current.file_count} {t("source and attribution files")}</p>
          <p>{t(snapshot.data.current.source)}</p><small>{snapshot.data.current.license}</small>
          <small>SHA-256 {snapshot.data.current.id}</small>
        </div> : <p>{t("Local rule files are active. A package replaces the local set for new scans when you activate it.")}</p>}
        <p className="muted">{t("Validation compiles the package on this host. Workers sharing this rules directory load the selected version. Other workers require the same package and their own health check.")}</p>
        <label>{t("YARA package ZIP")}<input ref={file} type="file" accept=".zip" disabled={disabled || needsRefresh} /></label>
        <Button variant="secondary" disabled={disabled || needsRefresh} onClick={() => { void validate() }}>{t("Validate package")}</Button>
        {candidate && <div className="callout">
          <strong>{candidate.name} · {candidate.version}</strong>
          <p>{candidate.rule_count.toLocaleString(numberLocale())} {t("rules compiled successfully on this host.")}</p>
          <p>{t(candidate.source)}</p><small>{candidate.license}</small>
          <Button disabled={disabled || needsRefresh} onClick={() => setReview('activate')}>{t("Review activation")}</Button>
        </div>}
        {snapshot.data.previous && <p> {t("Previous set ·")} {snapshot.data.previous.name} · {snapshot.data.previous.version}{' '}
          <Button variant="secondary" disabled={disabled || needsRefresh} onClick={() => setReview('rollback')}>{t("Restore previous set")}</Button>
        </p>}
      </>}
      {busy && <p role="status">{t("Checking YARA package…")}</p>}
    </div>
    <Dialog open={!!review} onOpenChange={open => { if (!open) setReview(null) }} title={t("Confirm YARA rule change")}
      description={t("The selected rule set applies to new scans. Scans already running can finish with their recorded package.")}>
      <p>{review === 'rollback' ? t("Restore the previous rule set?") : t("Activate {0} {1}?", candidate?.name, candidate?.version)}</p>
      <div className="report-actions"><Button variant="secondary" onClick={() => setReview(null)}>{t("Cancel")}</Button>
        <Button onClick={() => { void change() }}>{t("Confirm rule change")}</Button></div>
    </Dialog>
  </section>
}
