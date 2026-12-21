import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { cn } from '@/lib/utils'
import './clamped-fill-slider.css'

export interface SliderStep<T extends string> {
  value: T
  label: string
}

const MIN_FILL_PX = 84

export function ClampedFillSlider<T extends string>({
  steps,
  value,
  onChange,
  disabled = false,
  className,
  'aria-label': ariaLabel,
  id,
}: {
  steps: readonly SliderStep<T>[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
  'aria-label'?: string
  id?: string
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const [trackWidth, setTrackWidth] = useState(240)
  const [dragRatio, setDragRatio] = useState<number | null>(null)

  useEffect(() => {
    const el = trackRef.current
    if (!el) return
    const update = () => setTrackWidth(el.clientWidth || 240)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const maxIndex = Math.max(0, steps.length - 1)
  const currentIndex = Math.max(0, steps.findIndex((s) => s.value === value))
  const currentStep = steps[currentIndex] ?? steps[0]
  const maxStep = steps[maxIndex] ?? currentStep

  const ratio = dragRatio ?? (maxIndex > 0 ? currentIndex / maxIndex : 0)
  const innerW = Math.max(MIN_FILL_PX + 24, trackWidth - 8)
  const fillW = MIN_FILL_PX + ratio * (innerW - MIN_FILL_PX)
  const rightLabelOpacity = maxIndex > 0 ? Math.max(0, Math.min(1, (innerW - fillW - 24) / 48)) : 0

  function ratioFromClientX(clientX: number) {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || maxIndex === 0) return 0
    const usable = Math.max(1, rect.width - MIN_FILL_PX - 8)
    const raw = (clientX - rect.left - MIN_FILL_PX - 4) / usable
    return Math.max(0, Math.min(1, raw))
  }

  function commitRatio(nextRatio: number) {
    if (maxIndex === 0) return
    const nextIdx = Math.round(nextRatio * maxIndex)
    const target = steps[nextIdx]
    if (target && target.value !== value) onChange(target.value)
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (disabled || maxIndex === 0 || e.button !== 0) return
    const nextRatio = ratioFromClientX(e.clientX)
    setDragRatio(nextRatio)
    commitRatio(nextRatio)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (dragRatio === null || disabled || maxIndex === 0) return
    const nextRatio = ratioFromClientX(e.clientX)
    setDragRatio(nextRatio)
    commitRatio(nextRatio)
  }

  function release(e: PointerEvent<HTMLDivElement>) {
    if (dragRatio === null) return
    setDragRatio(null)
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      /* ignore */
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (disabled || maxIndex === 0) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = steps[Math.min(maxIndex, currentIndex + 1)]
      if (next) onChange(next.value)
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault()
      const prev = steps[Math.max(0, currentIndex - 1)]
      if (prev) onChange(prev.value)
    } else if (e.key === 'Home') {
      e.preventDefault()
      if (steps[0]) onChange(steps[0].value)
    } else if (e.key === 'End') {
      e.preventDefault()
      if (steps[maxIndex]) onChange(steps[maxIndex].value)
    }
  }

  return (
    <div
      ref={trackRef}
      id={id}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      aria-valuemin={0}
      aria-valuemax={maxIndex}
      aria-valuenow={currentIndex}
      aria-valuetext={currentStep?.label}
      data-dragging={dragRatio !== null ? 'true' : undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={() => setDragRatio(null)}
      onKeyDown={handleKeyDown}
      className={cn('clamped-slider', className)}
    >
      {maxIndex > 0 && (
        <span aria-hidden className="clamped-slider-max" style={{ opacity: rightLabelOpacity }}>
          {maxStep?.label}
        </span>
      )}
      <div className="clamped-slider-fill" style={{ inlineSize: fillW }}>
        <span className="truncate">{currentStep?.label ?? ''}</span>
        <span aria-hidden className="clamped-slider-grip" />
      </div>
    </div>
  )
}
