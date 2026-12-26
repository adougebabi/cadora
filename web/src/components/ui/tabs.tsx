import { Tabs as TabsPrimitive } from '@base-ui/react/tabs'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

type TabItem<T extends string> = {
  value: T
  label: ReactNode
  suffix?: ReactNode
  accessibleLabel?: string
  disabled?: boolean
  id?: string
  'aria-controls'?: string
  dataAttributes?: { [key: `data-${string}`]: string }
}

type TabListProps<T extends string> = {
  label: string
  items: readonly TabItem<T>[]
  value: T
  size?: 'default' | 'compact'
  /** Split the row into equal columns (phone project views and settings scopes). */
  fill?: boolean
  className?: string
  'data-testid'?: string
}

export function TabsRoot({ className, ...props }: TabsPrimitive.Root.Props) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn('flex min-w-0 flex-col gap-2', className)} {...props} />
}

export function TabsList<T extends string>({
  label, items, value, size = 'default', fill = false, className, 'data-testid': testId,
}: TabListProps<T>) {
  const scroller = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const container = scroller.current
    const list = container?.firstElementChild
    if (!container || !list) return

    const revealSelected = () => {
      const selected = list.querySelector('[aria-selected="true"]')
      if (!selected) return
      const bounds = container.getBoundingClientRect()
      const tab = selected.getBoundingClientRect()
      if (tab.right > bounds.right) container.scrollLeft += tab.right - bounds.right
      if (tab.left < bounds.left) container.scrollLeft -= bounds.left - tab.left
    }

    revealSelected()
    // Counts from the API can change tab widths after the current tab is restored from the URL.
    const observer = new ResizeObserver(revealSelected)
    observer.observe(container)
    observer.observe(list)
    return () => observer.disconnect()
  }, [value])

  return (
    <div ref={scroller} data-ui-tabs className={cn('no-scrollbar w-full min-w-0 overflow-x-auto overscroll-x-contain border-b border-(--ui-border-card)', className)}>
      <TabsPrimitive.List aria-label={label} data-testid={testId} activateOnFocus
        className={cn('relative flex min-w-full flex-nowrap', fill ? 'w-full' : 'w-max gap-(--ui-space-24)')}>
        {items.map(item => (
          <TabsPrimitive.Tab {...item.dataAttributes} key={item.value} value={item.value} id={item.id}
            aria-controls={item['aria-controls']} aria-label={item.accessibleLabel} disabled={item.disabled} data-ui-tab
            className={cn('group/ui-tab inline-flex shrink-0 cursor-pointer items-end justify-center pb-(--ui-space-8) text-(length:--ui-text-tab) font-medium whitespace-nowrap text-(--ui-ink-2) outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-(--ui-focus) disabled:cursor-default disabled:opacity-50 data-active:text-(--ui-primary-ink) [@media(max-width:768px),(pointer:coarse)]:h-(--ui-control-h-touch) [@media(max-width:768px),(pointer:coarse)]:min-w-(--ui-control-h-touch)',
              size === 'compact' ? 'h-(--ui-control-h-compact)' : 'h-(--ui-control-h)',
              fill ? 'min-w-0 flex-1 basis-0' : 'w-auto')}>
            <span className="inline-flex items-center gap-(--ui-space-4) group-hover/ui-tab:opacity-(--ui-press-opacity) group-active/ui-tab:opacity-(--ui-press-opacity) group-data-[touch-pressed]/ui-tab:opacity-(--ui-press-opacity)">
              {item.label}{item.suffix}
            </span>
          </TabsPrimitive.Tab>
        ))}
        <TabsPrimitive.Indicator data-ui-tab-indicator
          className="pointer-events-none absolute bottom-0 left-0 h-0.5 w-(--active-tab-width) translate-x-(--active-tab-left) bg-(--ui-border-primary)" />
      </TabsPrimitive.List>
    </div>
  )
}

export function Tabs<T extends string>({ onChange, children, className, ...list }: TabListProps<T> & {
  onChange: (value: T) => void
  children?: ReactNode
}) {
  return (
    <TabsRoot value={list.value} onValueChange={onChange} className={cn('w-full', className)}>
      <TabsList {...list} />
      {children}
    </TabsRoot>
  )
}

export function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return <TabsPrimitive.Panel data-slot="tabs-content" className={cn('flex-1 text-sm outline-none', className)} {...props} />
}
