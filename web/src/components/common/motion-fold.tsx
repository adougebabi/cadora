import { useEffect, useState, type ComponentProps } from 'react'
import { readMotionDuration } from '@/lib/motion'

// Content mounts when the fold opens and unmounts once the collapse transition ends, so closed
// folds leave no hidden content in the DOM. With reduced motion there is no transition and the
// content unmounts at once.
//
// `gap` is the parent's flex/grid gap (a --ui-space-* reference) when the fold sits directly in a
// gap container: the fold cancels that gap with a negative margin and re-adds it as padding inside
// the clipped content, so a closed fold takes no space and the gap grows with the height transition
// instead of snapping in.
export function MotionFold({ open, gap, children, style, onTransitionEnd, ...props }: ComponentProps<'div'> & { open: boolean; gap?: string }) {
  const [rendered, setRendered] = useState(open)
  if (open && !rendered) setRendered(true)

  useEffect(() => {
    if (!open && readMotionDuration('exit') === 0) setRendered(false)
  }, [open])

  return (
    <div {...props} style={gap ? { ...style, marginBlockStart: `calc(-1 * ${gap})` } : style} data-motion-fold data-open={open} onTransitionEnd={event => {
      onTransitionEnd?.(event)
      if (!open && event.target === event.currentTarget && event.propertyName === 'grid-template-rows') setRendered(false)
    }}>
      {(open || rendered) && (
        <div inert={!open} aria-hidden={!open || undefined}>
          {gap ? <div style={{ paddingBlockStart: gap }}>{children}</div> : children}
        </div>
      )}
    </div>
  )
}
