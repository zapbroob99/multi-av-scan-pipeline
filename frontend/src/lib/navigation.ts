import { t } from './i18n'
/** One task map drives the rail, section navigation and location trail. */
export type NavigationItem = { to: string; label: string; admin?: boolean; prefixes?: string[] }
export type NavigationArea = { id: string; label: string; admin?: boolean; items: NavigationItem[] }
export const NAVIGATION: NavigationArea[] = [
  { id: 'scans', label: t("Scans"), items: [
    { to: '/dashboard', label: t("Manual scans"), prefixes: ['/scans/', '/batches/', '/files/'] },
    { to: '/api-ledger', label: t("Integration scans") },
    { to: '/scans/new', label: t("Submit sample") },
    { to: '/hash-scan', label: t("Hash lookup") },
  ] },
  { id: 'integrations', label: t("Integrations"), admin: true, items: [
    { to: '/service-clients', label: t("Connected systems") },
    { to: '/integrations/gateways', label: t("ICAP gateways") },
  ] },
  { id: 'storage', label: t("Storage"), items: [
    { to: '/storage', label: t("Watched folders"), prefixes: ['/storage/locations/'] },
    { to: '/storage/access', label: t("Sources & access"), admin: true },
    { to: '/storage/intake', label: t("File intake"), admin: true },
    { to: '/storage/findings', label: t("Folder findings") },
  ] },
  { id: 'policies', label: t("Policies"), admin: true, items: [
    { to: '/policies/profiles', label: t("Scan profiles") },
    { to: '/engines/hash-list', label: t("Hash list") },
    { to: '/engines/exceptions', label: t("File exceptions") },
  ] },
  { id: 'infrastructure', label: t("Scan infrastructure"), admin: true, items: [
    { to: '/system/overview', label: t("Health & overview") },
    { to: '/engines', label: t("Engines") },
    { to: '/system', label: t("Workers") },
    { to: '/system/pools', label: t("Worker groups") },
    { to: '/system/runtime', label: t("Runtime & queue") },
  ] },
  { id: 'administration', label: t("Administration"), admin: true, items: [
    { to: '/administration/connections', label: t("Directory sign-in") },
    { to: '/users', label: t("Operators") },
    { to: '/scan-policy', label: t("Limits & API behavior") },
    { to: '/administration/notifications', label: t("Notifications") },
    { to: '/system/retention', label: t("Retention & cleanup") },
    { to: '/audit', label: t("Audit trail") },
  ] },
]

export function navigationFor(path: string) {
  if (path === '/system/delivery') return null // Ambiguous former page: choose its new task destination.
  for (const area of NAVIGATION) {
    const item = area.items.find(item => item.to === path)
    if (item) return { area, item }
  }
  const candidates = NAVIGATION.flatMap(area => area.items.flatMap(item => [item.to + '/', ...(item.prefixes ?? [])]
    .filter(prefix => path.startsWith(prefix)).map(prefix => ({ area, item, length: prefix.length }))))
  return candidates.sort((a, b) => b.length - a.length)[0] ?? null
}

export function visibleNavigation(admin: boolean) {
  return NAVIGATION.filter(area => admin || !area.admin).map(area => ({ ...area, items: area.items.filter(item => admin || !item.admin) }))
}

export function locationTrail(path: string): [string, string] {
  if (path === '/account') return [t("Personal"), t("Account")]
  if (path === '/about') return [t("Personal"), t("About")]
  if (path === '/system/delivery') return [t("Help"), t("Connection and delivery monitoring")]
  if (path === '/configuration') return [t("Help"), t("Configuration guide")]
  const match = navigationFor(path)
  return match ? [match.area.label, match.item.label] : ['MASP', t("Workspace")]
}
