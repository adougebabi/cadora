import { useIsDesktop } from '@/lib/use-desktop'
import { useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { BookOpen, ChevronDown, ChevronLeft, ClipboardList, MessageSquare } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import type { GroupView } from '@/store/ui'

const VIEWS: { value: GroupView; label: string; icon: typeof MessageSquare }[] = [
  { value: 'chat', label: '群聊', icon: MessageSquare },
  { value: 'board', label: '任务看板', icon: ClipboardList },
  { value: 'knowledge', label: '项目知识', icon: BookOpen },
]

// ui-design-language 二.3: reading down a long chat or list folds the top bar into a capsule; scrolling back up restores it.
// Only scrolls the user caused count, so auto-scrolling to the newest message on entry keeps the full bar.
// oxlint-disable-next-line react/only-export-components -- the hook only drives this bar
export function useScrollCollapse(resetKey: string) {
  // Keyed by view, so switching project or view starts with the full bar again.
  const [state, setState] = useState({ key: resetKey, collapsed: false })
  const collapsed = state.key === resetKey && state.collapsed
  const last = useRef(new WeakMap<EventTarget, number>())
  const userUntil = useRef(0)
  const settleUntil = useRef(0)
  const holding = useRef(false)
  const change = (next: boolean) => {
    if (next === collapsed) return
    // The bar's height change resizes the scroller; ignore the scroll events that clamp causes.
    settleUntil.current = performance.now() + 350
    setState({ key: resetKey, collapsed: next })
  }
  const intent = () => { userUntil.current = performance.now() + 700 }
  const press = () => { holding.current = true }
  const release = () => { holding.current = false; userUntil.current = performance.now() + 1200 }
  return {
    collapsed,
    expand: () => change(false),
    handlers: {
      onWheelCapture: intent,
      onKeyDownCapture: intent,
      onTouchStartCapture: press,
      onTouchEndCapture: release,
      onTouchCancelCapture: release,
      onMouseDownCapture: press,
      onMouseUpCapture: release,
      onScrollCapture: (e: SyntheticEvent) => {
        const el = e.target
        // React bubbles events out of portals too; only the page's own scrollers count, not an open menu.
        if (!(el instanceof HTMLElement) || !(e.currentTarget as Node).contains(el) || el.matches('textarea, input')) return
        const top = el.scrollTop
        const prev = last.current.get(el) ?? top
        last.current.set(el, top)
        const now = performance.now()
        if (now < settleUntil.current) return
        if (top <= 4) return change(false)
        if (!holding.current && now > userUntil.current) return
        const delta = top - prev
        if (delta > 6 && top > 48) change(true)
        else if (delta < -6) change(false)
      },
    },
  }
}

function BackButton({ className }: { className?: string }) {
  return (
    <Link to="/" aria-label="返回工作台" className={cn('grid size-11 shrink-0 place-items-center rounded-full text-foreground hover:bg-black/[0.04] focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-white/10', className)}>
      <ChevronLeft className="size-5" />
    </Link>
  )
}

function ViewSwitcher({ name, view, onChange, boardCount, compact, title, online, menu }: {
  name: string; view: GroupView; onChange: (view: GroupView) => void; boardCount?: number; compact?: boolean; menu?: ReactNode; title?: string; online?: number
}) {
  const current = VIEWS.find(v => v.value === view)!
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${name} · ${current.label}，切换视图`}
        data-testid="group-view-switcher"
        className={cn('flex min-h-11 min-w-0 max-w-full items-center gap-1 rounded-full font-medium hover:bg-black/[0.04] focus-visible:outline-2 focus-visible:outline-ring data-popup-open:bg-black/[0.04] dark:hover:bg-white/10 dark:data-popup-open:bg-white/10',
          title ? 'flex-col items-start! justify-center rounded-lg! gap-0! text-[16px] font-semibold!' : compact ? 'pe-3 ps-0.5 text-[13px]' : 'px-3 text-[15px]')}
      >
        <span className="flex max-w-full items-center gap-1">
        <span className="min-w-0 truncate">{name}</span>
        <span className="shrink-0 text-muted-foreground" aria-hidden>·</span>
        <span className="shrink-0">{title ?? current.label}{title && view === 'board' && boardCount != null && ' (' + boardCount + ')'}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </span>
        {online !== undefined && <span aria-label={online + ' 人在线'} className="flex items-center gap-1 text-xs font-normal text-muted-foreground"><span className={cn('size-2 rounded-full', online ? 'bg-success' : 'bg-muted-foreground')}/>{online}</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={compact ? 'start' : 'center'} className="w-48 rounded-xl p-1.5">
        <DropdownMenuRadioGroup value={view} onValueChange={(v: GroupView) => onChange(v)}>
          {VIEWS.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem key={value} value={value} closeOnClick
              className="min-h-11 gap-2.5 rounded-lg px-2.5 text-[15px] data-checked:bg-[#4F46E5]/[0.08] data-checked:font-medium data-checked:text-[#4F46E5] data-checked:**:text-[#4F46E5] dark:data-checked:bg-primary/15 dark:data-checked:text-primary dark:data-checked:**:text-primary">
              <Icon className="text-muted-foreground" />
              {label}
              {value === 'board' && boardCount !== undefined && <span className="text-xs text-muted-foreground tabular-nums">{boardCount}</span>}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {menu}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function GroupBar({ name, view, onChange, boardCount, online, collapsed, actions, menu }: {
  name: string; view: GroupView; onChange: (view: GroupView) => void; boardCount?: number; online?: number; collapsed: boolean; actions?: ReactNode; menu?: ReactNode
}) {
  const desktop = useIsDesktop('(min-width: 769px)')
  const navigate = useNavigate()
  const mobileTitle = view === 'chat' ? '群聊' : view === 'knowledge' ? '知识' : '看板'
  if (!desktop) return (
    <header data-testid="group-bar" className="flex h-16 shrink-0 items-center gap-1 border-b bg-background px-2 min-[769px]:hidden">
      <button aria-label="返回" onClick={() => view === 'chat' ? navigate({to:'/'}) : onChange('chat')}
        className="grid size-11 shrink-0 place-items-center rounded-full border bg-card/60 hover:bg-muted"><ChevronLeft className="size-5"/></button>
      <div className="min-w-0 flex-1 ps-1">
        <ViewSwitcher name={name.split(' · ')[0]} view={view} onChange={onChange} boardCount={boardCount}
          menu={menu} title={mobileTitle} online={view === 'board' ? undefined : online} />
      </div>
      <div className="flex shrink-0 items-center gap-1 [&_button]:size-11 [&_button]:rounded-full [&_button]:border [&_button]:border-border [&_button]:bg-card/60 [&_svg]:size-[19px]">{actions}</div>
    </header>
  )
  return <>
    <div className={cn('shrink-0 overflow-hidden transition-[height,opacity] duration-200 ease-out motion-reduce:transition-none', collapsed ? 'h-0 opacity-0' : 'h-12 opacity-100')}
      inert={collapsed}>
      <header data-testid="group-bar" className="grid h-12 grid-cols-[1fr_minmax(0,auto)_1fr] items-center gap-1 bg-background px-1 sm:px-3">
        <BackButton className="justify-self-start" />
        <ViewSwitcher name={name} view={view} onChange={onChange} boardCount={boardCount} />
        <div className="flex items-center justify-self-end text-muted-foreground [&_[data-slot=button]]:rounded-full [&_svg]:size-[18px]">{actions}</div>
      </header>
    </div>
    {collapsed && (
      <div data-testid="group-bar-capsule"
        className="max-[769px]:hidden absolute start-2 top-2 z-30 flex h-11 max-w-[calc(100%-1rem)] items-center rounded-full border border-gray-200/70 bg-white/90 shadow-sm backdrop-blur-md animate-in fade-in-0 slide-in-from-top-2 duration-200 motion-reduce:animate-none dark:border-border dark:bg-card/90">
        <BackButton />
        <ViewSwitcher name={name} view={view} onChange={onChange} boardCount={boardCount} compact />
      </div>
    )}
  </>
}
