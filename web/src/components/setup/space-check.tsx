import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RotateCw } from 'lucide-react'
import { toast } from 'sonner'
import { Action } from '@/components/patterns'
import { useRecheck } from '@/lib/queries'
import { ApiError } from '@/lib/http'
import type { ProjectCheck } from '@/lib/types'

/** The server concludes at the timeout; past this much more, the page has lost touch with the server. */
const GRACE_MS = 4000

/**
 * A check as it stands now: while pending it counts the seconds waited, and when the server's conclusion never
 * reaches the page it ends as a failure here, so nothing stays 「检查中」. receivedAt: when the check was read.
 */
export function useSettledCheck(check: ProjectCheck, receivedAt: number): { check: ProjectCheck; waited: number } {
  const { t } = useTranslation()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!check.pending) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [check.pending])
  const waitedMs = check.waitedMs + Math.max(0, now - receivedAt)
  if (check.pending && waitedMs > check.timeoutMs + GRACE_MS) {
    return { check: { ...check, pending: false, items: [], failure: { code: 'unreachable', message: t('onboard.unreachable') } }, waited: 0 }
  }
  return { check, waited: Math.floor(Math.min(waitedMs, check.timeoutMs) / 1000) }
}

/** Checks one space again: 「重试」 after a check without an answer, 「重新检查」 otherwise. */
export function RecheckSpace({ projectId, check }: { projectId: string; check: ProjectCheck }) {
  const { t } = useTranslation()
  const recheck = useRecheck(projectId)
  return (
    <Action variant="secondary" size="compact" busy={recheck.isPending} disabled={recheck.isPending} onClick={() => recheck.mutate(check.spaceId, {
      onSuccess: () => toast.success(t('onboard.recheckStarted')),
      onError: error => toast.error(error instanceof ApiError ? error.message : t('onboard.recheckFailed')),
    })}>
      {!recheck.isPending && <RotateCw />}{t(check.failure ? 'onboard.retryCheck' : 'onboard.recheck')}
    </Action>
  )
}
