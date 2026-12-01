import { t } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { formatTimestamp } from '../lib/utils'
import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { request, type Session } from '../lib/api'
import { Button } from '../components/ui/button'
import { Timestamp } from '../components/timestamp'

function Spec({ title, children }: { title: string; children: ReactNode }) {
  return <section className="spec-panel"><h2>{title}</h2><dl className="spec-list">{children}</dl></section>
}

function Row({ term, children, mono = false }: { term: string; children: ReactNode; mono?: boolean }) {
  return <div className="spec-row"><dt>{term}</dt><dd className={mono ? 'mono' : undefined}>{children}</dd></div>
}

const orDash = (value: string | null | undefined) => value || '—'
const when = formatTimestamp

export default function About({ session }: { session: Session }) {
  const about = useQuery({ queryKey: ['about'], queryFn: ({ signal }) => request('/api/ui/v1/about', 'get', { signal }),
    retry: false, gcTime: 60000, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  const data = about.data
  return <section className="page management-page about-page"><div className="page-heading"><div><p className="eyebrow">{t("SYSTEM")}</p>
    <h1>{t("About MASP")}</h1><p className="muted">{t("Multi-engine malware scan orchestration. Build, component and engine versions of this instance.")}</p></div>
    <Button variant="secondary" disabled={about.isFetching} onClick={() => { void about.refetch() }}><RefreshCw size={14} aria-hidden="true" />{t("Refresh")}</Button></div>

    {about.isPending && <p role="status">{t("Loading runtime snapshot…")}</p>}
    {about.error && <p role="alert" className="error"><ErrorMessage message={about.error.message || ''} /></p>}
    {!about.error && data && <>
      <Spec title={t("Build")}>
        <Row term={t("Application")} mono>MASP {data.app_version}</Row>
        <Row term={t("Release image")} mono>{orDash(data.release)}</Row>
        <Row term="Python" mono>{data.python_version}</Row>
        <Row term={t("Database")} mono>{data.database}</Row>
        <Row term={t("Queue model")}>{data.queue_mode}</Row>
        <Row term={t("Worker transport")}>{data.worker_transport}</Row>
      </Spec>

      <section className="spec-panel"><h2>{t("Engines")}</h2>
        {data.engines.length ? <div className="history-table-wrap spec-table-wrap"><table className="history-table spec-table">
          <thead><tr><th>{t("Engine")}</th><th>{t("Adapter")}</th><th>{t("Product")}</th><th>{t("Engine version")}</th><th>{t("Signatures")}</th><th>{t("Last check")}</th></tr></thead>
          <tbody>{data.engines.map(engine => <tr key={engine.name + engine.kind}>
            <td>{engine.name}</td><td>{engine.kind}</td><td className="mono">{orDash(engine.product_version)}</td>
            <td className="mono">{orDash(engine.engine_version)}</td><td className="mono">{orDash(engine.signature_version)}</td>
            <td>{when(engine.last_checked_at)}</td></tr>)}</tbody>
        </table></div> : <p className="muted spec-empty">{t("No engine is enabled.")}</p>}
        <p className="spec-note">{data.enabled_engine_count} {t("enabled")}{data.engines_truncated ? t("; the first {0} are listed", data.engines.length) : ''}{t(". Versions are the latest a worker reported in its engine health check; — means no check has reported one yet.")}</p>
      </section>

      <Spec title={t("Workers")}>
        <Row term={t("Worker nodes")}>{data.registered_nodes} {t("registered ·")} {data.schedulable_nodes} {t("accepting work")}</Row>
        <Row term={t("Agent versions")} mono>{data.worker_agent_versions.length ? data.worker_agent_versions.join(', ') : '—'}</Row>
      </Spec>

      <Spec title={t("Configuration")}>
        <Row term={t("Directory login")}>{data.directory_login_enabled ? t("Enabled") : t("Disabled")}</Row>
        <Row term={t("Secret encryption")}>{data.secret_encryption_available ? t("Available") : t("Not configured")}</Row>
        <Row term={t("Hash engines")}>{data.hash_engine_count}</Row>
        <Row term={t("External quota engines")}>{t("Excluded from API and ICAP")}</Row>
        {session.user.role === 'admin' && data.service_client_count !== null && <Row term={t("Service clients")}>{data.service_client_count}</Row>}
      </Spec>

      <p className="spec-note">{t("Snapshot read")} <Timestamp value={data.generated_at} />{t("; it is not cached. Hosts, paths and engine configuration are never shown here. Enabled engines and accepting nodes are configuration state, not proof that a scan will reach complete coverage.")}</p>
    </>}
  </section>
}
