import * as React from "react"
import { Loader2 } from "lucide-react"
import { cn } from "cn"
import { focusRing, hitArea } from "./hit-area"

/**
 * 只有四种权重。同一卡片 / 工具栏 / 弹窗内至多一个 primary（用 ButtonGroup 约束，开发期告警）。
 * 取消按钮用 secondary 或 ghost，与主按钮同高，不写成裸文本。文案用「动词+对象」，如「保存设置」。
 */
type ButtonWeight = "primary" | "secondary" | "ghost" | "destructive"

const weightClass: Record<ButtonWeight, string> = {
  primary:
    "border-[var(--ui-border-primary)] bg-[var(--ui-primary)] text-[var(--ui-on-primary)] hover:opacity-90",
  secondary:
    "border-[var(--ui-border-control)] bg-[var(--ui-surface-2)] text-[var(--ui-ink-1)] hover:bg-[var(--ui-surface-3)]",
  ghost:
    "border-transparent bg-transparent text-[var(--ui-ink-1)] hover:bg-[var(--ui-surface-3)]",
  // 独立样式：描边 + 危险色文字，不填充，和 primary 拉开
  destructive:
    "border-[var(--ui-danger)] bg-transparent text-[var(--ui-danger)] hover:bg-[var(--ui-surface-3)]",
}

const GroupContext = React.createContext<{ register: (id: symbol) => void } | null>(null)

type ButtonProps = React.ComponentProps<"button"> & {
  weight?: ButtonWeight
  compact?: boolean
  loading?: boolean
}

function Button({
  weight = "secondary",
  compact,
  loading,
  className,
  children,
  disabled,
  type = "button",
  ...props
}: ButtonProps) {
  const group = React.useContext(GroupContext)
  const id = React.useRef(Symbol("btn"))
  if (weight === "primary") group?.register(id.current)
  return (
    <button
      type={type}
      data-slot="button"
      data-weight={weight}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center gap-[var(--ui-space-8)] whitespace-nowrap border px-[var(--ui-space-16)] text-[length:var(--ui-text-2)] font-medium transition-colors",
        "rounded-[var(--ui-radius-control)] disabled:opacity-50",
        compact
          ? "h-[var(--ui-control-h-compact)]"
          : "h-[var(--ui-control-h)] [@media(pointer:coarse)]:h-[var(--ui-control-h-touch)] max-md:h-[var(--ui-control-h-touch)]",
        weightClass[weight],
        hitArea,
        focusRing,
        className
      )}
      {...props}
    >
      {/* 加载时内容保持占位（invisible），宽度不塌；转圈叠在上面 */}
      <span className={cn("inline-flex items-center gap-[var(--ui-space-8)]", loading && "invisible")}>
        {children}
      </span>
      {loading && (
        <Loader2 aria-hidden className="absolute size-4 animate-spin" />
      )}
    </button>
  )
}

/**
 * 卡片 / 工具栏 / 弹窗内的按钮容器：相邻按钮间距 ≥ 控件下限（中心距 ≥ 热区），
 * 并在开发期检查至多一个 primary。
 */
function ButtonGroup({ className, children, ...props }: React.ComponentProps<"div">) {
  const seen = React.useRef(new Set<symbol>())
  seen.current = new Set()
  const ctx = React.useMemo(
    () => ({
      register: (id: symbol) => {
        seen.current.add(id)
        if (seen.current.size > 1 && import.meta.env.DEV) {
          console.warn("ButtonGroup: 同一组内至多一个 primary 按钮")
        }
      },
    }),
    []
  )
  return (
    <GroupContext.Provider value={ctx}>
      <div
        role="group"
        data-slot="button-group"
        className={cn("flex flex-wrap items-center gap-[var(--ui-space-12)]", className)}
        {...props}
      >
        {children}
      </div>
    </GroupContext.Provider>
  )
}

export { Button, ButtonGroup }
export type { ButtonProps, ButtonWeight }
