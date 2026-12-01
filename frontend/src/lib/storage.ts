import { t } from './i18n'
import type { components } from './api.generated'

type Schemas = components['schemas']
export type StorageOverview = Schemas['StorageOverview']
export type LocationSummary = Schemas['LocationSummary']
export type LocationDetail = Schemas['LocationDetail']
export type StorageObject = Schemas['StorageObject']
export type StorageFinding = Schemas['StorageFinding']
export type StoragePolicy = Schemas['StoragePolicy']
export type StorageOptions = Schemas['StorageOptions']
export type ObjectState = StorageObject['state']

/** Every state is shown as what it means. "Light check passed" is deliberately
 * not "clean": a light check never runs an antivirus engine. */
export const STATE_LABELS: Record<ObjectState, string> = {
  waiting: t("Waiting to settle"),
  changed: t("Changed, waiting to settle"),
  light_passed: t("Light check passed (not antivirus scanned)"),
  light_detected: t("Detected or blocked by a rule"),
  allowed: t("Allowed by a rule (not scanned)"),
  full_pending: t("Awaiting antivirus scan"),
  unreadable: t("Unreadable"),
  removed: t("Removed"),
}

export const STATE_ORDER: ObjectState[] = ['light_detected', 'full_pending', 'light_passed', 'allowed', 'waiting', 'changed', 'unreadable', 'removed']

export const KIND_LABELS: Record<StorageFinding['kind'], string> = {
  rule_block: t("Blocked by a profile rule"),
  type_mismatch: t("Extension does not match content"),
  hash_block: t("Hash on blocklist"),
  // Findings recorded under folder settings from before profile rules.
  type_policy: t("Content type not permitted (earlier settings)"),
  archive_policy: t("Archive not permitted (earlier settings)"),
}

export const FAMILY_LABELS: Record<string, string> = {
  executable: t("Executables (PE, ELF, Mach-O, Java class, shortcut)"),
  script: t("Scripts (by extension or #! header)"),
  archive: t("Archives (zip, 7z, rar, gzip, tar, cab)"),
  office: t("Office documents (OOXML, legacy Office, RTF)"),
  pdf: 'PDF',
  image: t("Images (PNG, JPEG, GIF, BMP)"),
  markup: 'XML',
  unrecognized: t("Unrecognized (plain text, CSV, other data)"),
}

export function formatBytes(value: number) {
  if (value < 1024) return `${value} B`
  const units = ['KiB', 'MiB', 'GiB', 'TiB']
  let size = value / 1024, unit = 0
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1 }
  return `${size >= 10 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`
}

export function locationPath(location: { backend_key: string; prefix: string }) {
  return `${location.backend_key}:/${location.prefix}`
}
