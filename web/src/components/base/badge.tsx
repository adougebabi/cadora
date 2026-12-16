import * as React from "react"
import { cn } from "cn"
import { focusRing, hitArea } from "./hit-area"

/**
 * Badge：只读状态，无 hover、不可点。
 * 可切换 → Chip；高频胶囊动作 → Pill；可移除 → Tag（tag.tsx）。四者不混用。
 */
const base =
  "inline-flex items-center gap-[var(--ui-space-4)] rounded-[var(--ui-radius-pill)] px-[var(--ui-space-8)] text-[length:var(--ui-text-3)] font-medium"

function Badge({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="badge"
      className={cn(
        base,
        "h-[var(--ui-space-20)] bg-[var(--ui-surface-3)] text-[var(--ui-ink-2)]",
        className
      )}
      {...props}
    />
  )
}

/** Chip：可切换的筛选项，必带 aria-pressed。 */
type ChipProps = Omit<React.ComponentProps<"button">, "onClick" | "aria-pressed"> & {
  pressed: boolean
  onPressedChange: (pressed: boolean) => void
}

function Chip({ pressed, onPressedChange, className, ...props }: ChipProps) {
  return (
    <button
      type="button"
      data-slot="chip"
      aria-pressed={pressed}
      onClick={() => onPressedChange(!pressed)}
      className={cn(
        base,
        "h-[var(--ui-control-h-compact)] border transition-colors",
        pressed
          ? "border-[var(--ui-border-primary)] bg-[var(--ui-primary)] text-[var(--ui-on-primary)]"
          : "border-[var(--ui-border-control)] bg-[var(--ui-surface-2)] text-[var(--ui-ink-1)] hover:bg-[var(--ui-surface-3)]",
        hitArea,
        focusRing,
        className
      )}
      {...props}
    />
  )
}

/** Pill：高频胶囊动作（一次触发，无选中态）。 */
function Pill({ className, type = "button", ...props }: React.ComponentProps<"button">) {
  return (
    <button
      type={type}
      data-slot="pill"
      className={cn(
        base,
        "h-[var(--ui-control-h-compact)] border border-[var(--ui-border-control)] bg-[var(--ui-surface-2)] px-[var(--ui-space-12)] text-[var(--ui-ink-1)] transition-colors hover:bg-[var(--ui-surface-3)]",
        hitArea,
        focusRing,
        className
      )}
      {...props}
    />
  )
}

/** Tag：可移除。移除按钮有独立热区与可读名称。 */
type TagProps = Omit<React.ComponentProps<"span">, "children"> & {
  children: React.ReactNode
  onRemove: () => void
  removeLabel?: string
}

function Tag({ children, onRemove, removeLabel, className, ...props }: TagProps) {
  const label = removeLabel ?? `移除${typeof children === "string" ? children : "标签"}`
  return (
    <span
      data-slot="tag"
      className={cn(
        base,
        "h-[var(--ui-control-h-compact)] border border-[var(--ui-border-control)] bg-[var(--ui-surface-2)] pr-0 text-[var(--ui-ink-1)]",
        className
      )}
      {...props}
    >
      {children}
      <button
        type="button"
        aria-label={label}
        onClick={onRemove}
        className={cn(
          "inline-flex size-[var(--ui-control-h-compact)] items-center justify-center rounded-[var(--ui-radius-pill)] text-[var(--ui-ink-3)] hover:text-[var(--ui-ink-1)]",
          hitArea,
          focusRing
        )}
      >
        <span aria-hidden>×</span>
      </button>
    </span>
  )
}

export { Badge, Chip, Pill, Tag }
export type { ChipProps, TagProps }
