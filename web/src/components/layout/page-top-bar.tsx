import type { ComponentProps, ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { DesktopPageHeader } from '@/components/layout/desktop-page-header'
import { Button } from '@/components/ui/button'
import { useIsDesktop } from '@/lib/use-desktop'
import { cn } from '@/lib/utils'

// Shared top bar for the three tab pages (workbench, inbox, settings).
// Phone: one 48px row (h-12 + safe area), PC: one 56px PageHeader (h-14). Both keep the same
// surface, 1px divider, gutters and title size whatever the left/right slots contain.
export function PageTopBar({ desktop, title, project, subtitle, back, action, search, testId }: {
  desktop: boolean
  title: string
  /** PC only: shown before the title as `project / title`. */
  project?: ReactNode
  /** PC only: one line of status copy under the title. */
  subtitle?: ReactNode
  /** Phone only: secondary pages get the arrow back button; omit it on the workbench. */
  back?: 'home' | 'previous'
  /** At most one compact action, normally a PageTopBarAction. */
  action?: ReactNode
  /** Replaces the title row while searching (the title stays for screen readers). */
  search?: ReactNode
  testId?: string
}) {
  const wide = useIsDesktop()
  if (desktop && wide) {
    return <DesktopPageHeader className="sticky top-0 z-20" testId={testId} title={title} project={project} subtitle={subtitle} actions={action} />
  }

  if (desktop) {
    return (
      <header data-page-top-bar="desktop" data-testid={testId}
        className="sticky top-0 z-20 flex h-14 min-w-0 shrink-0 items-center justify-between gap-3 border-b border-(--border-default) bg-(--bg-surface) px-6">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base leading-5 font-semibold">
            {project ? <>{project} <span className="font-normal text-muted-foreground">/ {title}</span></> : title}
          </h1>
          {subtitle && <div className="truncate text-xs leading-4 text-muted-foreground">{subtitle}</div>}
        </div>
        {action && <div className="flex shrink-0 items-center gap-2" data-page-top-bar-action>{action}</div>}
      </header>
    )
  }

  return (
    <header data-page-top-bar="mobile" data-mobile-page-header data-testid={testId}
      className="pt-safe sticky top-0 z-20 box-border flex h-[calc(var(--spacing)*12+env(safe-area-inset-top))] min-w-0 shrink-0 items-center gap-1 border-b border-(--border-default) bg-(--bg-surface) px-4">
      {back && <BackButton to={back} />}
      <div className="flex min-w-0 flex-1 items-center">
        <h1 className={cn('min-w-0 truncate text-base leading-5 font-semibold', search && 'sr-only')} title={title}>{title}</h1>
        {search}
      </div>
      {action && <div className="-me-1.5 flex shrink-0 items-center" data-page-top-bar-action>{action}</div>}
    </header>
  )
}

function BackButton({ to }: { to: 'home' | 'previous' }) {
  const { t } = useTranslation()
  const router = useRouter()
  return (
    <Button unstyled type="button" aria-label={t('nav.back')}
      className="-ms-3 inline-flex size-11 bg-transparent! shrink-0 items-center justify-center rounded-full text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:opacity-(--ui-press-opacity)"
      onClick={() => {
        if (to === 'previous' && router.history.canGoBack()) return router.history.back()
        void router.navigate({ to: '/' })
      }}>
      <ArrowLeft aria-hidden className="size-5" />
    </Button>
  )
}

// Compact header action: a 32px bordered pill inside a 44px hit box, so the bar never grows.
export function PageTopBarAction({ children, className, ...props }: Omit<ComponentProps<typeof Button>, 'size' | 'variant' | 'unstyled'>) {
  return (
    <Button {...props} unstyled type="button"
      className={cn('group/top-action inline-flex h-11 bg-transparent! active:bg-transparent! min-w-11 shrink-0 items-center justify-center outline-none disabled:opacity-50', className)}>
      <span className="inline-flex h-8 items-center gap-1 rounded-(--btn-sm-radius) border border-(--border-default) px-3 text-[13px] font-medium whitespace-nowrap group-hover/top-action:bg-(--press-bg-subtle) group-focus-visible/top-action:ring-3 group-focus-visible/top-action:ring-ring/50 group-active/top-action:bg-(--press-bg-subtle) [&_svg]:size-3.5 [&_svg]:shrink-0">
        {children}
      </span>
    </Button>
  )
}
