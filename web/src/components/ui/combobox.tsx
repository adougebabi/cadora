import { useEffect, useId, useRef, useState, type ComponentProps, type ReactElement, type ReactNode, type Ref } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { Control } from '@/components/patterns/field'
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
  const input = useRef<HTMLInputElement>(null)
  const selectedLabel = options.find((o) => o.value === value)?.label ?? (value || placeholder)

  function changeOpen(next: boolean) {
    setOpen(next)
    if (!next) setQuery('')
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        className={cn(
          'flex h-(--field-control-height,var(--ui-control-h)) w-full min-w-0 items-center justify-between gap-2 rounded-(--ui-radius-control) border border-(--ui-border-control) bg-(--ui-surface-2) px-3 text-start text-(length:--ui-text-2) text-(--ui-ink-1) transition-colors outline-none select-none focus-visible:border-(--ui-focus) focus-visible:outline-2 focus-visible:outline-(--ui-focus) disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
      >
        <span className="min-w-0 truncate">{selectedLabel}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" side={side} initialFocus={input} className="w-[max(var(--anchor-width),14rem)] max-w-(--available-width) p-(--ui-space-8)">
        <ComboboxSearch
          options={options}
          selectedValue={value}
          query={query}
          onQueryChange={setQuery}
          onSelect={next => {
            onChange(next)
            changeOpen(false)
          }}
          placeholder={searchPlaceholder}
          status={emptyText}
          inputLabel={ariaLabel ?? searchPlaceholder}
          inputRef={input}
        />
      </PopoverContent>
    </Popover>
  )
}

/** The search and options used in a select menu or embedded in an editable field. */
export function ComboboxSearch({
  options,
  selectedValue,
  selectedText,
  query,
  filterText = query,
  onQueryChange,
  onSelect,
  placeholder,
  status,
  open = true,
  editable = false,
  readOnly = false,
  inputLabel,
  listLabel,
  inputRef,
  renderField,
}: {
  options: readonly ComboboxOption[]
  selectedValue: string
  selectedText?: string
  query: string
  filterText?: string
  onQueryChange: (query: string) => void
  onSelect: (value: string) => void
  placeholder: string
  status: string
  open?: boolean
  editable?: boolean
  readOnly?: boolean
  inputLabel?: string
  listLabel?: string
  inputRef: Ref<HTMLInputElement>
  renderField?: (input: ReactElement<ComponentProps<'input'>>) => ReactNode
}) {
  const [highlighted, setHighlighted] = useState<string>()
  const listId = useId()
  const listRef = useRef<HTMLUListElement>(null)
  const term = filterText.trim().toLowerCase()
  const matches = options.filter(option =>
    !term || [option.label, option.value, option.keywords].some(text => text?.toLowerCase().includes(term)),
  )
  const listOpen = open && matches.length > 0
  let activeIndex = matches.findIndex(option => option.value === highlighted)
  if (activeIndex === -1 && !editable) {
    activeIndex = Math.max(0, matches.findIndex(option => option.value === selectedValue))
  }
  const activeId = listOpen && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined

  useEffect(() => {
    if (!activeId) return
    const option = document.getElementById(activeId)
    const list = listRef.current
    if (!option || !list) return
    const item = option.getBoundingClientRect()
    const viewport = list.getBoundingClientRect()
    if (item.top < viewport.top) list.scrollTop += item.top - viewport.top
    if (item.bottom > viewport.bottom) list.scrollTop += item.bottom - viewport.bottom
  }, [activeId])

  const input = (
    <ComboboxSearchInput
      inputRef={inputRef}
      aria-label={inputLabel}
      aria-expanded={listOpen}
      aria-controls={listOpen ? listId : undefined}
      aria-activedescendant={activeId}
      placeholder={placeholder}
      value={query}
      readOnly={readOnly}
      onChange={event => {
        setHighlighted(undefined)
        onQueryChange(event.target.value)
      }}
      onKeyDown={event => {
        if (readOnly || event.nativeEvent.isComposing) return
        const { key } = event
        if (listOpen && (key === 'ArrowDown' || key === 'ArrowUp')) {
          event.preventDefault()
          const direction = key === 'ArrowDown' ? 1 : -1
          const start = activeIndex === -1 && direction < 0 ? 0 : activeIndex
          const next = (start + direction + matches.length) % matches.length
          setHighlighted(matches[next].value)
        } else if (key === 'Enter' && (activeId || !editable)) {
          event.preventDefault()
          if (activeId) {
            setHighlighted(undefined)
            onSelect(matches[activeIndex].value)
          }
        }
      }}
    />
  )

  return (
    <div className="grid min-w-0 gap-(--ui-space-8)">
      {renderField ? renderField(input) : input}
      {open && (listOpen ? (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={listLabel}
          className="max-h-(--ui-combobox-list-max-h) min-w-0 overflow-y-auto overscroll-contain rounded-(--ui-radius-control) border bg-muted p-(--ui-space-4)"
        >
          {matches.map((option, index) => {
            const selected = option.value === selectedValue
            return (
              <li
                key={option.value}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={selected}
                aria-disabled={readOnly || undefined}
                data-active={index === activeIndex || undefined}
                onPointerMove={() => { if (!readOnly) setHighlighted(option.value) }}
                onMouseDown={event => event.preventDefault()}
                onClick={() => {
                  if (readOnly) return
                  setHighlighted(undefined)
                  onSelect(option.value)
                }}
                className="flex min-h-(--ui-control-h-touch) min-w-0 cursor-pointer select-none items-center justify-between gap-(--ui-space-8) rounded-(--ui-radius-control) px-(--ui-space-8) text-(length:--ui-text-2) data-active:bg-accent data-active:text-accent-foreground"
              >
                <span className="min-w-0 truncate" title={option.label}>{option.label}</span>
                {selected && (
                  <span className="flex shrink-0 items-center gap-(--ui-space-4) text-(length:--ui-text-3) text-muted-foreground">
                    <Check className="size-(--ui-space-16) shrink-0" aria-hidden />{selectedText}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p role="status" className="text-(length:--ui-text-3) text-muted-foreground">{status}</p>
      ))}
    </div>
  )
}

function ComboboxSearchInput({ inputRef, ...props }: ComponentProps<'input'> & {
  inputRef: Ref<HTMLInputElement>
}) {
  return (
    <div className="relative min-w-0">
      <Search className="pointer-events-none absolute start-(--ui-space-12) top-1/2 size-(--ui-space-16) -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Control
        {...props}
        kind="input"
        ref={inputRef}
        role="combobox"
        aria-autocomplete="list"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        className="ps-(--ui-control-h-compact)"
      />
    </div>
  )
}
