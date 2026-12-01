import { t } from '../lib/i18n'
import { Ban, BadgeCheck, ScanLine, ShieldAlert, ShieldCheck, ShieldOff, ShieldQuestion } from 'lucide-react'

const ALERT_LEVELS = new Set(['high', 'critical'])
const REVIEW_LEVELS = new Set(['medium', 'low'])

/** Human label for a recorded risk level, used by badges and filters. */
export const RISK_LABELS: Record<string, string> = {
  pending: t("Pending"), info: t("No detection"), metadata_only: t("Metadata only"),
  low: t("Low"), medium: t("Medium"), high: t("High"), critical: t("Critical"),
}

/** Recorded risk, shown so a detection is not just red text in a cell.
 *
 * The wording stays deliberately about what was *recorded*: a high score is not
 * a policy decision, and "No detection" is not proof of clean coverage — the
 * report is still where the decision lives. When engines failed or were
 * skipped, that is shown instead of a quiet "No detection". */
export function RiskBadge({ level, score, pending = false, failed = false, unavailable = null }: {
  level: string; score: number | null; pending?: boolean; failed?: boolean; unavailable?: number | null
}) {
  const normalized = (level || '').toLowerCase()
  // An unfinished scan has no recorded risk yet; saying "not scored" would read
  // as a finished result that produced nothing.
  if (pending) return <span className="risk-badge risk-badge-unscored">{t("Pending")}</span>
  // A failed scan has no outcome, whatever score an older record carries:
  // "No detection" beside "Failed" would read as a clean result.
  if (score === null || failed) return <span className="risk-badge risk-badge-unscored">{t("Not scored")}</span>
  const alert = ALERT_LEVELS.has(normalized)
  // Before scoring stopped adding points for a clean result, every clean scan
  // was recorded as "low" with 10 points. Nothing else could produce that pair.
  const noDetection = normalized === 'info' || (normalized === 'low' && score <= 10)
  if (!alert && unavailable) return <span className="risk-badge risk-badge-review"
    title={t(unavailable === 1 ? "{0} engine failed or was skipped. Open the report for coverage." : "{0} engines failed or were skipped. Open the report for coverage.", unavailable)}>
    <ShieldQuestion size={14} aria-hidden="true" /><strong>{t("Incomplete")}</strong>
    <span className="risk-badge-score">{t(unavailable === 1 ? "{0} engine did not run" : "{0} engines did not run", unavailable)}</span></span>
  if (noDetection) return <span className="risk-badge risk-badge-clear" title={t("No completed engine reported a detection. This is not an allow decision.")}>
    <ShieldCheck size={14} aria-hidden="true" /><strong>{t("No detection")}</strong></span>
  const review = REVIEW_LEVELS.has(normalized)
  return <span className={`risk-badge ${alert ? 'risk-badge-alert' : review ? 'risk-badge-review' : 'risk-badge-quiet'}`}>
    {alert && <ShieldAlert size={14} aria-hidden="true" />}
    {review && <ShieldQuestion size={14} aria-hidden="true" />}
    <strong>{RISK_LABELS[normalized] || normalized || 'unknown'}</strong>
    <span className="risk-badge-score">{score} / 100</span>
  </span>
}

/** A file the client's rules refused at intake. Shown beside the recorded risk,
 * never instead of it: not allowed is a policy outcome, not a malware detection. */
export function NotAllowedBadge({ label }: { label: string }) {
  return <span className="risk-badge risk-badge-refused" title={t("The client's rules refused this file. This is not a malware detection.")}>
    <Ban size={14} aria-hidden="true" /><strong>{t("Not allowed")}</strong><span className="risk-badge-score">{t(label)}</span></span>
}

/** A profile rule chose not to run antivirus on this file: a light check, or no scan at all.
 * Shown beside the recorded risk so a quiet result is never read as a full scan. */
export function RuleBadge({ action }: { action: string | null | undefined }) {
  if (action === 'light') return <span className="risk-badge risk-badge-review" title={t("A profile rule ran only File Type, Hash List or Static Metadata checks: no antivirus engine scanned this file.")}>
    <ScanLine size={14} aria-hidden="true" /><strong>{t("Light check only")}</strong></span>
  if (action === 'allow') return <span className="risk-badge risk-badge-review" title={t("A profile rule allowed this file without scanning it.")}>
    <ShieldOff size={14} aria-hidden="true" /><strong>{t("Not scanned")}</strong></span>
  return null
}

/** An administrator's exception let this exact file through. Shown beside the
 * recorded risk, never instead of it: the engines' findings stay as evidence. */
export function ExceptionBadge({ id }: { id: number | null | undefined }) {
  if (id === null || id === undefined) return null
  return <span className="risk-badge risk-badge-review" title={t("Allowed by exception #{0}. Engine results are kept as evidence; no detection alert was raised.", id)}>
    <BadgeCheck size={14} aria-hidden="true" /><strong>{t("Exception")}</strong><span className="risk-badge-score">#{id}</span></span>
}

/** True when a row should be called out in the list itself, not only in a cell. */
export function isAlertRisk(level: string): boolean {
  return ALERT_LEVELS.has((level || '').toLowerCase())
}
