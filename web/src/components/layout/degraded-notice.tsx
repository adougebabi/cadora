import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { isMock } from '@/lib/backend'
import { DegradedTracker } from '@/lib/degraded'
import { useLive } from '@/lib/live'

const RECONNECT_TOAST_ID = 'live-reconnect'
const CONTROL_PLANE_TOAST_ID = 'control-plane-reconnect'

/**
 * Self-contained lightweight notice for control-plane timeouts, failures, and SSE disconnects.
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
      : t('state.overviewRetry')

  useEffect(() => {
    if (visible && snap.kind === 'stream') {
      toast.dismiss(CONTROL_PLANE_TOAST_ID)
      toast.loading(t('state.streamDetail'), { id: RECONNECT_TOAST_ID, duration: Number.POSITIVE_INFINITY })
    } else if (visible) {
      toast.dismiss(RECONNECT_TOAST_ID)
      toast.loading(t('state.errorDetail'), {
        id: CONTROL_PLANE_TOAST_ID,
        description: `草稿已保留，${t('state.overviewRetry')}`,
        duration: Number.POSITIVE_INFINITY,
      })
    } else {
      toast.dismiss(RECONNECT_TOAST_ID)
      toast.dismiss(CONTROL_PLANE_TOAST_ID)
    }
    return () => {
      toast.dismiss(RECONNECT_TOAST_ID)
      toast.dismiss(CONTROL_PLANE_TOAST_ID)
    }
  }, [snap.kind, t, visible])

  return (
    <p role="status" aria-live="polite" className="sr-only">{visible ? `${headline} ${retryLabel}` : ''}</p>
  )
}
