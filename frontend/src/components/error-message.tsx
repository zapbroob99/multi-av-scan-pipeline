import { t } from '../lib/i18n'
import { useState } from 'react'
import { Button } from './ui/button'

/** Works for query errors and form receipts which preserve only Error.message. */
export function ErrorMessage({ message }: { message: string }) {
  const reference = /\[Request ID: ([A-Za-z0-9._:/-]{1,128})\]/.exec(message)
  const [copied, setCopied] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const plain = message.replace(/\s*\[Request ID: [A-Za-z0-9._:/-]{1,128}\]/, '')
  return <>{t(plain)}{reference && <> [Request ID: {reference[1]}]</>}{reference && <span className="error-reference">
    <Button type="button" variant="secondary" onClick={async () => {
      try { await navigator.clipboard.writeText(reference[1]); setCopied(reference[1]); setFailed(false) }
      catch { setFailed(true) }
    }}>{copied === reference[1] ? t("Request ID copied") : t("Copy request ID")}</Button>
    {failed && <span>{t("Copy unavailable. Select the request ID in the message to copy it.")}</span>}
  </span>}</>
}
