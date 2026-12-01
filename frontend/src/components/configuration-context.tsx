import { t } from '../lib/i18n'
import type { components } from '../lib/api.generated'

type Context = components['schemas']['ConfigurationContext']

/** Shared, collapsed provenance keeps the primary form readable. */
export function ConfigurationContext({ context, title = t("Scope and application") }: { context?: Context; title?: string }) {
  if (!context) return null
  return <div className="configuration-context">
    {context.state !== 'resolved' && <p role="status" className="callout">{t(context.note) || t("Configuration {0}.", t(context.state))}</p>}
    <details><summary>{title}</summary>
      <dl><dt>{t("Source")}</dt><dd>{t(context.source)}</dd>
        <dt>{t("Affects")}</dt><dd>{t(context.scope)}</dd>
        <dt>{t("Takes effect")}</dt><dd>{t(context.applies)}</dd>
        <dt>{t("Change at")}</dt><dd>{t(context.edit_at)}</dd>
        <dt>{t("Restart")}</dt><dd>{t(context.restart)}</dd></dl>
      {context.state === 'resolved' && context.note && <p className="muted">{t(context.note)}</p>}
    </details>
  </div>
}
