import { t } from '../lib/i18n'
import { ErrorMessage } from '../components/error-message'
import { useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Plus, RefreshCw } from 'lucide-react'
import { request, type Session } from '../lib/api'
import { sinceRecorded } from '../lib/utils'
import { Button } from '../components/ui/button'
import { Dialog } from '../components/ui/dialog'
import { UserManagement } from '../components/user-management'
import type { components } from '../lib/api.generated'

type User = components['schemas']['UserSummary']

function initials(user: User) {
  const source = (user.display_name || user.username).trim()
  const parts = source.split(/[\s._-]+/).filter(Boolean)
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : source.slice(0, 2)) || '?'
}

export default function Users({ session }: { session: Session }) {
  const [params, setParams] = useSearchParams()
  const after = params.get('after') || ''
  const secret = useRef<HTMLInputElement>(null)
  const sending = useRef(false)
  const [creating, setCreating] = useState(false)
  const [review, setReview] = useState<{ username: string; role: 'admin' | 'analyst' } | null>(null)
  const [busy, setBusy] = useState(false)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<User | null>(null)
  const users = useQuery({ queryKey: ['users', after],
    queryFn: ({ signal }) => request('/api/ui/v1/users', 'get', { query: new URLSearchParams(after ? { after } : {}), signal }),
    retry: false, staleTime: 0, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  const locked = busy || creating || editing !== null
  function clearSecret() { if (secret.current) secret.current.value = '' }
  function close() { if (!busy) { clearSecret(); setReview(null); setCreating(false) } }
  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const controls = event.currentTarget.elements
    setReview({ username: (controls.namedItem('username') as HTMLInputElement).value.trim(),
      role: (controls.namedItem('role') as HTMLSelectElement).value as 'admin' | 'analyst' })
  }
  async function create() {
    if (!review || sending.current) return
    sending.current = true; setBusy(true); setMessage(''); setError('')
    const password = secret.current?.value || ''
    clearSecret()
    try {
      const result = await request('/api/ui/v1/users', 'post', { csrf: session.csrf_token, body: { ...review, password } })
      setMessage(t("Local user #{0} created. Refresh the list to review accounts.", result.user_id))
    } catch (failure) {
      setError(t("{0} If the response was interrupted, the account may have been created. Refresh and check the user list before another attempt.", failure instanceof Error ? failure.message : 'Creation failed.'))
    } finally {
      setNeedsRefresh(true); setReview(null); setCreating(false); setBusy(false); sending.current = false
    }
  }
  return <section className="page management-page"><div className="page-heading"><div><p className="eyebrow">{t("ACCESS MANAGEMENT")}</p>
    <h1>{t("Operators")}</h1><p className="muted">{t("Local accounts and directory identities.")}</p></div>
    <div className="heading-actions">
      <Button variant="secondary" disabled={locked || users.isFetching} onClick={async () => {
        const result = await users.refetch(); if (!result.isError) setNeedsRefresh(false)
      }}><RefreshCw size={14} aria-hidden="true" />{t("Refresh users")}</Button>
      <Button disabled={locked || needsRefresh} onClick={() => { setMessage(''); setError(''); setCreating(true) }}>
        <Plus size={16} aria-hidden="true" />{t("New local user")}</Button></div></div>
    {message && <p role="status" className="callout">{t(message)}</p>}
    {error && <p role="alert" className="error"><ErrorMessage message={error} /></p>}
    {users.isPending && <p role="status">{t("Loading users…")}</p>}
    {users.error && <p role="alert" className="error"><ErrorMessage message={users.error.message || ''} /></p>}
    {needsRefresh && !users.error && <p className="muted">{t("Refresh users to load current accounts before another change.")}</p>}
    {!users.error && !needsRefresh && users.data && <>
      <div className="entity-toolbar"><h2>{t("Accounts")}</h2><p className="muted">{users.data.items.length} {t("on this page · directory roles and passwords are managed by the directory · change your own password in")} <Link to="/account">{t("Account")}</Link></p></div>
      {!users.data.items.length && <p className="empty">{t("No users on this page.")}</p>}
      <ul className="entity-list" aria-label={t("Users")}><li className="entity-header" aria-hidden="true"><span /><span>{t("User")}</span><span>{t("Activity")}</span><span>{t("Role and sign-in")}</span><span /></li>{users.data.items.map(user => {
        const self = user.id === session.user.id
        const directory = user.auth_source === 'ldap'
        const lastLogin = sinceRecorded(user.last_login_at)
        return <li key={user.id}><button type="button" className="entity-row" disabled={self || locked || users.isFetching}
          aria-label={self ? t("{0} (you)", user.username) : t("Manage user #{0}", user.id)}
          onClick={() => { clearSecret(); setEditing(user) }}>
          <span className={`entity-avatar ${user.role === 'admin' ? 'is-warning' : ''}`} aria-hidden="true">{initials(user)}</span>
          <span className="entity-identity"><strong>{user.username}{user.username_truncated ? '…' : ''}</strong>
            <small>{user.display_name ? `${user.display_name} · ` : ''}#{user.id}</small></span>
          <span className="entity-facts"><span>{t("Last login")} {lastLogin ? t("{0} ago", lastLogin) : t("never recorded")}</span>
            <span title={user.created_at}>{t("Created")} {sinceRecorded(user.created_at) ?? '—'} {t("ago")}</span></span>
          <span className="entity-badges">{self && <span className="tag tag-accent">{t("You")}</span>}
            <span className={`tag ${user.role === 'admin' ? 'tag-warning' : ''}`}>{user.role === 'admin' ? t("Administrator") : t("Analyst")}</span>
            <span className="tag">{directory ? t("LDAP — directory managed") : t("Local")}</span></span>
          <span className="entity-chevron">{!self && <ChevronRight size={16} aria-hidden="true" />}</span>
        </button></li>
      })}</ul>
      {Boolean(after || users.data.next_after) && <div className="history-pagination"><Button variant="secondary" disabled={locked || users.isFetching || !after} onClick={() => setParams({})}>{t("First page")}</Button>
        <Button variant="secondary" disabled={locked || users.isFetching || !users.data.next_after} onClick={() => setParams({ after: String(users.data!.next_after) })}>{t("Next page")}</Button></div>}
    </>}
    <Dialog open={creating} locked={busy} onOpenChange={open => { if (!open) close() }}
      title={review ? t("Create local user?") : t("New local user")}
      description={review ? t("Create {0} with {1} access. LDAP users must be managed in the directory.", review.username, review.role)
        : t("Local accounts sign in with a MASP password. Directory users appear here after their first sign-in.")}>
      {/* The form stays mounted through review so the password is sent only on confirmation, then cleared. */}
      <form onSubmit={prepare} hidden={review !== null} aria-label={t("Create local user")}><fieldset disabled={busy}>
        <label>{t("Username")}<input name="username" required maxLength={128} autoComplete="off" /></label>
        <label>{t("Role")}<select name="role" defaultValue="analyst"><option value="analyst">{t("Analyst")}</option><option value="admin">{t("Administrator")}</option></select></label>
        <label>{t("Initial password")}<input ref={secret} type="password" name="password" required minLength={8} maxLength={4096} autoComplete="new-password" /></label>
        <p className="muted">{t("At least 8 characters. The password is cleared on cancellation or submission and is never displayed in the confirmation.")}</p>
        <div className="report-actions"><Button type="button" variant="secondary" onClick={close}>{t("Cancel")}</Button><Button type="submit">{t("Review new user")}</Button></div>
      </fieldset></form>
      {review && <div className="report-actions"><Button variant="secondary" disabled={busy} onClick={close}>{t("Cancel")}</Button>
        <Button disabled={busy} onClick={() => { void create() }}>{busy ? t("Creating…") : t("Confirm creation")}</Button></div>}
    </Dialog>
    {editing && <UserManagement user={editing} session={session} onClose={() => setEditing(null)} onComplete={(receipt, failure) => {
      setEditing(null); setNeedsRefresh(true); setMessage(receipt); setError(failure)
    }} />}
  </section>
}
