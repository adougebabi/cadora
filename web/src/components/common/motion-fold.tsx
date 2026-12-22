import type { ComponentProps } from 'react'

export function MotionFold({ open, children, ...props }: ComponentProps<'div'> & { open: boolean }) {
  return (
    <div {...props} data-motion-fold data-open={open}>
      <div inert={!open} aria-hidden={!open || undefined}>{children}</div>
    </div>
  )
}
