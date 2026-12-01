import { t } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, CheckCircle2, CircleAlert, RefreshCw } from 'lucide-react'
import { request } from '../lib/api'
import { Button } from '../components/ui/button'
import { ClientNavigation } from '../components/client-navigation'
import { useContext } from 'react'
import { ClientWorkspace, ClientPanelLink } from '../components/client-workspace'
import { Timestamp } from '../components/timestamp'

export default function ClientSetup() {
  const params = useParams()
  const workspace = useContext(ClientWorkspace)
  const clientId = String(workspace?.clientId ?? params.clientId ?? '')
  const valid = /^\d+$/.test(clientId) && Number.isSafeInteger(Number(clientId)) && Number(clientId) > 0
  const setup = useQuery({ queryKey: ['client-readiness', clientId], enabled: valid,
    queryFn: ({ signal }) => request('/api/ui/v1/service-clients/{client_id}/readiness', 'get', {
      params: { client_id: Number(clientId) }, signal }),
    staleTime: 0, gcTime: 0, retry: false, refetchOnMount: 'always',
    refetchOnWindowFocus: false, refetchOnReconnect: false, refetchInterval: false })
  if (!valid) return <section className="page"><h1>{t("Invalid client ID")}</h1><Link to="/service-clients">{t("Connected systems")}</Link></section>
  const data = !setup.error && !setup.isFetching ? setup.data : undefined
  const blocking = data?.checks.filter(check => !check.passed) ?? []
  const connected = data?.methods.filter(method => method.ready) ?? []
  return <section className="page management-page client-page"><ClientNavigation clientId={clientId} /><div className="page-heading"><div><p className="eyebrow">{t("CLIENT CONNECTION · #")}{clientId}</p>
    <h1>{t("Connect a client")}</h1><p className="muted">{t("Configuration readiness and the values the other system needs.")}</p></div>
    <Button variant="secondary" disabled={setup.isFetching} onClick={() => { void setup.refetch() }}><RefreshCw size={14} aria-hidden="true" />{t("Refresh readiness")}</Button></div>
    {setup.isFetching && <p role="status">{t("Loading client readiness…")}</p>}
    {setup.error && <p role="alert" className="error"><ErrorMessage message={setup.error.message || ''} /></p>}
    {data && <>
      <div className="client-setup-grid"><section className="submission-card" aria-label={t("Readiness")}>
        <div className="client-section-heading"><div><p className="eyebrow">{t("CONFIGURATION CHECKLIST")}</p><h2>{data.display_name}</h2><p className="muted client-key"><code>{data.client_key}</code></p></div>
          <span className="client-badge">{data.checks.filter(check => check.passed).length} / {data.checks.length} {t("checks")}</span></div>
        <p className={data.ready ? 'callout' : 'error'} role={data.ready ? undefined : 'alert'}>
          {data.ready
            ? t("Ready through {0}. This does not prove the other system can reach MASP.", connected.map(method => method.label).join(' and '))
            : blocking.length ? t("Not ready: {0} routing item(s) still need attention.", blocking.length)
              : t("Routing is complete, but no connection method is set up yet. Set up at least one below.")}</p>
        <ul className="client-checklist">{data.checks.map(check => <li key={check.key} className={check.passed ? 'client-check-pass' : 'client-check-fail'}>
          {check.passed ? <CheckCircle2 size={18} aria-hidden="true" /> : <CircleAlert size={18} aria-hidden="true" />}
          <div><strong>{t(check.label)}</strong><span className="muted">{t(check.detail)}</span>
            {!check.passed && <ClientPanelLink clientId={clientId} tab={check.key === 'client_enabled' ? 'settings' : 'profiles'}>
              {check.key === 'client_enabled' ? t("Review client settings") : t("Review scan profiles")}<ArrowRight size={12} aria-hidden="true" /></ClientPanelLink>}</div>
          <span className="client-check-status">{check.passed ? t("Ready") : t("Action needed")}</span></li>)}</ul>
        <h3 className="client-methods-title">{t("Connection methods")}</h3>
        <p className="muted client-note">{t("A client needs at least one. Methods it does not use can stay unset.")}</p>
        <ul className="client-methods">{data.methods.map(method => <li key={method.key} aria-label={t("{0} connection", method.label)}
          className={`client-method ${method.ready ? 'is-ready' : method.in_use ? 'is-broken' : 'is-unused'}`}>
          <div className="client-method-heading"><strong>{t(method.label)}</strong>
            <span className={`tag tag-dot ${method.ready ? 'tag-positive' : method.in_use ? 'tag-danger' : ''}`}>
              {method.ready ? t("Configured") : method.in_use ? t("Needs attention") : t("Not used")}</span></div>
          <p className="muted">{method.summary}</p>
          {(method.in_use || method.key === 'api') && <ul className="client-method-checks">{method.checks.map(check =>
            <li key={check.key} className={check.passed ? 'client-check-pass' : 'client-check-fail'}>
              {check.passed ? <CheckCircle2 size={15} aria-hidden="true" /> : <CircleAlert size={15} aria-hidden="true" />}
              <span><strong>{t(check.label)}</strong> <span className="muted">{t(check.detail)}</span></span></li>)}</ul>}
          {method.key === 'api' && !method.ready && <ClientPanelLink clientId={clientId} tab="credentials">{t("Manage credentials")}<ArrowRight size={12} aria-hidden="true" /></ClientPanelLink>}
          {method.key === 'manifest' && method.checks.some(check => check.key === 'manifest_grant' && !check.passed) &&
            <ClientPanelLink clientId={clientId} tab="storage">{t("Grant storage access")}<ArrowRight size={12} aria-hidden="true" /></ClientPanelLink>}
          {method.key !== 'api' && !method.in_use && <p className="muted client-method-hint">{method.checks[0]?.detail}</p>}
        </li>)}</ul>
        {data.managed && <p className="callout">{t("Managed compatibility client. Its routing follows deployment configuration rather than this profile.")}</p>}
      </section>

      <section className="submission-card" aria-label={t("Connection details")}>
        <p className="eyebrow">{t("INTEGRATION REFERENCE")}</p><h2>{t("Point the other system here")}</h2>
        <dl className="client-endpoints">
          <div><dt>{t("Submit a file")}</dt><dd><code>POST {data.scan_endpoint}</code></dd></div>
          <div><dt>{t("Poll a scan")}</dt><dd><code>GET {data.status_endpoint}</code></dd></div>
          <div><dt>{t("Large-file intake")}</dt><dd><code>POST {data.deferred_endpoint}</code></dd></div>
          <div><dt>{t("Authentication")}</dt><dd><code>{data.authorization_header}</code></dd></div>
          <div><dt>{t("ICAP gateway")}</dt><dd><Link to="/integrations/gateways">{t("Add a service path for")} <code>{data.client_key}</code></Link></dd></div>
        </dl>
        <p className="muted client-note">{t("A credential value is never shown after it is saved; MASP stores only its hash. Issue a new credential if the integration no longer has its token. ICAP uses the service path and allowed source IPs configured on the gateway page.")}</p>
      </section></div>

      <p className="muted">{t("Inspect profile routing, engine eligibility and recorded worker checks in")} <ClientPanelLink clientId={clientId} tab="overview">{t("Configuration overview")}</ClientPanelLink>.</p>

      <p className="muted client-note">{t("Readiness read")} <Timestamp value={data.generated_at} />{t(". Network reachability, TLS and firewall rules are outside MASP and are not checked here.")}</p>
    </>}
  </section>
}
