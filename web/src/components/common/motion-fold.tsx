import { useEffect, useState, type ComponentProps } from 'react'
import { readMotionDuration } from '@/lib/motion'

// Content mounts when the fold opens and unmounts once the collapse transition ends, so closed
// folds leave no hidden content in the DOM. With reduced motion there is no transition and the
// content unmounts at once.
export function MotionFold({ open, children, onTransitionEnd, ...props }: ComponentProps<'div'> & { open: boolean }) {
  const [rendered, setRendered] = useState(open)
  if (open && !rendered) setRendered(true)

  useEffect(() => {
    if (!open && readMotionDuration('exit') === 0) setRendered(false)
  }, [open])

  return (
    <div {...props} data-motion-fold data-open={open} onTransitionEnd={event => {
      onTransitionEnd?.(event)
      if (!open && event.target === event.currentTarget && event.propertyName === 'grid-template-rows') setRendered(false)
    }}>
      {(open || rendered) && <div inert={!open} aria-hidden={!open || undefined}>{children}</div>}
    </div>
  )
}
