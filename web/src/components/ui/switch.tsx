"use client"

import { useRef, useState, type PointerEvent } from "react"
import { Switch as SwitchPrimitive } from "@base-ui/react/switch"
import { cn } from "cn"
import "./switch.css"

function Switch({
  className,
  size = "default",
  disabled,
  checked,
  onCheckedChange,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  onClick,
  ...props
}: SwitchPrimitive.Root.Props & {
  size?: "sm" | "default"
}) {
  const [pressed, setPressed] = useState(false)
  const dragRef = useRef<{ startX: number; dragged: boolean; toggledByDrag: boolean }>({
    startX: 0,
    dragged: false,
    toggledByDrag: false,
  })

  function handlePointerDown(e: PointerEvent<HTMLElement>) {
    onPointerDown?.(e as never)
    if (disabled || e.button !== 0) return
    dragRef.current = { startX: e.clientX, dragged: false, toggledByDrag: false }
    setPressed(true)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* synthetic pointer events may not support capture */
    }
  }

  function handlePointerMove(e: PointerEvent<HTMLElement>) {
    onPointerMove?.(e as never)
    if (!pressed || disabled) return
    const dx = e.clientX - dragRef.current.startX
    if (Math.abs(dx) > 4) dragRef.current.dragged = true
    if (!dragRef.current.toggledByDrag && checked !== undefined && onCheckedChange) {
      const rect = e.currentTarget.getBoundingClientRect()
      const pastMid = checked
        ? e.clientX < rect.left + rect.width * 0.45
        : e.clientX > rect.left + rect.width * 0.55
      if (pastMid) {
        dragRef.current.toggledByDrag = true
        onCheckedChange(!checked, {} as never)
      }
    }
  }

  function release(e: PointerEvent<HTMLElement>) {
    setPressed(false)
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      /* ignore */
    }
  }

  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      data-pressed={pressed ? "true" : undefined}
      disabled={disabled}
      checked={checked}
      onCheckedChange={onCheckedChange}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => {
        release(e)
        onPointerUp?.(e as never)
      }}
      onPointerCancel={(e) => {
        release(e)
        onPointerCancel?.(e as never)
      }}
      onLostPointerCapture={(e) => {
        setPressed(false)
        onLostPointerCapture?.(e as never)
      }}
      onClick={(e) => {
        if (dragRef.current.toggledByDrag) {
          dragRef.current.toggledByDrag = false
          e.preventDefault()
          return
        }
        onClick?.(e as never)
      }}
      className={cn("stretch-switch", className)}
      {...props}
    >
      <SwitchPrimitive.Thumb data-slot="switch-thumb" />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
