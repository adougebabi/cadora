import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import { cn } from '@/lib/utils'

type FadeTextProps = ComponentProps<'span'> & {
  mono?: boolean
}

/** Only mask the end when the complete single-line text does not fit. */
export function FadeText({ children, mono, className, title, ...props }: FadeTextProps) {
  const ref = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => element.toggleAttribute('data-overflow', element.scrollWidth > element.clientWidth)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [children])

  return (
    <span {...props} ref={ref} title={title ?? (typeof children === 'string' ? children : undefined)}
      className={cn('fade-truncate', mono && 'font-mono', className)}>
      {children}
    </span>
  )
}
