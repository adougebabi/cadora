import { useRender } from '@base-ui/react/use-render'
import type { ReactNode } from 'react'
import { FadeText } from './fade-text'
import './list-row.css'

type ListRowProps = useRender.ComponentProps<'li' | 'div' | 'tr'> & {
  as?: 'li' | 'div' | 'tr'
  leading?: ReactNode
  label?: ReactNode
  meta?: ReactNode
  actions?: ReactNode
  interactive?: boolean
}

export function ListRow({ as = 'div', leading, label, meta, actions, children, interactive, render, ...props }: ListRowProps) {
  const Slot = as === 'tr' ? 'td' : 'div'

  return useRender({
    defaultTagName: as,
    render,
    props: {
      ...props,
      'data-pattern-list-row': '',
      'data-interactive': interactive || undefined,
      children: (
        <>
          {leading != null && <Slot data-pattern-row-leading="">{leading}</Slot>}
          {(label != null || meta != null) && (
            <Slot data-pattern-row-copy="">
              {label != null && <div data-pattern-row-label="">{typeof label === 'string' ? <FadeText>{label}</FadeText> : label}</div>}
              {meta != null && <div data-pattern-row-meta="">{meta}</div>}
            </Slot>
          )}
          {children}
          {actions != null && <Slot data-pattern-row-actions-cell=""><div data-pattern-row-actions="">{actions}</div></Slot>}
        </>
      ),
    },
  })
}
