import { useRender } from '@base-ui/react/use-render'
import { Activity, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { pillPalette, pillStyle, type Tone } from '@/lib/status'
import { Action, type ActionProps } from './action'
import './labels.css'

type BadgeProps = useRender.ComponentProps<'span'> & {
  tone: Tone | 'running' | 'danger'
  icon?: ReactNode
  dot?: boolean
}

export function Badge({ tone, icon, dot, children, render, ...props }: BadgeProps) {
  const palette = tone === 'running' || tone === 'danger' ? tone : pillPalette[tone]
  const DefaultIcon = palette === 'running' ? Activity : pillStyle[palette].icon
  const mark = icon ?? (dot ? <span data-pattern-badge-dot="" /> : DefaultIcon && <DefaultIcon />)

  return useRender({
    defaultTagName: 'span',
    render,
    props: {
      ...props,
      'data-pattern-badge': palette,
      children: (
        <>
          {mark != null && <span data-pattern-badge-mark="" aria-hidden="true">{mark}</span>}
          {children}
        </>
      ),
    },
  })
}

type LabelActionProps = Omit<ActionProps, 'size' | 'variant' | 'iconOnly' | 'aria-pressed'>

type ChipProps = LabelActionProps & { pressed: boolean } & (
  | { onPressedChange: (pressed: boolean) => void }
  | { 'aria-haspopup': 'menu'; onPressedChange?: never }
)

export function Chip({ pressed, onPressedChange, onClick, ...props }: ChipProps) {
  return (
    <Action
      {...props}
      size="compact"
      data-pattern-label="chip"
      aria-pressed={pressed}
      onClick={event => {
        onClick?.(event)
        if (!event.defaultPrevented && onPressedChange) onPressedChange(!pressed)
      }}
    />
  )
}

export function Pill(props: LabelActionProps & { onClick: NonNullable<ActionProps['onClick']> }) {
  return <Action {...props} size="compact" variant="ghost" data-pattern-label="pill" />
}

type TagProps = Omit<useRender.ComponentProps<'span'>, 'children'> & {
  label: ReactNode
  onRemove: NonNullable<ActionProps['onClick']>
  removeLabel: string
  removeRef?: ActionProps['ref']
  removeDisabled?: boolean
}

export function Tag({ label, onRemove, removeLabel, removeRef, removeDisabled, render, ...props }: TagProps) {
  return useRender({
    defaultTagName: 'span',
    render,
    props: {
      ...props,
      'data-pattern-tag': '',
      children: (
        <>
          <span data-pattern-tag-label="">{label}</span>
          <Action
            ref={removeRef}
            size="compact"
            variant="ghost"
            iconOnly
            data-pattern-label="remove"
            aria-label={removeLabel}
            onClick={onRemove}
            disabled={removeDisabled}
          >
            <X aria-hidden="true" />
          </Action>
        </>
      ),
    },
  })
}
