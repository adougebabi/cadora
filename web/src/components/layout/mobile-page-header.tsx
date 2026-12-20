import type { ComponentProps, ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ChevronDown } from 'lucide-react'
import { Action } from '@/components/patterns'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

export function MobilePageHeader({ title, subtitle, titleMenu, actions, search, back = 'previous', testId }: {
  title: string
  subtitle?: string
  titleMenu?: { label: string; items: ReactNode; testId?: string }
  actions?: ReactNode
  search?: ReactNode
  back?: false | 'home' | 'previous' | { label: string; onClick: () => void }
  testId?: string
}) {
  const { t } = useTranslation()
  const router = useRouter()
  const backLabel = typeof back === 'object' ? back.label : t('nav.back')
  const goBack = typeof back === 'object' ? back.onClick : () => {
    if (back === 'previous' && router.history.canGoBack()) return router.history.back()
    void router.navigate({ to: '/' })
  }

  return (
    <div className="pt-safe sticky top-0 z-20 shrink-0 bg-(--bg-surface)">
      <header data-mobile-page-header data-testid={testId}
        className="flex h-12 min-w-0 items-center gap-2 border-b border-(--border-default) bg-(--bg-surface) px-4">
        {back && (
          <Action variant="ghost" iconOnly aria-label={backLabel} onClick={goBack}>
            <ArrowLeft aria-hidden />
          </Action>
        )}
        <div className="relative flex min-w-0 flex-1 flex-col justify-center" data-mobile-header-titles>
          <h1 className={cn('flex min-w-0 items-center gap-1 text-base leading-5 font-semibold', search && 'sr-only')} title={title} data-mobile-header-title>
            <span className="min-w-0 truncate">{title}</span>
            {titleMenu && <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
          </h1>
          {subtitle && <p className="truncate text-xs leading-4 text-muted-foreground" title={subtitle}>{subtitle}</p>}
          {search}
          {titleMenu && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Action variant="ghost" className="absolute inset-x-0 top-1/2 -translate-y-1/2 bg-transparent!" />}
                aria-label={titleMenu.label}
                data-testid={titleMenu.testId}
                title={title}
              />
              <DropdownMenuContent className="w-48 rounded-xl p-1.5">
                {titleMenu.items}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {actions && <div className="inline-flex shrink-0 items-center" data-mobile-header-actions>{actions}</div>}
      </header>
    </div>
  )
}

export function PageHeaderAction(props: Omit<ComponentProps<typeof Button>, 'size' | 'variant'>) {
  return <Button {...props} size="header" variant="ghost" />
}
