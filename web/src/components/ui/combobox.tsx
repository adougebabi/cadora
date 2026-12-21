import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

export interface ComboboxOption {
  value: string
  label: string
  keywords?: string
}

export function Combobox({
  options,
  value,
  onChange,
  placeholder = '请选择',
  searchPlaceholder = '搜索选项…',
  emptyText = '无匹配项',
  disabled = false,
  side = 'bottom',
  className,
  'aria-label': ariaLabel,
  id,
}: {
  options: readonly ComboboxOption[]
  value: string
  onChange: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  disabled?: boolean
  side?: 'top' | 'bottom'
  className?: string
  'aria-label'?: string
  id?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const listId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => `${o.label} ${o.value} ${o.keywords ?? ''}`.toLowerCase().includes(q))
  }, [options, query])

  const selectedLabel = options.find((o) => o.value === value)?.label ?? (value || placeholder)

  useEffect(() => {
    if (!open) return
    const idx = Math.max(0, filtered.findIndex((o) => o.value === value))
    setActiveIndex(idx)
    requestAnimationFrame(() => {
      listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
    })
  }, [open, value]) // eslint-disable-line react-hooks/exhaustive-deps

  function closeAndRestore() {
    setOpen(false)
    setQuery('')
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  function selectOption(nextValue: string) {
    onChange(nextValue)
    closeAndRestore()
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
    >
      <PopoverTrigger
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={cn(
          'flex h-(--field-control-height,var(--ui-control-h)) w-full min-w-0 items-center justify-between gap-2 rounded-(--ui-radius-control) border border-(--ui-border-control) bg-(--ui-surface-2) px-3 text-start text-(length:--ui-text-2) text-(--ui-ink-1) transition-colors outline-none select-none focus-visible:border-(--ui-focus) focus-visible:outline-2 focus-visible:outline-(--ui-focus) disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
      >
        <span className="min-w-0 truncate">{selectedLabel}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" side={side} className="w-[max(var(--anchor-width),14rem)] max-w-(--available-width) p-0">
        <div className="flex items-center gap-2 border-b px-2.5 py-2">
          <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            autoFocus
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={filtered[activeIndex] ? `${listId}-${activeIndex}` : undefined}
            placeholder={searchPlaceholder}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                closeAndRestore()
              } else if (e.key === 'ArrowDown' && filtered.length) {
                e.preventDefault()
                setActiveIndex((i) => (i + 1) % filtered.length)
              } else if (e.key === 'ArrowUp' && filtered.length) {
                e.preventDefault()
                setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length)
              } else if (e.key === 'Enter') {
                e.preventDefault()
                if (filtered[activeIndex]) selectOption(filtered[activeIndex].value)
              }
            }}
            className="w-full min-w-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>
        <ul ref={listRef} id={listId} role="listbox" className="max-h-60 overflow-y-auto p-1">
          {filtered.length === 0 ? (
            <li className="px-2.5 py-3 text-center text-xs text-muted-foreground">{emptyText}</li>
          ) : (
            filtered.map((opt, idx) => {
              const selected = opt.value === value
              const active = idx === activeIndex
              return (
                <li
                  key={opt.value}
                  id={`${listId}-${idx}`}
                  role="option"
                  aria-selected={selected}
                  data-active={active || undefined}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectOption(opt.value)}
                  className={cn(
                    'flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 text-sm select-none',
                    active && 'bg-accent text-accent-foreground',
                    selected && 'font-medium text-primary-ink',
                  )}
                >
                  <span className="min-w-0 truncate">{opt.label}</span>
                  {selected && <Check className="size-3.5 shrink-0" aria-hidden />}
                </li>
              )
            })
          )}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
