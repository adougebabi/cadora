import { useRender } from '@base-ui/react/use-render'
import { cn } from '@/lib/utils'

export type PageContainerVariant = 'reading' | 'form' | 'wide' | 'fluid'

const variantClasses: Record<PageContainerVariant, string> = {
  reading: 'mx-auto w-full min-w-0 max-lg:max-w-2xl max-lg:px-4 lg:reading-width',
  form: 'mx-auto w-full min-w-0 max-w-2xl space-y-6 px-4 lg:px-6',
  wide: 'mx-auto w-full min-w-0 max-w-(--ui-card-w-wide) px-4 sm:px-6',
  fluid: 'w-full min-w-0 px-4 @4xl:px-6',
}

const verticalClasses: Record<PageContainerVariant, string> = {
  reading: 'max-lg:pt-2 pb-4 lg:pt-4',
  form: 'py-4 lg:py-5',
  wide: 'py-4 lg:py-6',
  fluid: 'py-3 @4xl:py-6',
}

export type PageContainerProps = useRender.ComponentProps<'div'> & {
  variant?: PageContainerVariant
  padded?: boolean
}

/** Shared horizontal width and padding container so pages align consistently across breakpoints. */
export function PageContainer({
  variant = 'reading',
  padded = true,
  className,
  render,
  ...props
}: PageContainerProps) {
  return useRender({
    defaultTagName: 'div',
    render,
    props: {
      ...props,
      'data-page-container': variant,
      className: cn(variantClasses[variant], padded && verticalClasses[variant], className),
    },
  })
}
