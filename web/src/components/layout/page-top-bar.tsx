import type { ComponentProps, ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import { ChevronLeft } from 'lucide-react'
import { DesktopPageHeader } from '@/components/layout/desktop-page-header'
import { MobilePageHeader } from '@/components/layout/mobile-page-header'
import { Button } from '@/components/ui/button'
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
  leading,
  mobileLeading,
  heading,
}: {
  desktop: boolean
  /** PC (≥1024) only: avatar before the title block (Cadora Iris identity header). */
  leading?: ReactNode
  /** Phone only: shown between the back button and the title, e.g. the project's mark. */
  mobileLeading?: ReactNode
  /** PC (≥1024) only: visible heading in place of `project / title`; the h1 still ends with `title`. */
  heading?: ReactNode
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
  back?: false | 'home' | 'previous' | { label: string; onClick: () => void }
  /** At most one compact action, normally a PageTopBarAction. */
  action?: ReactNode
  /** Phone only: overrides `action` when mobile needs different header actions (pass `null` to omit). */
  mobileAction?: ReactNode
  /** Replaces the title row while searching (the title stays for screen readers). */
  search?: ReactNode
  testId?: string
  className?: string
}) {
  const router = useRouter()
  if (desktop) {
    // Cadora Iris 管理页头: secondary pages start with a back chevron and show the title alone.
    const backButton = back === 'previous' && !leading && (
      <button type="button" aria-label="返回" className="iris-icon-btn -ms-1.5 me-(--ui-space-8) size-(--ui-control-h-icon)!" onClick={() => router.history.canGoBack() ? router.history.back() : void router.navigate({ to: '/' })}>
        <ChevronLeft aria-hidden className="size-(--ui-icon-lg)!" />
      </button>
    )
    return <DesktopPageHeader className={cn('sticky top-0 z-20', className)} testId={testId} title={title} project={backButton ? undefined : project} subtitle={subtitle} actions={action} leading={leading ?? backButton} heading={heading} />
  }

  return (
    <MobilePageHeader title={mobileTitle ?? title} subtitle={mobileSubtitle} leading={mobileLeading} back={back ?? false}
      actions={mobileAction === undefined ? action : mobileAction} search={search} testId={testId} className={className} />
  )
}

// Compact header action: a 32px bordered pill inside a 44px hit box, so the bar never grows.
export function PageTopBarAction({ children, className, ...props }: Omit<ComponentProps<typeof Button>, 'size' | 'variant' | 'unstyled'>) {
  return (
    <Button {...props} unstyled type="button"
      className={cn('group/top-action inline-flex h-11 bg-transparent! active:bg-transparent! min-w-11 shrink-0 items-center justify-center outline-none disabled:opacity-50', className)}>
      <span className="inline-flex h-8 items-center gap-1 rounded-(--btn-sm-radius) border border-(--border-default) px-3 text-(length:--ui-text-detail) font-medium whitespace-nowrap group-hover/top-action:bg-(--press-bg-subtle) group-focus-visible/top-action:ring-3 group-focus-visible/top-action:ring-ring/50 group-active/top-action:bg-(--press-bg-subtle) [&_svg]:size-3.5 [&_svg]:shrink-0">
        {children}
      </span>
    </Button>
  )
}
