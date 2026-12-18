import { useEffect, useRef, type ReactNode } from 'react'
import { Tabs as TabsPrimitive } from '@base-ui/react/tabs'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

export function SettingsTabs({ label, items, value, equal = false, compactOnMobile = false }: {
  label: string
  items: readonly { value: string; label: string; shortLabel?: string; suffix?: ReactNode; accessibleLabel?: string }[]
  value: string
  equal?: boolean
  compactOnMobile?: boolean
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
    <div ref={scroller} className={cn('min-w-0 overflow-x-auto overscroll-x-contain [scrollbar-width:none]', !compactOnMobile && 'border-b')}>
      <TabsList aria-label={label} variant="line"
        className={cn('relative w-max min-w-full justify-start gap-0 p-0 group-data-horizontal/tabs:h-auto', equal && 'w-full')}>
        {items.map(item => (
          <TabsTrigger key={item.value} value={item.value} aria-label={item.accessibleLabel}
            className={cn('group/settings-tab h-(--ui-control-h-touch) flex-none rounded-none px-3 after:hidden data-active:text-primary-ink dark:data-active:text-primary-ink focus-visible:outline-offset-[-3px] sm:px-4', equal && 'flex-1', compactOnMobile && 'max-[768px]:px-0 max-[768px]:flex-1')}>
            <span className={cn('inline-flex items-center gap-1', compactOnMobile && 'max-[768px]:min-w-11 max-[768px]:justify-center max-[768px]:rounded-full max-[768px]:px-2 max-[768px]:py-1 max-[768px]:text-xs max-[768px]:group-data-active/settings-tab:bg-primary max-[768px]:group-data-active/settings-tab:text-primary-foreground')}>
              {item.shortLabel ? <>
                <span className="hidden min-[769px]:inline">{item.label}</span>
                <span className="min-[769px]:hidden">{item.shortLabel}</span>
              </> : item.label}
              {item.suffix}
            </span>
          </TabsTrigger>
        ))}
        <TabsPrimitive.Indicator className={cn('pointer-events-none absolute bottom-0 left-0 h-0.5 w-(--active-tab-width) translate-x-(--active-tab-left) bg-primary motion-safe:transition-[translate,width] motion-safe:duration-[360ms] motion-safe:ease-[cubic-bezier(0.32,0.72,0,1)]', compactOnMobile && 'max-[768px]:hidden')} />
      </TabsList>
    </div>
  )
}
