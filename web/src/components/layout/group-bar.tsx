import { useIsDesktop } from '@/lib/use-desktop'
import type { ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { BookOpen, ChevronDown, ClipboardList, MessageSquare } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import type { GroupView } from '@/store/ui'
import type { Bot } from '@/lib/types'
import { TeamAvatar } from '@/components/bot/avatar'
import { MobileChatBar, MobileChatTitle } from '@/components/layout/mobile-chat-bar'

const VIEWS: { value: GroupView; label: string; icon: typeof MessageSquare }[] = [
  { value: 'chat', label: '群聊', icon: MessageSquare },
  { value: 'board', label: '任务看板', icon: ClipboardList },
  { value: 'knowledge', label: '项目知识', icon: BookOpen },
]

function ViewSwitcher({ name, view, onChange, boardCount, title, online, menu }: {
  name: string; view: GroupView; onChange: (view: GroupView) => void; boardCount?: number; menu?: ReactNode; title: string; online?: number
}) {
  const current = VIEWS.find(v => v.value === view)!
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${name} · ${current.label}，切换视图`}
        data-testid="group-view-switcher"
        className="flex min-h-11 min-w-0 max-w-full items-center rounded-lg hover:bg-black/[0.04] focus-visible:outline-2 focus-visible:outline-ring data-popup-open:bg-black/[0.04] dark:hover:bg-white/10 dark:data-popup-open:bg-white/10"
      >
        <MobileChatTitle
          title={<>
            <span className="max-w-full shrink-0 truncate">{name}</span>
            <span className="inline-flex min-w-0 max-w-full shrink-0 items-center gap-1">
              <span className="shrink-0 text-muted-foreground" aria-hidden>·</span>
              <span className="min-w-0 truncate">{title}{view === 'board' && boardCount != null && ' (' + boardCount + ')'}</span>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </span>
          </>}
          subtitle={online !== undefined && <span aria-label={online + ' 人在线'} className="flex items-center gap-1"><span className={cn('size-2 rounded-full', online ? 'bg-success' : 'bg-muted-foreground')}/>{online}</span>}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="w-48 rounded-xl p-1.5">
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

export function GroupBar({ name, view, onChange, boardCount, online, knowledgeCount, actions, menu, team }: {
  name: string; view: GroupView; onChange: (view: GroupView) => void; boardCount?: number; online?: number; knowledgeCount?: number; actions?: ReactNode; menu?: ReactNode
  /** Group members, shown as the group icon in the phone header. */
  team?: Bot[]
}) {
  const desktop = useIsDesktop('(min-width: 769px)')
  const navigate = useNavigate()
  const mobileTitle = view === 'chat' ? '群聊' : view === 'knowledge' ? '知识' : '看板'
  if (!desktop) return (
    <MobileChatBar testId="group-bar" className="min-[769px]:hidden"
      back={{ label: '返回', onClick: () => view === 'chat' ? navigate({to:'/'}) : onChange('chat') }}
      leading={team?.length ? <TeamAvatar team={team} size={36} /> : undefined}
      title={<ViewSwitcher name={name.split(' · ')[0]} view={view} onChange={onChange} boardCount={boardCount}
        menu={menu} title={mobileTitle} online={view === 'board' ? undefined : online} />}
      actions={<div className="flex shrink-0 items-center gap-1 [&_button]:size-11 [&_button]:rounded-full [&_button]:border [&_button]:border-border [&_button]:bg-card/60 [&_svg]:size-[19px]">{actions}</div>}
    />
  )
  return <DesktopProjectBar {...{name, view, onChange, boardCount, online, knowledgeCount, actions}} />
}

export function DesktopProjectBar({name, view, onChange, boardCount, online, knowledgeCount, actions}: {
  name: string; view?: GroupView; onChange: (view: GroupView) => void
  boardCount?: number; online?: number; knowledgeCount?: number; actions: ReactNode
}) {
  return (
    <header data-testid="group-bar" className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 bg-background px-4">
      <div className="min-w-0 flex-1 basis-40">
        <h1 className="truncate text-[15px] font-semibold">{name} <span className="font-normal text-muted-foreground">/ {view ? '项目组' : '空间'}</span></h1>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className={cn('size-1.5 rounded-full', online ? 'bg-info' : 'bg-muted-foreground')}/>
          在线智能体 {online ?? '未知'}
        </div>
      </div>
      <nav className="flex flex-wrap gap-1.5" aria-label="项目导航">
        {VIEWS.map(({value,label,icon: Icon}) => (
          <button key={value} className="filter-chip" aria-pressed={view === value} onClick={() => onChange(value)}>
            <Icon className="size-3.5" />
            {value === 'chat' ? '项目群聊' : label}
            {value !== 'chat' && <span>({(value === 'board' ? boardCount : knowledgeCount) ?? '未知'})</span>}
          </button>
        ))}
      </nav>
      <div className="flex items-center text-muted-foreground [&_[data-slot=button]]:rounded-full [&_svg]:size-[18px]">{actions}</div>
    </header>
  )
}
