import { useRender } from '@base-ui/react/use-render'
import type { ReactNode } from 'react'
import './card.css'

type CardProps = useRender.ComponentProps<'article'> & {
  as?: 'article' | 'section' | 'div'
  width?: 'compact' | 'standard' | 'wide' | 'full'
  padded?: boolean
  density?: 'default' | 'compact'
  direction?: 'column' | 'row'
  heading?: ReactNode
  meta?: ReactNode
  actions?: ReactNode
}

export function Card({
  as = 'article',
  width = 'standard',
  padded = true,
  density = 'default',
  direction = 'column',
  heading,
  meta,
  actions,
  children,
  render,
  ...props
}: CardProps) {
  return useRender({
    defaultTagName: as,
    render,
    props: {
      ...props,
      'data-pattern-card': width,
      'data-padded': padded ? undefined : 'false',
      'data-density': density === 'compact' ? 'compact' : undefined,
      'data-direction': direction === 'row' ? 'row' : undefined,
      children: (
        <>
          {(heading != null || meta != null) && (
            <header data-pattern-card-header="">
              {heading != null && <Text kind="title" data-pattern-card-heading="">{heading}</Text>}
              {meta != null && <Text kind="meta">{meta}</Text>}
            </header>
          )}
          {children}
          {actions != null && <footer>{actions}</footer>}
        </>
      ),
    },
  })
}

export function Inset({ render, ...props }: useRender.ComponentProps<'div'>) {
  return useRender({
    defaultTagName: 'div',
    render,
    props: { ...props, 'data-pattern-inset': '' },
  })
}

type TextProps = useRender.ComponentProps<'span'> & {
  kind: 'title' | 'body' | 'meta'
  numeric?: boolean
}

export function Text({ kind, numeric, render, ...props }: TextProps) {
  return useRender({
    defaultTagName: 'span',
    render,
    props: {
      ...props,
      'data-pattern-text': kind,
      'data-numeric': numeric || undefined,
    },
  })
}
