import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2, RotateCw, TriangleAlert } from 'lucide-react'
import { Action } from '@/components/patterns'
import { isMock } from '@/lib/backend'
import { DegradedTracker } from '@/lib/degraded'
import { useLive } from '@/lib/live'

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

  return (
    <div role="status" aria-live="polite" className={visible ? 'sticky top-0 z-30 shrink-0 bg-background/95 px-2 py-1.5 backdrop-blur-xs supports-[backdrop-filter]:bg-background/85 lg:static lg:bg-sidebar lg:px-3.5 lg:pt-2.5 lg:pb-0' : 'sr-only'}>
      {visible && (
        <div
          data-testid="degraded-notice"
          className="mx-auto flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border border-warning/35 bg-[color-mix(in_oklab,var(--pill-warning-bg)_65%,var(--card))] p-2 ps-3 text-[13px] text-foreground"
        >
          <div className="flex min-w-[13rem] flex-1 items-start gap-2 sm:items-center">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-(color:--pill-warning-fg) sm:mt-0" />
            <p className="min-w-0 flex-1 leading-snug text-pretty">
              <span className="font-medium">{headline}</span>
              <span className="block text-xs text-muted-foreground sm:ms-1.5 sm:inline sm:text-[13px]">{t('state.overviewRetry')}</span>
            </p>
          </div>
          <div className="ms-auto flex shrink-0 items-center gap-1.5">
            <Action
              variant="ghost"
              size="compact"
              onClick={tracker.collapse}
            >
              {t('state.collapse')}
            </Action>
            <Action
              variant="secondary"
              size="compact"
              disabled={snap.cooldownSeconds > 0}
              busy={snap.retrying}
              className="tabular-nums"
              onClick={() => void tracker.retry()}
            >
              {snap.retrying ? (
                <Loader2 data-icon="inline-start" className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RotateCw data-icon="inline-start" className="size-3.5" aria-hidden="true" />
              )}
              <span>{retryLabel}</span>
            </Action>
          </div>
        </div>
      )}
    </div>
  )
}
