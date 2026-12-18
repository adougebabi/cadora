import { useEffect, useRef, type ReactNode } from 'react'
import { Tabs as TabsPrimitive } from '@base-ui/react/tabs'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

export function SettingsTabs({ label, items, value, equal = false }: {
  label: string
  items: readonly { value: string; label: string; suffix?: ReactNode; accessibleLabel?: string }[]
  value: string
  equal?: boolean
}) {
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const container = scroller.current
    const selected = container?.querySelector('[aria-selected="true"]')
    if (!container || !selected) return
    const bounds = container.getBoundingClientRect()
    const tab = selected.getBoundingClientRect()
    if (tab.right > bounds.right) container.scrollLeft += tab.right - bounds.right
    if (tab.left < bounds.left) container.scrollLeft -= bounds.left - tab.left
  }, [value])

  return (
    <div ref={scroller} className="min-w-0 overflow-x-auto overscroll-x-contain [scrollbar-width:none] min-[769px]:border-b">
      <TabsList aria-label={label} variant="line"
        className={cn('relative w-max min-w-full justify-start gap-0 p-0 group-data-horizontal/tabs:h-auto', equal && 'w-full')}>
        {items.map(item => (
          <TabsTrigger key={item.value} value={item.value} aria-label={item.accessibleLabel} data-settings-tab
            className={cn('group/settings-tab h-(--ui-control-h-touch) min-w-11 flex-none rounded-none px-0 after:hidden data-active:text-primary-ink dark:data-active:text-primary-ink focus-visible:outline-offset-[-3px] min-[769px]:px-4', equal && 'flex-1')}>
            <span className="inline-flex items-center gap-1 max-[769px]:h-(--btn-sm-height) max-[769px]:rounded-full max-[769px]:px-(--btn-sm-px) max-[769px]:group-data-active/settings-tab:bg-primary max-[769px]:group-data-active/settings-tab:text-primary-foreground">
              {item.label}
              {item.suffix}
            </span>
          </TabsTrigger>
        ))}
        <TabsPrimitive.Indicator className="pointer-events-none absolute bottom-0 left-0 hidden h-0.5 w-(--active-tab-width) translate-x-(--active-tab-left) bg-primary motion-safe:transition-[translate,width] motion-safe:duration-[360ms] motion-safe:ease-[cubic-bezier(0.32,0.72,0,1)] min-[769px]:block" />
      </TabsList>
    </div>
  )
}
