import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/**
 * PC (>= 1024px) chrome for the optional second row under the PageHeader
 * (board filters, knowledge sections, group chat filters; app-shell-skeleton 一.3).
 * Pinned to the top of the page's scroll area, opaque and flush with the header,
 * with a single 1px divider so nothing scrolls through a gap. Its controls are
 * capsule chips (ui-nav-and-filter-components 二). Below lg it adds nothing, so
 * each page keeps its own mobile classes.
 */
export const SUB_HEADER_BAR = 'lg:sticky lg:top-0 lg:z-20 lg:shrink-0 lg:border-b lg:border-[var(--border-default)] lg:bg-background lg:py-(--ui-space-8)'

export function SubHeaderBar({ className, ...props }: ComponentProps<'div'>) {
  return <div data-sub-header-bar {...props} className={cn(SUB_HEADER_BAR, className)} />
}
