import { t } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { formatTimestamp } from '../lib/utils'
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Cpu, Plus, Search, RefreshCw, Settings2, Trash2, FlaskConical, FileCode2 } from 'lucide-react'
import { request, pollInterval, type Adapter, type Engine, type Health, type Session } from '../lib/api'
import { Button } from '../components/ui/button'
import { EngineIcon } from '../components/engine-icon'
import { Dialog } from '../components/ui/dialog'
import { formatBytes } from '../lib/storage'
import { EngineUsage, EngineUsageDisclosure } from '../components/engine-usage'
import { YaraPackageManager } from '../components/yara-package-manager'

/** Operator wording for stored choice values; the value sent to the server stays the key. */
const CHOICE_LABELS: Record<string, Record<string, string>> = {
  mode: { clamd: t("clamd service (network)"), cli: t("Command line (clamscan)") },
  execution_mode: { powershell: 'PowerShell', mpcmdrun: 'MpCmdRun.exe' },
  default_scan_type: { custom: t("Custom: the submitted file"), quick: t("Quick"), full: t("Full") },
  mismatch_action: { report: t("Report: record a finding only"), detect: t("Detect: mark the file detected") },
}
const BOOLEAN_LABELS: Record<string, string> = { true: t("Yes"), false: t("No") }

function choiceLabel(field: string, value: string) {
  return CHOICE_LABELS[field]?.[value] ?? BOOLEAN_LABELS[value] ?? value
}

/** A byte count typed into a number field, restated in readable units. */
function byteHint(key: string, raw: string | undefined) {
  if (!key.endsWith('_bytes') || !raw?.trim()) return ''
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) return ''
  return value === 0 ? t("= no limit") : `= ${formatBytes(value)}`
}

export function ConfigFields({ adapter, values, onChange, editing = false }: {
  adapter: Adapter; values: Record<string, string>; onChange: (key: string, value: string) => void; editing?: boolean
}) {
  return <div className="field-grid">{adapter.fields.filter(field => {
    if (adapter.key !== 'clamav') return true
    if (['host', 'port'].includes(field.key)) return values.mode === 'clamd'
    if (field.key === 'command') return values.mode === 'cli'
    return true
  }).map(field => {
    const helpId = `engine-field-${field.key}-help`
    const help = [field.secret && editing ? t("Leave blank to keep the saved key.") : t(field.help_text), byteHint(field.key, values[field.key])].filter(Boolean).join(' ')
    // Help sits outside the label so the control's accessible name stays exactly the field label.
    return <div className="field-with-help" key={field.key}><label>
      {t(field.label)}
      {field.choices.length ? <select value={values[field.key] || ''} required aria-describedby={help ? helpId : undefined} onChange={e => onChange(field.key, e.target.value)}>
        <option value="">{t("Choose…")}</option>
        {field.choices.map(value => <option key={value} value={value}>{choiceLabel(field.key, value)}</option>)}
      </select> : <input type={field.secret ? 'password' : field.field_type === 'number' ? 'number' : 'text'}
        value={values[field.key] || ''} placeholder={field.default} required={!(field.secret && editing)}
        autoComplete={field.secret ? 'new-password' : 'off'} maxLength={4096} aria-describedby={help ? helpId : undefined}
        onChange={e => onChange(field.key, e.target.value)} />}
    </label>{help && <small id={helpId} className="field-help">{t(help)}</small>}</div>
  })}</div>
}

function RuleManager({ engine, session }: { engine: Engine; session: Session }) {
  const client = useQueryClient()
  const [error, setError] = useState('')
  const [filename, setFilename] = useState('')
  const [content, setContent] = useState('')
  const params = { instance_id: engine.id }, csrf = session.csrf_token
  const query = useQuery({ queryKey: ['rules', engine.id], queryFn: ({ signal }) => request('/api/ui/v1/engines/{instance_id}/rules', 'get', { params, signal }) })
  const mutation = useMutation({ mutationFn: (action: () => Promise<unknown>) => action(), onSuccess: () => {
    void client.invalidateQueries({ queryKey: ['rules', engine.id] })
    void client.invalidateQueries({ queryKey: ['engines'] })
  } })
  async function act(task: () => Promise<unknown>) {
    setError('')
    try { await mutation.mutateAsync(task); return true }
    catch (e) { setError((e as Error).message); return false }
  }
  return <div className="rules-panel">
    <YaraPackageManager instanceId={engine.id} session={session} />
    <h3>{t("Local rule files")}</h3>
    <p className="muted">{t("These files apply when no rule package is active.")}</p>
    <p className="callout">{t("Rules are managed on the MASP host. Remote workers still require the configured rules to be deployed to their own host.")}</p>
    {(error || query.error) && <p className="error" role="alert"><ErrorMessage message={error || query.error?.message || ''} /></p>}
    {query.isPending && <p role="status">{t("Loading rules…")}</p>}
    <ul className="rule-list">{query.data?.rules.map(rule => <li key={rule.name}><span>{rule.name}<small>{rule.enabled ? t("Enabled") : t("Disabled")} · {rule.size_bytes} {t("bytes")}</small></span>
      <Button variant="secondary" disabled={mutation.isPending} onClick={() => void act(() => request('/api/ui/v1/engines/{instance_id}/rules/{name}/toggle', 'post', { params: { ...params, name: rule.name }, csrf }))}>{t("Toggle")}</Button>
      <Button variant="destructive" disabled={mutation.isPending} onClick={() => {
        if (window.confirm(t("Delete rule {0}? This removes the file from MASP.", rule.name))) void act(() => request('/api/ui/v1/engines/{instance_id}/rules/{name}', 'delete', { params: { ...params, name: rule.name }, csrf }))
      }}>{t("Delete")}</Button></li>)}</ul>
    <form onSubmit={async e => { e.preventDefault(); if (await act(() => request('/api/ui/v1/engines/{instance_id}/rules', 'post', { params, csrf, body: { filename, content } }))) { setFilename(''); setContent('') } }}>
      <label>{t("Rule file (UTF-8, up to 96 KiB)")}<input type="file" accept=".yar,.yara" onChange={async e => {
        const file = e.target.files?.[0]; if (!file) return
        if (file.size > 96 * 1024) { setError(t("Rule exceeds the 96 KiB console limit.")); return }
        try { setContent(await file.text()); setFilename(file.name); setError('') } catch { setError(t("Unable to read this rule file.")) }
      }} /></label>
      <label>{t("Filename")}<input value={filename} onChange={e => setFilename(e.target.value)} placeholder="rules.yar" required /></label>
      <label>{t("Rule source")}<textarea value={content} onChange={e => setContent(e.target.value)} required rows={7} /></label>
      <p className="muted">{t("Saving an existing filename replaces its content. Saving does not prove the rules compile; run an engine check.")}</p>
      <Button disabled={mutation.isPending}>{mutation.isPending ? t("Saving…") : t("Save rule")}</Button>
    </form>
  </div>
}

/** Adapters that run inside MASP itself and have no external service to check. */
const BUILT_IN_ADAPTERS = new Set(['static_metadata', 'file_type', 'hash_list'])

export default function Engines({ session }: { session: Session }) {
  const client = useQueryClient()
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Engine | null>(null)
  const [deleting, setDeleting] = useState<Engine | null>(null)
  const [usage, setUsage] = useState<Engine | null>(null)
  const [rulesEngine, setRulesEngine] = useState<Engine | null>(null)
  const [placement, setPlacement] = useState<{ engine: Engine; poolId: number | null } | null>(null)
  const [adapterKey, setAdapterKey] = useState('')
  const [name, setName] = useState('')
  const [config, setConfig] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null)
  const [formError, setFormError] = useState('')
  const [localChecks, setLocalChecks] = useState<Record<number, Health>>({})
  const query = useQuery({ queryKey: ['engines'], queryFn: ({ signal }) => request('/api/ui/v1/engines', 'get', { signal }),
    refetchInterval: query => pollInterval(query.state.data), refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  })
  const mutation = useMutation({ mutationFn: (task: () => Promise<unknown>) => task() })
  const inventory = query.data
  const selected = inventory?.adapters.find(a => a.key === adapterKey)
  const csrf = session.csrf_token

  async function perform(task: () => Promise<unknown>, message: string) {
    setNotice(null); setFormError('')
    // Cancel older GETs so an old successful probe cannot overwrite a newly requested one.
    await client.cancelQueries({ queryKey: ['engines'] })
    try {
      await mutation.mutateAsync(task)
      setNotice({ error: false, text: message })
      await client.invalidateQueries({ queryKey: ['engines'] })
      return true
    } catch (e) {
      const text = (e as Error).message
      setNotice({ error: true, text }); setFormError(text); return false
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!selected) return
    const success = await perform(() => editing
      ? request('/api/ui/v1/engines/{instance_id}/config', 'put', { params: { instance_id: editing.id }, csrf, body: { config } })
      : request('/api/ui/v1/engines', 'post', { csrf, body: { adapter_key: selected.key, display_name: name, config } }),
      editing ? t("Settings saved. Previous health was invalidated; a new worker check is required.") : t("Engine instance created. Connection health has not yet been verified."))
    if (success) {
      if (editing) setLocalChecks(previous => { const next = { ...previous }; delete next[editing.id]; return next })
      setAdding(false); setEditing(null)
    }
  }
  function edit(engine: Engine) {
    setEditing(engine); setAdapterKey(engine.adapter_key); setConfig(engine.config); setName(engine.display_name); setFormError('')
  }
  async function check(engine: Engine, adapter: Adapter) {
    let result: Health | undefined
    const success = await perform(async () => {
      result = await request('/api/ui/v1/engines/{instance_id}/checks', 'post', { params: { instance_id: engine.id }, csrf })
    }, t("Worker check requested. Waiting for the worker result; this is not a connection success."))
    if (success && result) {
      if (adapter.capabilities.deployment !== 'worker') {
        setLocalChecks(previous => ({ ...previous, [engine.id]: result! }))
        setNotice({ error: !result.ok, text: result.detail })
      } else if (result.state === 'unavailable') setNotice({ error: true, text: result.detail })
    }
  }
  if (query.isPending) return <section className="page"><h1>{t("Engine deployments")}</h1><div className="skeleton" role="status">{t("Loading engine inventory…")}</div></section>
  if (!inventory) return <section className="page"><h1>{t("Engines unavailable")}</h1><p role="alert" className="error"><ErrorMessage message={query.error?.message || ''} /></p><Button onClick={() => void query.refetch()}>{t("Retry")}</Button></section>
  const engines = inventory.engines.filter(e => `${e.display_name} ${e.adapter_key}`.toLowerCase().includes(search.toLowerCase()))
  return <section className="page">
    <div className="page-heading"><div><p className="eyebrow">{t("SCAN INFRASTRUCTURE")}</p><h1>{t("Engine deployments")}</h1><p className="muted">{t("Configure your engines. Verify their health. Keep every scan accountable.")}</p></div>
      <Button onClick={() => { setAdding(true); setEditing(null); setAdapterKey(''); setName(''); setConfig({}); setFormError('') }}><Plus size={17} />{t("Add engine")}</Button></div>
    <div className="stats-row"><div><span>{t("Configured")}</span><strong>{inventory.engines.length}</strong></div><div><span>{t("Enabled")}</span><strong>{inventory.engines.filter(e => e.enabled).length}</strong></div><div><span>{t("Needs attention")}</span><strong>{inventory.engines.filter(e => e.enabled && ['failed', 'unavailable'].includes(e.health.state)).length}</strong></div></div>
    {notice && <div role={notice.error ? 'alert' : 'status'} className={notice.error ? 'notice error' : 'notice'}>{notice.error ? <ErrorMessage message={notice.text} /> : notice.text}</div>}
    {query.error && <div className="notice error" role="alert">{t("Inventory refresh failed. Displayed results may be stale:")} <ErrorMessage message={query.error.message || ''} /></div>}
    <div className="toolbar"><label className="search"><Search size={18} /><input aria-label={t("Search engines")} placeholder={t("Search engine deployments…")} value={search} onChange={e => setSearch(e.target.value)} /></label>
      <Button variant="secondary" disabled={query.isFetching || mutation.isPending} onClick={() => void query.refetch()}><RefreshCw size={16} />{query.isFetching ? t("Refreshing…") : t("Refresh")}</Button></div>
    {!engines.length && <div className="empty"><Cpu size={36} /><h2>{inventory.engines.length ? t("No matching deployments") : t("Your first engine starts here")}</h2><p className="muted">{t("Add a named adapter instance and explicitly configure its runtime.")}</p></div>}
    <div className="engine-grid">{engines.map(engine => {
      const adapter = inventory.adapters.find(a => a.key === engine.adapter_key)!
      const health = engine.enabled ? localChecks[engine.id] || engine.health : engine.health
      return <article className="engine-card" key={engine.id}>
        <div className="card-heading"><div className="engine-icon"><EngineIcon adapterKey={engine.adapter_key} /></div><div><h2>{engine.display_name}</h2><p className="muted">{t(adapter.label)} <span>· #{engine.id}</span></p></div><span className={`health-pill health-${health.state}`}>{t(health.state)}</span></div>
        <div className="tags"><span>{t(adapter.support_state)}</span><span>{adapter.capabilities.deployment}</span>{adapter.capabilities.consumes_external_quota && <span>{t("External quota · manual only")}</span>}</div>
        <p className="health-detail">{t(health.detail)}</p><p className="checked-at">{health.checked_at ? t("Last checked {0}", formatTimestamp(health.checked_at)) : BUILT_IN_ADAPTERS.has(engine.adapter_key) ? t("Built-in analyzer; no connection check required.") : t("No verified check timestamp")}</p>
        <label className="placement">{t("Worker pool")}<select aria-label={t("Worker pool for {0}", engine.display_name)} disabled={mutation.isPending} value={engine.pool_id ?? ''} onChange={e => setPlacement({ engine, poolId: e.target.value ? Number(e.target.value) : null })}>
          <option value="">{t("Any worker that runs this engine")}</option>{inventory.pools.map(pool => <option value={pool.id} key={pool.id}>{pool.name}{pool.enabled ? '' : t(" (disabled)")}</option>)}
        </select></label>
        <div className="card-actions"><Button variant="secondary" disabled={mutation.isPending || !engine.enabled} onClick={() => void check(engine, adapter)}><FlaskConical size={16} />{t("Request health check")}</Button>
          <Button variant="secondary" disabled={mutation.isPending} onClick={() => edit(engine)} aria-label={t("Settings for {0}", engine.display_name)}><Settings2 size={16} />{t("Settings")}</Button>
          <Button variant="secondary" disabled={mutation.isPending} onClick={() => setUsage(engine)} aria-label={t("Profiles using {0}", engine.display_name)}>{t("Used by")}</Button>
          {adapter.capabilities.supports_rules && <Button variant="secondary" onClick={() => setRulesEngine(engine)}><FileCode2 size={16} />{t("Rules")}</Button>}
        </div><div className="card-footer"><Button variant="secondary" disabled={mutation.isPending} onClick={() => void perform(() => request('/api/ui/v1/engines/{instance_id}/enabled', 'put', { params: { instance_id: engine.id }, csrf, body: { enabled: !engine.enabled } }), `${engine.display_name} ${engine.enabled ? 'disabled' : 'enabled'}.`)}>{engine.enabled ? t("Disable") : t("Enable")}</Button>
          <Button variant="destructive" disabled={mutation.isPending} onClick={() => setDeleting(engine)} aria-label={t("Remove {0}", engine.display_name)}><Trash2 size={15} /></Button></div>
      </article>
    })}</div>
    <Dialog open={adding || !!editing} onOpenChange={open => { if (!open && !mutation.isPending) { setAdding(false); setEditing(null) } }} title={editing ? t("Configure {0}", editing.display_name) : t("Add engine deployment")} description={t("Select a vendor adapter and supply its configuration. Suggested values are placeholders, not saved defaults.")}>
      {!editing && <div className="adapter-picker">{inventory.adapters.filter(a => a.capabilities.allows_multiple_instances || !inventory.engines.some(e => e.adapter_key === a.key)).map(adapter =>
        <button key={adapter.key} type="button" aria-label={`${adapter.label} ${adapter.support_state}`} aria-pressed={adapterKey === adapter.key} onClick={() => { setAdapterKey(adapter.key); setConfig({}); setFormError('') }}><EngineIcon adapterKey={adapter.key} size={18} /><strong>{t(adapter.label)}</strong><small>{t(adapter.support_state)}</small></button>)}</div>}
      {selected && <form onSubmit={save}><p className="callout">{t(selected.description)}</p>
        {!editing && <label>{t("Deployment name")}<input value={name} onChange={e => setName(e.target.value)} maxLength={128} placeholder={t("e.g. Defender Windows Pool A")} required /></label>}
        <ConfigFields adapter={selected} values={config} editing={!!editing?.has_secret} onChange={(key, value) => setConfig(previous => ({ ...previous, [key]: value }))} />
        {formError && <p role="alert" className="error"><ErrorMessage message={formError} /></p>}
        <div className="dialog-actions"><Button variant="secondary" type="button" disabled={mutation.isPending} onClick={() => { setAdding(false); setEditing(null) }}>{t("Cancel")}</Button><Button disabled={mutation.isPending}>{mutation.isPending ? t("Saving…") : editing ? t("Save settings") : t("Create deployment")}</Button></div>
      </form>}
    </Dialog>
    <Dialog open={!!deleting} onOpenChange={open => { if (!open && !mutation.isPending) setDeleting(null) }} title={t("Remove engine deployment?")} description={t("Historical jobs keep their original identity. Jobs from this instance will not be rebound to another deployment.")}>
      {deleting && !mutation.isPending && <EngineUsageDisclosure key={deleting.id} instanceId={deleting.id} />}
      {formError && <p role="alert" className="error"><ErrorMessage message={formError} /></p>}
      <p>{t("Remove")} <strong>{deleting?.display_name}</strong>?</p><div className="dialog-actions"><Button variant="secondary" onClick={() => setDeleting(null)}>{t("Cancel")}</Button><Button variant="destructive" disabled={mutation.isPending} onClick={async () => {
        if (deleting && await perform(() => request('/api/ui/v1/engines/{instance_id}', 'delete', { params: { instance_id: deleting.id }, csrf }), t("Engine deployment removed."))) setDeleting(null)
      }}>{t("Remove deployment")}</Button></div>
    </Dialog>
    <Dialog open={!!placement} onOpenChange={open => { if (!open && !mutation.isPending) setPlacement(null) }} title={t("Change worker pool?")}
      description={placement ? t("{0} will run on {1}. Its health is checked again.", placement.engine.display_name, placement.poolId === null ? 'any worker that runs this engine' : `the ${inventory.pools.find(pool => pool.id === placement.poolId)?.name ?? `pool #${placement.poolId}`} pool only`) : ''}>
      {placement && !mutation.isPending && <EngineUsageDisclosure key={placement.engine.id} instanceId={placement.engine.id} />}
      <div className="dialog-actions"><Button variant="secondary" disabled={mutation.isPending} onClick={() => setPlacement(null)}>{t("Cancel")}</Button><Button disabled={mutation.isPending} onClick={async () => {
        if (placement && await perform(() => request('/api/ui/v1/engines/{instance_id}/placement', 'put', { params: { instance_id: placement.engine.id }, csrf, body: { pool_id: placement.poolId } }), t("Worker pool saved. Health will be checked again."))) setPlacement(null)
      }}>{mutation.isPending ? t("Saving…") : t("Change worker pool")}</Button></div>
    </Dialog>
    <Dialog open={!!rulesEngine} onOpenChange={open => { if (!open) setRulesEngine(null) }} title={t("YARA rules")} description={t("Validate and activate rule packages or manage this instance's local rules.")}>{rulesEngine && <RuleManager engine={rulesEngine} session={session} />}</Dialog>
    <Dialog open={!!usage} onOpenChange={open => { if (!open) setUsage(null) }} title={usage ? t("Profiles using {0}", usage.display_name) : t("Engine references")}
      description={t("Inspect current dependencies before changing an engine. This view makes no changes.")}>{usage && <EngineUsage key={usage.id} instanceId={usage.id} />}</Dialog>
  </section>
}
