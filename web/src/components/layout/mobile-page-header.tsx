import type { ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ChevronDown } from 'lucide-react'
import { Action } from '@/components/patterns'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import './mobile-frame.css'

export function MobilePageHeader({ title, subtitle, titleMenu, leading, actions, back = 'previous', search, testId, className, compact = false }: {
  title: string
  subtitle?: ReactNode
  titleMenu?: { label: string; items: ReactNode; testId?: string }
  /** Shown between the back button and the title, e.g. the project's team avatar. */
  leading?: ReactNode
  actions?: ReactNode
  back?: false | 'home' | 'previous' | { label: string; onClick: () => void }
  search?: ReactNode
  testId?: string
  className?: string
  compact?: boolean
}) {
  const { t } = useTranslation()
  const router = useRouter()
  const backLabel = typeof back === 'object' ? back.label : t('nav.back')
  const goBack = typeof back === 'object' ? back.onClick : () => {
    if (back === 'previous' && router.history.canGoBack()) return router.history.back()
    void router.navigate({ to: '/' })
  }

  return (
    <header data-page-top-bar="mobile" data-mobile-page-header data-testid={testId}
      className={cn('pt-safe sticky top-0 z-20', className,
        'box-border flex min-w-0 shrink-0 items-center gap-(--ui-space-4)',
        compact ? 'mobile-compact-header' : cn('min-h-[calc(72px+env(safe-area-inset-top))] border-b border-(--ui-border-card) bg-(--iris-header-bg) ps-5 pe-4', back && 'ps-4'))}>
      {back && <Button unstyled type="button" aria-label={backLabel}
        className={cn('me-1 inline-flex size-(--ui-control-h-touch) shrink-0 items-center justify-center rounded-full bg-transparent! text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:opacity-(--ui-press-opacity)', !compact && '-ms-(--ui-space-12)')}
        onClick={goBack}>
        <ArrowLeft aria-hidden className="size-(--ui-icon-lg)" />
      </Button>}
      {leading && <div className="me-(--ui-space-8) flex shrink-0 items-center" data-mobile-header-leading>{leading}</div>}
      <div className={cn('min-w-0 flex-1', !search && 'py-(--ui-space-4)', titleMenu && 'group/title-menu relative flex min-h-(--ui-control-h-touch) flex-col justify-center')} data-mobile-header-titles>
        <div className="flex min-w-0 items-center">
          <h1 className={cn('min-w-0 truncate font-bold text-(--ui-ink-1)', compact ? 'text-(length:--ui-text-chat) leading-tight' : back ? 'text-(length:--ui-text-page-header-mobile) leading-[26px]' : 'text-(length:--ui-text-doc-title) leading-9', titleMenu && 'inline-flex items-center gap-(--ui-space-4)', search && 'sr-only')} title={title} data-mobile-header-title>
            {titleMenu ? <>
              <span className="min-w-0 truncate group-hover/title-menu:opacity-(--ui-press-opacity) group-has-[[data-touch-pressed]]/title-menu:opacity-(--ui-press-opacity)">{title}</span>
              <ChevronDown className="size-(--ui-text-2) shrink-0 text-muted-foreground" aria-hidden />
            </> : title}
          </h1>
          {search}
        </div>
        {subtitle && <div className="truncate text-(length:--ui-text-3) leading-[18px] text-(--iris-muted)" title={titleMenu && typeof subtitle === 'string' ? subtitle : undefined}>{subtitle}</div>}
        {titleMenu && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Action variant="ghost" className="absolute inset-0 min-w-(--ui-control-h-touch) [--button-hover:var(--ui-transparent)] [--button-active:var(--ui-transparent)] focus-visible:-outline-offset-(--ui-focus-width)" />}
              aria-label={titleMenu.label}
              data-testid={titleMenu.testId}
            />
            <DropdownMenuContent className="w-48 rounded-xl p-1.5">
              {titleMenu.items}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {actions && (titleMenu
        ? <div className="inline-flex shrink-0 items-center gap-0!" data-mobile-header-actions>{actions}</div>
        : <div className={cn('flex shrink-0 items-center', compact
          ? '[&_button]:min-h-(--ui-control-h-touch) [&_button]:min-w-(--ui-control-h-touch)'
          : '-me-1.5')} data-page-top-bar-action>{actions}</div>)}
    </header>
  )
}
