import { MoreHorizontal } from 'lucide-react'
import type { ReactNode } from 'react'
import { Action } from '@/components/patterns'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

export type CardAction = { key: string; label: ReactNode; onClick: () => void; busy?: boolean; disabled?: boolean; tone?: 'primary' | 'danger' }

/**
 * Cadora Iris card actions: at most two buttons show (the primary and one more); anything else
 * goes into 更多. Order the list by importance; a primary action always shows.
 */
export function CardActions({ actions, className }: { actions: CardAction[]; className?: string }) {
  const primary = actions.find(action => action.tone === 'primary')
  const rest = actions.filter(action => action !== primary)
  const shown = rest.slice(0, primary ? 1 : 2)
  const more = rest.slice(shown.length)
  // One action in flight locks the rest, in the buttons and in 更多 alike, so a card never runs two at once.
  const anyBusy = actions.some(action => action.busy)
  if (!actions.length) return null
  const button = (action: CardAction) => (
    <Action key={action.key} variant={action.tone === 'primary' ? 'primary' : action.tone === 'danger' ? 'destructive' : 'secondary'}
      busy={action.busy} disabled={action.disabled || (anyBusy && !action.busy)} onClick={action.onClick}>{action.label}</Action>
  )
  return (
    <div data-card-actions="" className={cn('flex min-w-0 flex-wrap items-center justify-end gap-(--ui-space-8)', className)}>
      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Action variant="ghost" size="compact" iconOnly aria-label="更多操作" disabled={anyBusy} />}>
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-44">
            {more.map(action => (
              <DropdownMenuItem key={action.key} disabled={action.disabled || anyBusy} aria-busy={action.busy || undefined} variant={action.tone === 'danger' ? 'destructive' : undefined}
                className="min-h-11" onClick={action.onClick}>{action.label}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {shown.map(button)}
      {primary && button(primary)}
    </div>
  )
}
