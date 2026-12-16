import * as React from "react"
import { Inbox, SearchX } from "lucide-react"
import { cn } from "cn"
import { Button } from "../base/button"

/**
 * 三种规格：page（整页线框）、block（区块，40px 图标容器）、sidebar（侧栏迷你单行）。
 * 两种原因：empty（未创建，带新建入口）、filtered（筛选无结果，带重置筛选入口）。
 */
type EmptyStateProps = {
  size?: "page" | "block" | "sidebar"
  reason: "empty" | "filtered"
  title: string
  description?: string
  /** 新建入口（reason=empty）。文案用「动词+对象」。 */
  createLabel?: string
  onCreate?: () => void
  /** 重置筛选入口（reason=filtered）。 */
  resetLabel?: string
  onReset?: () => void
  icon?: React.ReactNode
  className?: string
}

function EmptyState({
  size = "block",
  reason,
  title,
  description,
  createLabel = "新建项目",
  onCreate,
  resetLabel = "重置筛选",
  onReset,
  icon,
  className,
}: EmptyStateProps) {
  const Default = reason === "filtered" ? SearchX : Inbox
  const action =
    reason === "filtered"
      ? { label: resetLabel, onClick: onReset }
      : { label: createLabel, onClick: onCreate }

  if (size === "sidebar") {
    return (
      <div
        data-slot="empty-state"
        data-size="sidebar"
        data-reason={reason}
        className={cn(
          "flex items-center gap-[var(--ui-space-8)] px-[var(--ui-space-8)] text-[length:var(--ui-text-3)] text-[var(--ui-ink-3)]",
          className
        )}
      >
        <span className="truncate">{title}</span>
        {action.onClick && (
          <Button weight="ghost" compact className="px-[var(--ui-space-8)]" onClick={action.onClick}>
            {action.label}
          </Button>
        )}
      </div>
    )
  }

  const page = size === "page"
  return (
    <div
      data-slot="empty-state"
      data-size={size}
      data-reason={reason}
      className={cn(
        "flex flex-col items-center text-center",
        page
          ? "gap-[var(--ui-space-16)] rounded-[var(--ui-radius-card)] border border-dashed border-[var(--ui-border-card)] p-[var(--ui-space-24)] py-[var(--ui-space-24)]"
          : "gap-[var(--ui-space-12)] p-[var(--ui-space-20)]",
        className
      )}
    >
      {!page && (
        <span
          aria-hidden
          className="flex size-[var(--ui-empty-icon)] items-center justify-center rounded-[var(--ui-radius-control)] bg-[var(--ui-surface-3)] text-[var(--ui-ink-2)]"
        >
          {icon ?? <Default className="size-5" />}
        </span>
      )}
      <div className="flex flex-col gap-[var(--ui-space-4)]">
        <p className="text-[length:var(--ui-text-2)] font-medium text-[var(--ui-ink-1)]">{title}</p>
        {description && (
          <p className="text-[length:var(--ui-text-3)] text-[var(--ui-ink-3)]">{description}</p>
        )}
      </div>
      {action.onClick && (
        <Button weight={reason === "empty" ? "primary" : "secondary"} onClick={action.onClick}>
          {action.label}
        </Button>
      )}
    </div>
  )
}

export { EmptyState }
export type { EmptyStateProps }
