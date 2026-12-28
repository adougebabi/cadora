import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Action, ModalDialog } from '@/components/patterns'
import { isMock } from '@/lib/backend'
import { DegradedTracker } from '@/lib/degraded'
import { useLive } from '@/lib/live'

const RECONNECT_TOAST_ID = 'live-reconnect'

/**
 * Self-contained top light notice for control-plane timeouts, failures, and SSE disconnects.
 * Keeps all subscriptions local so degraded state changes and backoff ticks never re-render the page.
 */
export function DegradedNotice() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [tracker] = useState(
    () =>
      new DegradedTracker({
        queryClient,
        trackLive: !isMock,
        getLive: () => useLive.getState().live,
        subscribeLive: (listener) => useLive.subscribe((state) => listener(state.live)),
      }),
  )

  useEffect(() => {
    tracker.start()
    return () => tracker.stop()
  }, [tracker])

  const snap = useSyncExternalStore(tracker.subscribe, tracker.getSnapshot, tracker.getSnapshot)
  const visible = snap.degraded && !snap.collapsed
  const headline = snap.kind === 'stream' ? t('state.streamDetail') : t('state.errorDetail')
  const retryLabel = snap.retrying
    ? t('state.retrying')
    : snap.cooldownSeconds > 0
      ? t('state.retryAfter', { seconds: snap.cooldownSeconds })
      : t('state.retry')

  useEffect(() => {
    if (visible && snap.kind === 'stream') {
      toast.loading(t('state.streamDetail'), { id: RECONNECT_TOAST_ID, duration: Number.POSITIVE_INFINITY })
    } else {
      toast.dismiss(RECONNECT_TOAST_ID)
    }
    return () => { toast.dismiss(RECONNECT_TOAST_ID) }
  }, [snap.kind, t, visible])

  return (
    <>
      <p role="status" aria-live="polite" className="sr-only">{visible ? `${headline} ${retryLabel}` : ''}</p>
      <ModalDialog open={visible && snap.kind !== 'stream'} onOpenChange={open => { if (!open) tracker.collapse() }} role="alertdialog" title="连接中断"
        className="[&_[data-slot=dialog-footer]]:mt-(--ui-space-8)"
        footer={<>
          <Action variant="secondary" onClick={tracker.collapse}>稍后</Action>
          <Action variant="primary" disabled={snap.cooldownSeconds > 0} busy={snap.retrying} className="tabular-nums" onClick={() => void tracker.retry()}>
            {snap.retrying ? <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden="true" /> : null}
            重新连接
          </Action>
        </>}>
        <div data-testid="degraded-notice" className="grid gap-(--ui-space-20)">
          <p className="text-(length:--ui-text-chat) leading-relaxed text-(--ui-ink-2)">{headline} 草稿已保留，连接恢复后可以继续编辑。</p>
          <p className="text-(length:--ui-text-detail) text-(--iris-muted) tabular-nums">{snap.retrying ? t('state.retrying') : snap.cooldownSeconds > 0 ? `${snap.cooldownSeconds} 秒后再次尝试` : t('state.overviewRetry')}</p>
        </div>
      </ModalDialog>
    </>
  )
}
