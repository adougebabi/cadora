import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Keep native focus and scrollIntoView targets below the actual height of the pinned rows. */
export function ScrollHeader({ children, secondary = false, className }: { children: ReactNode; secondary?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const header = ref.current
    const main = header?.closest('main')
    if (!header || !main) return

    const property = secondary ? '--scroll-subheader-height' : '--scroll-header-height'
    const update = () => main.style.setProperty(property, `${header.getBoundingClientRect().height}px`)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(header)
    return () => {
      observer.disconnect()
      main.style.removeProperty(property)
    }
  }, [secondary])

  return <div ref={ref} data-scroll-header={secondary ? 'secondary' : 'primary'}
    className={cn('sticky shrink-0 bg-card', secondary
      ? 'top-(--scroll-header-height) z-20'
      : 'top-0 z-30 *:static', className)}>
    {children}
  </div>
}
