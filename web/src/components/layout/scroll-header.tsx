import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import './scroll-header.css'

/** Keep native focus and scrollIntoView targets below the actual height of the pinned rows. */
export function ScrollHeader({ children, secondary = false, className }: { children: ReactNode; secondary?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const header = ref.current
    const main = header?.closest('main')
    if (!header || !main) return

    const property = secondary ? '--scroll-subheader-height' : '--scroll-header-height'
    const update = () => {
      main.style.setProperty(property, `${header.getBoundingClientRect().height}px`)
      if (!secondary) main.style.setProperty('--scrollport-height', `${main.clientHeight}px`)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(header)
    if (!secondary) observer.observe(main)
    return () => {
      observer.disconnect()
      main.style.removeProperty(property)
      if (!secondary) main.style.removeProperty('--scrollport-height')
    }
  }, [secondary])

  return <div ref={ref} data-scroll-header={secondary ? 'secondary' : 'primary'}
    className={cn('sticky shrink-0 bg-card', secondary ? 'z-20' : 'z-30 *:static', className)}>
    {children}
  </div>
}
