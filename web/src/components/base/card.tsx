import * as React from "react"
import { cn } from "cn"

/**
 * 单一卡片形态：圆角 / 内边距 / 1px 低透明度描边都来自 --ui- token。
 * 嵌套最多一层：内层卡片通过 Card 的 nested 属性声明，圆角 = max(0, 外圆角 − 内边距)。
 * 静态卡片不带 hover；可点击卡片请用 interactive，且只在这时才有 hover。
 */
const NestedContext = React.createContext(false)

type CardProps = React.ComponentProps<"div"> & {
  /** 内层卡片（最多一层）。在已有 Card 内使用才生效。 */
  nested?: boolean
  /** 可点击卡片才允许 hover 反馈。 */
  interactive?: boolean
}

function Card({ className, nested, interactive, ...props }: CardProps) {
  const inside = React.useContext(NestedContext)
  if (nested && !inside && import.meta.env.DEV) {
    console.warn("Card: nested 只能用在另一个 Card 内部")
  }
  if (inside && !nested && import.meta.env.DEV) {
    console.warn("Card: 嵌套最多一层，内层请显式传 nested")
  }
  const isNested = nested && inside
  return (
    <NestedContext.Provider value={isNested ? true : !inside}>
      <div
        data-slot="card"
        className={cn(
          "border border-[var(--ui-border-card)] bg-[var(--ui-surface-2)] p-[var(--ui-space-card)] text-[length:var(--ui-text-2)] text-[var(--ui-ink-1)]",
          // inner = max(0, outer − padding)
          isNested
            ? "rounded-[max(0px,calc(var(--ui-radius-card)-var(--ui-space-card)))]"
            : "rounded-[var(--ui-radius-card)]",
          interactive &&
            "cursor-pointer transition-colors hover:bg-[var(--ui-surface-3)] focus-visible:outline-[length:var(--ui-focus-width)] focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)]",
          className
        )}
        {...props}
      />
    </NestedContext.Provider>
  )
}

export { Card }
export type { CardProps }
