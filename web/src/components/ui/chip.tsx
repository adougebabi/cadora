import { Toggle } from '@base-ui/react/toggle'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import './chip.css'

const control = 'group/ui-chip inline-flex w-auto min-w-0 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap text-(length:--ui-text-3) font-medium outline-none disabled:cursor-default disabled:opacity-50 [@media(max-width:768px),(pointer:coarse)]:min-h-(--ui-control-h-touch) [@media(max-width:768px),(pointer:coarse)]:min-w-(--ui-control-h-touch)'
const capsule = 'inline-flex h-(--ui-control-h-compact) min-w-0 max-w-full items-center gap-(--ui-space-4) rounded-(--ui-radius-pill) border border-(--ui-border-card) bg-(--ui-surface-2) px-(--ui-space-12) text-(--ui-ink-1) group-focus-visible/ui-chip:outline-2 group-focus-visible/ui-chip:outline-offset-[-2px] group-focus-visible/ui-chip:outline-(--ui-focus)'
const content = 'inline-flex min-w-0 items-center gap-(--ui-space-4) group-hover/ui-chip:opacity-(--ui-press-opacity) group-active/ui-chip:opacity-(--ui-press-opacity) group-data-[touch-pressed]/ui-chip:opacity-(--ui-press-opacity) [&_svg]:size-3.5 [&_svg]:shrink-0'

export function ChipButton({ children, className, fill = false, ...props }: Toggle.Props & { fill?: boolean }) {
  return (
    <Toggle {...props} data-ui-chip className={cn(control, className)}>
      {/* Pressed: every text inside the capsule (secondary notes included) takes the pressed foreground. */}
      <span data-ui-chip-capsule className={cn(capsule, 'group-aria-pressed/ui-chip:**:text-inherit', fill
        ? 'group-aria-pressed/ui-chip:border-(--ui-primary) group-aria-pressed/ui-chip:bg-(--ui-primary) group-aria-pressed/ui-chip:text-(--ui-on-primary)'
        : 'group-aria-pressed/ui-chip:border-(--ui-border-primary) group-aria-pressed/ui-chip:text-(--ui-primary-ink)')}>
        <span className={content}>{children}</span>
      </span>
    </Toggle>
  )
}

type ChipItem<T extends string> = Omit<Toggle.Props, 'value' | 'children' | 'pressed' | 'defaultPressed' | 'onPressedChange'> & {
  value: T
  label: ReactNode
  dataAttributes?: { [key: `data-${string}`]: string | undefined }
}

type Selection<T extends string> =
  | { mode?: 'toggle'; value: T; onChange: (value: T) => void }
  | { mode: 'filter'; selected: readonly T[]; onChange: (selected: T[]) => void }

export function Chip<T extends string>({
  label, items, className, 'data-testid': testId, flow = 'scroll', fill, ...selection
}: Selection<T> & {
  label: string
  items: readonly ChipItem<T>[]
  className?: string
  'data-testid'?: string
  flow?: 'scroll' | 'wrap'
  fill?: boolean
}) {
  const multiple = selection.mode === 'filter'
  return (
    <ToggleGroup<T> data-testid={testId} aria-label={label} data-ui-chips multiple={multiple}
      value={multiple ? selection.selected : [selection.value]}
      onValueChange={next => {
        if (multiple) selection.onChange(next)
        else if (next[0] !== undefined) selection.onChange(next[0])
      }}
      className={cn('flex min-w-0 max-w-full items-center gap-(--ui-space-8)',
        flow === 'wrap' ? 'flex-wrap' : 'no-scrollbar flex-nowrap overflow-x-auto overscroll-x-contain', className)}>
      {items.map(({ label: text, dataAttributes, ...item }) => (
        <ChipButton {...item} {...dataAttributes} key={item.value} fill={fill ?? multiple}>{text}</ChipButton>
      ))}
    </ToggleGroup>
  )
}
