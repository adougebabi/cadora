import { useRender } from '@base-ui/react/use-render'
import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import './field.css'

type SegmentedOption<T extends string> = {
  value: T
  label: ReactNode
  disabled?: boolean
  id?: string
  'aria-controls'?: string
  dataAttributes?: { [key: `data-${string}`]: string }
}

type SegmentedProps<T extends string> = Omit<useRender.ComponentProps<'div'>, 'children' | 'onChange'> & {
  label: string
  value: T
  options: readonly SegmentedOption<T>[]
  onChange: (value: T) => void
  as?: 'radio' | 'tabs'
}

export function Segmented<T extends string>({
  label, value, options, onChange, as = 'radio', onKeyDown, render, ...props
}: SegmentedProps<T>) {
  const tabs = as === 'tabs'
  const buttons = useRef(new Map<T, HTMLButtonElement>())
  const enabled = options.filter(option => !option.disabled)
  const tabStop = enabled.find(option => option.value === value) ?? enabled[0]

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    onKeyDown?.(event)
    if (event.defaultPrevented) return
    const index = enabled.findIndex(option => buttons.current.get(option.value) === event.target)
    if (index === -1) return

    // Keep common/Segmented's wrapping arrows and Home/End, skipping disabled options.
    const last = enabled.length - 1
    let next: number
    if (event.key === 'ArrowRight' || (!tabs && event.key === 'ArrowDown')) {
      next = index === last ? 0 : index + 1
    } else if (event.key === 'ArrowLeft' || (!tabs && event.key === 'ArrowUp')) {
      next = index === 0 ? last : index - 1
    } else if (event.key === 'Home') {
      next = 0
    } else if (event.key === 'End') {
      next = last
    } else {
      return
    }

    event.preventDefault()
    const nextValue = enabled[next].value
    if (nextValue !== value) onChange(nextValue)
    buttons.current.get(nextValue)?.focus()
  }

  return useRender({
    defaultTagName: 'div',
    render,
    props: {
      'aria-label': label,
      ...props,
      role: tabs ? 'tablist' : 'radiogroup',
      'data-pattern-segmented': '',
      onKeyDown: handleKeyDown,
      children: options.map(option => (
        <button
          key={option.value}
          ref={button => {
            if (button) buttons.current.set(option.value, button)
            else buttons.current.delete(option.value)
          }}
          {...option.dataAttributes}
          id={option.id}
          type="button"
          role={tabs ? 'tab' : 'radio'}
          aria-controls={tabs ? option['aria-controls'] : undefined}
          aria-checked={tabs ? undefined : value === option.value}
          aria-selected={tabs ? value === option.value : undefined}
          disabled={option.disabled}
          tabIndex={tabStop === option ? 0 : -1}
          onClick={() => { if (value !== option.value) onChange(option.value) }}
        >
          {option.label}
        </button>
      )),
    },
  })
}
