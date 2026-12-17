import { useRender } from '@base-ui/react/use-render'
import { Inbox } from 'lucide-react'
import type { ReactNode } from 'react'
import { Action, type ActionProps } from './action'
import './empty-state.css'

type EmptyStateProps = Omit<useRender.ComponentProps<'div'>, 'title' | 'children'> & {
  scope: 'page' | 'section' | 'rail'
  reason: 'new' | 'filtered'
  title: ReactNode
  detail?: ReactNode
  icon?: ReactNode
  action?: ActionProps
  actionContent?: ReactNode
}

export function EmptyState({ scope, reason, title, detail, icon, action, actionContent, render, ...props }: EmptyStateProps) {
  return useRender({
    defaultTagName: 'div',
    render,
    props: {
      ...props,
      'data-pattern-empty-state': scope,
      'data-reason': reason,
      children: (
        <>
          {scope !== 'rail' && <div data-pattern-empty-icon="" aria-hidden="true">{icon ?? <Inbox />}</div>}
          <div data-pattern-empty-copy="">
            <p data-pattern-empty-title="">{title}</p>
            {detail != null && <p data-pattern-empty-detail="">{detail}</p>}
          </div>
          {action && <Action {...action} variant={action.variant ?? (reason === 'new' ? 'primary' : 'secondary')} />}
          {!action && actionContent}
        </>
      ),
    },
  })
}
