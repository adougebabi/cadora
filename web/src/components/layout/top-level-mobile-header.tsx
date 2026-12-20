import type { ComponentProps, ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { Action } from '@/components/patterns'
import { Button } from '@/components/ui/button'

export function TopLevelMobileHeader({ title, back, search, action, testId }: {
  title: string
  back?: 'home' | 'previous'
  search?: ReactNode
  action?: ReactNode
  testId?: string
}) {
  const { t } = useTranslation()
  const router = useRouter()

  function goBack() {
    if (back === 'previous' && router.history.canGoBack()) return router.history.back()
    void router.navigate({ to: '/' })
  }

  return (
    <div className="pt-safe bg-(--bg-surface)">
      <header data-testid={testId} className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-(--border-default) px-4">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {back && (
            <Action variant="ghost" iconOnly aria-label={t('nav.back')} onClick={goBack}>
              <ArrowLeft aria-hidden />
            </Action>
          )}
          <h1 className={search ? 'sr-only' : 'truncate text-base font-semibold'} title={title}>{title}</h1>
          {search}
        </div>
        {action && <div className="flex shrink-0 items-center">{action}</div>}
      </header>
    </div>
  )
}

export function PageHeaderAction(props: Omit<ComponentProps<typeof Button>, 'size' | 'variant'>) {
  return <Button {...props} size="header" variant="ghost" />
}
