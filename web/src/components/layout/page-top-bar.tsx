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
export function PageTopBar({
  desktop,
  title,
  mobileTitle,
  project,
  subtitle,
  mobileSubtitle,
  back,
  action,
  mobileAction,
  search,
  testId,
  className,
}: {
  desktop: boolean
  title: string
  /** Phone only: overrides the title if the mobile bar uses a shorter or prefixed title. */
  mobileTitle?: string
  /** PC only: shown before the title as `project / title`. */
  project?: ReactNode
  /** PC only: one line of status copy under the title. */
  subtitle?: ReactNode
  /** Phone only: optional second line under the mobile title. */
  mobileSubtitle?: ReactNode
  /** Phone only: secondary pages get the arrow back button; omit it on the workbench. */
  back?: 'home' | 'previous' | { label: string; onClick: () => void }
  /** At most one compact action, normally a PageTopBarAction. */
  action?: ReactNode
  /** Phone only: overrides `action` when mobile needs different header actions (pass `null` to omit). */
  mobileAction?: ReactNode
  /** Replaces the title row while searching (the title stays for screen readers). */
  search?: ReactNode
  testId?: string
  className?: string
}) {
  const wide = useIsDesktop()
  if (desktop && wide) {
    return <DesktopPageHeader className={cn('sticky top-0 z-20', className)} testId={testId} title={title} project={project} subtitle={subtitle} actions={action} />
  }

  if (desktop) {
    return (
      <header data-page-top-bar="desktop" data-testid={testId}
        className={cn('sticky top-0 z-20 flex min-h-14 min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-(--ui-space-12) gap-y-(--ui-space-4) border-b border-(--border-default) bg-(--bg-surface) px-(--ui-space-24) py-(--ui-space-4)', className)}>
        <div className="min-w-0 flex-1 basis-40">
          <h1 className="truncate text-base leading-5 font-semibold">
            {project ? <>{project} <span className="font-normal text-muted-foreground">/ {title}</span></> : title}
          </h1>
          {subtitle && <div className="truncate text-xs leading-4 text-muted-foreground">{subtitle}</div>}
        </div>
        {action && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-(--ui-space-8)" data-page-top-bar-action>{action}</div>}
      </header>
    )
  }

  const resolvedMobileTitle = mobileTitle ?? title
  const resolvedMobileAction = mobileAction === undefined ? action : mobileAction

  return (
    <header data-page-top-bar="mobile" data-mobile-page-header data-testid={testId}
      className={cn('pt-safe sticky top-0 z-20 box-border flex min-h-[calc(var(--spacing)*12+env(safe-area-inset-top))] min-w-0 shrink-0 items-center gap-1 border-b border-(--border-default) bg-(--bg-surface) px-4', className)}>
      {back && <BackButton to={back} />}
      <div className="min-w-0 flex-1 py-1">
        <div className="flex min-w-0 items-center">
          <h1 className={cn('min-w-0 truncate text-base leading-5 font-semibold', search && 'sr-only')} title={resolvedMobileTitle}>{resolvedMobileTitle}</h1>
          {search}
        </div>
        {mobileSubtitle && <div className="truncate text-xs leading-4 text-muted-foreground">{mobileSubtitle}</div>}
      </div>
      {resolvedMobileAction && <div className="-me-1.5 flex shrink-0 items-center" data-page-top-bar-action>{resolvedMobileAction}</div>}
    </header>
  )
}

function BackButton({ to }: { to: 'home' | 'previous' | { label: string; onClick: () => void } }) {
  const { t } = useTranslation()
  const router = useRouter()
  const label = typeof to === 'object' ? to.label : t('nav.back')
  return (
    <Button unstyled type="button" aria-label={label}
      className="-ms-3 inline-flex size-11 bg-transparent! shrink-0 items-center justify-center rounded-full text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:opacity-(--ui-press-opacity)"
      onClick={() => {
        if (typeof to === 'object') return to.onClick()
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
