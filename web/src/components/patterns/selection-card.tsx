import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import './selection-card.css'

export interface SelectionCardOption<T extends string> {
  value: T
  title: ReactNode
  description?: ReactNode
  disabled?: boolean
}

export function SelectionCardGroup<T extends string>({
  labelId,
  label,
  options,
  value,
  onChange,
  className,
}: {
  labelId?: string
  label?: string
  options: readonly SelectionCardOption<T>[]
  value: T
  onChange: (next: T) => void
  className?: string
}) {
  const groupId = useId()
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const enabled = options.filter((o) => !o.disabled)

  function moveFocus(currentValue: T, delta: 1 | -1) {
    const idx = enabled.findIndex((o) => o.value === currentValue)
    if (idx < 0 || enabled.length === 0) return
    const next = enabled[(idx + delta + enabled.length) % enabled.length]
    onChange(next.value)
    const optionIndex = options.findIndex((o) => o.value === next.value)
    refs.current[optionIndex]?.focus()
  }

  function handleKeyDown(e: KeyboardEvent<HTMLButtonElement>, opt: SelectionCardOption<T>) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault()
      moveFocus(opt.value, 1)
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault()
      moveFocus(opt.value, -1)
    }
  }

  return (
    <div
      role="radiogroup"
      aria-labelledby={labelId}
      aria-label={labelId ? undefined : label}
      className={cn('selection-card-grid', className)}
    >
      {options.map((opt, index) => {
        const checked = opt.value === value
        const firstEnabled = enabled[0]?.value === opt.value
        const tabIndex = opt.disabled ? -1 : checked || (!value && firstEnabled) ? 0 : -1
        return (
          <button
            key={opt.value}
            ref={(el) => { refs.current[index] = el }}
            id={`${groupId}-${opt.value}`}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-disabled={opt.disabled || undefined}
            tabIndex={tabIndex}
            onClick={() => { if (!opt.disabled) onChange(opt.value) }}
            onKeyDown={(e) => { if (!opt.disabled) handleKeyDown(e, opt) }}
            className="selection-card"
          >
            <div className="selection-card-head">
              <span className="selection-card-title">{opt.title}</span>
              <span aria-hidden className="selection-card-dot" />
            </div>
            {opt.description != null && <span className="selection-card-desc">{opt.description}</span>}
          </button>
        )
      })}
    </div>
  )
}
