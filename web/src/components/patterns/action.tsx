import { useRender } from '@base-ui/react/use-render'
import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import './action.css'

type ActionVariant = 'primary' | 'secondary' | 'ghost' | 'destructive'
type ActionSize = 'regular' | 'compact'

type ActionName =
  | { iconOnly?: false; 'aria-label'?: string; 'aria-labelledby'?: string }
  | { iconOnly: true; 'aria-label': string; 'aria-labelledby'?: string }
  | { iconOnly: true; 'aria-label'?: string; 'aria-labelledby': string }

export type ActionProps = Omit<ComponentProps<typeof Button>, 'variant' | 'size' | 'unstyled' | keyof ActionName> & ActionName & {
  variant?: ActionVariant
  size?: ActionSize
  busy?: boolean
  'data-pattern-label'?: 'chip' | 'pill' | 'remove' | 'toggle'
}

export function Action({
  variant = 'secondary',
  size = 'regular',
  iconOnly,
  busy,
  disabled,
  disabledReason,
  focusableWhenDisabled,
  type = 'button',
  title = disabledReason,
  'data-pattern-label': labelKind,
  'aria-busy': ariaBusy,
  ...props
}: ActionProps) {
  return (
    <Button
      {...props}
      unstyled={!!labelKind}
      variant={variant === 'destructive' ? 'danger' : variant}
      size={iconOnly || size === 'compact' ? 'sm' : 'md'}
      iconOnly={iconOnly}
      loading={busy}
      data-pattern-action={variant}
      data-pattern-label={labelKind}
      data-size={iconOnly ? 'compact' : size}
      data-icon-only={iconOnly || undefined}
      type={type}
      title={title}
      disabled={disabled}
      disabledReason={disabledReason}
      focusableWhenDisabled={focusableWhenDisabled}
      aria-busy={ariaBusy}
    />
  )
}

type ActionDescription = Omit<ActionProps, 'variant' | keyof ActionName> & ActionName
type OtherAction = ActionDescription & { variant?: 'secondary' | 'ghost' }

type ActionRowProps = Omit<useRender.ComponentProps<'div'>, 'children'> & {
  align?: 'start' | 'end'
  primary?: ActionDescription
  others?: readonly OtherAction[]
  danger?: ActionDescription
}

export function ActionRow({ align = 'end', primary, others = [], danger, render, ...props }: ActionRowProps) {
  const size = [primary, ...others, danger].some(action => action && !action.iconOnly && action.size !== 'compact')
    ? 'regular'
    : 'compact'
  const main = primary && <Action {...primary} variant="primary" />
  const destructive = danger && <Action {...danger} variant="destructive" />

  return useRender({
    defaultTagName: 'div',
    render,
    props: {
      ...props,
      'data-pattern-action-row': align,
      'data-size': size,
      children: (
        <div data-pattern-action-layout="">
          {align === 'end' && destructive}
          <div data-pattern-action-group="">
            {align === 'start' && main}
            {others.map(({ id, variant, ...action }, index) => (
              <Action {...action} id={id} key={id ?? index} variant={variant === 'ghost' ? 'ghost' : 'secondary'} />
            ))}
            {align === 'end' && main}
          </div>
          {align === 'start' && destructive}
        </div>
      ),
    },
  })
}
