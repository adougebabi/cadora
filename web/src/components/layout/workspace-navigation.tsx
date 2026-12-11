import { useState } from 'react'
import { Link, useRouterState } from '@tanstack/react-router'
import { Bot, ChevronDown, Command, Folder, Inbox, LayoutGrid, MessageSquare, Plus, Search, Server, Settings } from 'lucide-react'
import { Pill } from '@/components/common'
import { BotAvatar } from '@/components/bot/avatar'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { useAllBots, useConversations, useMe, useProjects } from '@/lib/queries'
import { useUi } from '@/store/ui'
import { cn } from '@/lib/utils'

const row = 'workspace-nav-row flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-start text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground'

export function WorkspaceNavigation({ onNavigate }: { onNavigate?: () => void }) {
  const [search, setSearch] = useState('')
  const openBot = useUi((s) => s.openBot)
  const projects = useProjects()
  const conversations = useConversations()
  const bots = useAllBots()
  const user = useMe().data?.user
  const { pathname, search: routeSearch } = useRouterState({ select: (s) => s.location })
  const term = search.trim().toLocaleLowerCase()
  const matches = (...values: string[]) => values.some((value) => value.toLocaleLowerCase().includes(term))
  const pending = conversations.data?.find((c) => c.kind === 'inbox')?.pending ?? 0
  const team = (bots.data ?? []).filter((b) => !b.deleted)
  const visibleProjects = (projects.data ?? []).filter((p) => matches(p.name, '任务看板', '项目群聊') || team.some((b) => b.projectId === p.id && matches(b.name, b.engine, b.role)))
  const agents = team.filter((b) => b.role !== 'pm' && matches(b.name, b.engine, b.role))
  const page = (path: string) => pathname === path ? 'page' as const : undefined

  return (
    <nav aria-label="工作区导航" className="flex h-full min-h-0 flex-col bg-sidebar">
      <div className="flex h-16 shrink-0 items-center gap-3 border-b px-4">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground"><Command className="size-4" aria-hidden /></span>
        <div className="min-w-0">
          <span className="block text-[15px] leading-tight font-semibold">Cadora</span>
          <span className="block text-xs text-muted-foreground">项目工作区</span>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-4">
        <search className="relative block">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input type="search" aria-label="搜索项目与智能体" placeholder="搜索项目、智能体" className="min-h-11 bg-background ps-8 text-[13px]" value={search} onChange={(e) => setSearch(e.target.value)} />
        </search>
        <div className="grid gap-0.5">
          {matches('公共收件箱') && <Link to="/inbox" className={row} aria-current={page('/inbox')} onClick={onNavigate}>
            <Inbox className="size-4 shrink-0" /><span className="flex-1">公共收件箱</span>
            {pending > 0 && <Pill tone="warning" className="shrink-0">{pending} 待处理</Pill>}
          </Link>}
          {matches('运行空间') && <Link to="/spaces" className={row} aria-current={page('/spaces')} onClick={onNavigate}>
            <Server className="size-4 shrink-0" /><span>运行空间</span>
          </Link>}
        </div>
        <section aria-labelledby="workspace-projects">
          <div className="flex items-center justify-between px-2.5 text-xs font-medium text-muted-foreground">
            <h2 id="workspace-projects">项目</h2>
            <Button variant="ghost" size="icon-touch" aria-label="新建项目" className="-me-2.5" render={<Link to="/projects/new" onClick={onNavigate} />}><Plus /></Button>
          </div>
          {visibleProjects.map((p) => {
            const pm = team.find((b) => b.projectId === p.id && b.role === 'pm')
            const group = conversations.data?.find((c) => c.id === `group:${p.id}`)
            const base = `/p/${p.id}`
            const groupOpen = pathname === `${base}/group`
            const boardOpen = groupOpen && 'tab' in routeSearch && routeSearch.tab === 'board'
            return (
              <details key={p.id} open className="group/project mb-1">
                <summary className={cn(row, 'list-none cursor-pointer text-foreground [&::-webkit-details-marker]:hidden')}>
                  <Folder className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                  <ChevronDown className="size-3.5 shrink-0 -rotate-90 text-muted-foreground group-open/project:rotate-0" />
                </summary>
                <div className="ms-3 grid gap-0.5 border-s ps-2">
                  <Link to="/p/$pid/group" params={{ pid: p.id }} search={{ tab: 'board' }} aria-current={boardOpen ? 'page' : undefined} className={row} onClick={onNavigate}>
                    <LayoutGrid className="size-4 shrink-0" /><span>任务看板</span>
                  </Link>
                  {pm && <Link to="/p/$pid/pm" params={{ pid: p.id }} aria-current={page(`${base}/pm`)} className={row} onClick={onNavigate}>
                    <Bot className="size-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{pm.name}</span><Pill tone={pm.status === 'working' ? 'info' : 'neutral'} className="shrink-0" dot>{pm.status === 'working' ? '处理中' : pm.status === 'offline' ? '离线' : pm.status === 'stuck' ? '受阻' : pm.status === 'waiting' ? '等待中' : '空闲'}</Pill>
                  </Link>}
                  <Link to="/p/$pid/group" params={{ pid: p.id }} aria-current={groupOpen && !boardOpen ? 'page' : undefined} className={row} onClick={onNavigate}>
                    <MessageSquare className="size-4 shrink-0" /><span className="min-w-0 flex-1">项目群聊</span>
                    {group && group.unread > 0 && <Pill tone="info" className="shrink-0">{group.unread} 条未读</Pill>}
                    {group && group.unread === 0 && <Pill tone="neutral" className="shrink-0">已读</Pill>}
                  </Link>
                </div>
              </details>
            )
          })}
        </section>
        <section aria-labelledby="workspace-agents">
          <h2 id="workspace-agents" className="px-2.5 py-2 text-xs font-medium text-muted-foreground">智能体</h2>
          {agents.map((b) => (
            <button key={b.id} type="button" className={row} onClick={() => {
              onNavigate?.()
              openBot(b.id)
            }}>
              <BotAvatar role={b.role} seed={b.avatar.seed} shape={b.avatar.shape} size={21} />
              <span className="min-w-0 flex-1 truncate">{b.name}</span>
              <span className="max-w-[42%] truncate text-xs">{b.engine}</span>
            </button>
          ))}
        </section>
        {term && !visibleProjects.length && !agents.length && !matches('公共收件箱', '运行空间') && <p role="status" className="px-2.5 text-[13px] text-muted-foreground">没有匹配的项目或智能体</p>}
      </div>
      <div className="pb-safe mt-auto shrink-0 border-t px-3 py-2">
        <Link to="/settings" className={row} aria-current={page('/settings')} onClick={onNavigate}>
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted font-medium text-foreground">{user?.slice(0, 1).toLocaleUpperCase()}</span>
          <span className="min-w-0 flex-1"><span className="block truncate font-medium text-foreground">{user}</span><span className="block text-xs">个人设置</span></span><Settings className="size-4 shrink-0" />
        </Link>
      </div>
    </nav>
  )
}
