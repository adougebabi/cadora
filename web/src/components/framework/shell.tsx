import { useState, type ReactNode } from 'react'
import { Bell, Bot, Boxes, ChevronDown, ChevronRight, CircleAlert, Crown, Inbox, Menu, Moon, PanelLeft, Plus, Search, SlidersHorizontal, Star, Sun, Terminal, UsersRound, X, Zap } from 'lucide-react'
import { Pill } from '@/components/common'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { frameworkProjects, type FrameworkProject } from '@/mock/framework'

export function SearchBox({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="framework-search">
      <Search aria-hidden />
      <label htmlFor={id} className={cn(value && 'sr-only')}><span>{label}</span></label>
      <Input id={id} type="search" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}

export function BotMark({ role, className }: { role: 'pm' | 'dev' | 'qa'; className?: string }) {
  const Icon = role === 'dev' ? Terminal : Bot
  return <span className={cn('framework-bot', className)} data-role={role} aria-hidden><Icon /></span>
}

interface SidebarProps {
  active: string
  onSelect: (id: string, pm?: boolean) => void
  onInbox: () => void
  onSettings: () => void
  onAdd: () => void
  onToggle: () => void
  inSheet?: boolean
}

export function FrameworkSidebar({ active, onSelect, onInbox, onSettings, onAdd, onToggle, inSheet }: SidebarProps) {
  const [query, setQuery] = useState('')
  const [openProjects, setOpenProjects] = useState(['research', 'mobile'])
  const [onlyActive, setOnlyActive] = useState(false)
  const projects = frameworkProjects.filter((project) => {
    const matches = `${project.name} ${project.group} PM Bot ${project.preview}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    return matches && (!onlyActive || project.running > 0)
  })
  return (
    <aside className="framework-sidebar" aria-label="项目导航">
      <div className="framework-side-top">
        <div className="framework-brand">
          <div><Boxes aria-hidden /> <span>Cadora</span></div>
          <Button variant="ghost" size="icon" aria-label={inSheet ? "关闭项目导航" : "收起项目导航"} onClick={onToggle}>{inSheet ? <X /> : <PanelLeft />}</Button>
        </div>
        <div className="framework-side-search">
          <SearchBox id={inSheet ? 'framework-mobile-search' : 'framework-project-search'} label="搜索项目、消息或 Agent" value={query} onChange={setQuery} />
          <Button size="icon" variant="outline" aria-label="只看运行中的项目" aria-pressed={onlyActive} onClick={() => setOnlyActive(!onlyActive)}><SlidersHorizontal /></Button>
        </div>
      </div>
      <nav className="framework-side-scroll">
        <button type="button" className="framework-inbox" onClick={onInbox}>
          <Inbox aria-hidden />
          <span className="framework-inbox-label"><strong>公共收件箱 <span>(Shared Inbox)</span></strong><small>跨项目待办、验收、异常通知</small></span>
          <Pill tone="warning" className="framework-notice">8 项待处理</Pill>
        </button>
        <section className="framework-projects" aria-labelledby={inSheet ? 'mobile-projects-label' : 'projects-label'}>
          <div className="framework-project-heading">
            <h2 id={inSheet ? 'mobile-projects-label' : 'projects-label'}>项目与智能体 <span>(PROJECTS &amp; AGENTS)</span></h2>
            <Button size="icon" variant="ghost" aria-label="查看项目列表" onClick={onAdd}><Plus /></Button>
          </div>
          {projects.length === 0 && <p className="framework-side-empty">没有匹配的项目</p>}
          {projects.map((project) => {
            const expanded = openProjects.includes(project.id) || Boolean(query)
            const Chevron = expanded ? ChevronDown : ChevronRight
            return (
              <div className="framework-project" key={project.id}>
                <button type="button" className="framework-project-title" aria-expanded={expanded} onClick={() => {
                  if (query) setQuery('')
                  setOpenProjects((current) => current.includes(project.id) ? current.filter((id) => id !== project.id) : [...current, project.id])
                }}>
                  <Chevron aria-hidden /><strong>{project.name}</strong>
                  {!expanded && <span className="framework-project-dot" aria-hidden />}
                </button>
                {expanded && <>
                  <button type="button" className="framework-nav-row" onClick={() => onSelect(project.id, true)}>
                    <span className="framework-pm-mark"><BotMark role="pm" /><Crown aria-hidden /></span>
                    <span className="framework-row-text"><strong>PM Bot</strong><small>{project.preview}</small></span>
                    <span className="framework-row-end"><time>{project.time}</time>{project.blocked > 0 && <Pill tone="destructive" className="framework-notice"><CircleAlert aria-hidden /> {project.blocked} 阻塞</Pill>}</span>
                  </button>
                  <button type="button" className="framework-nav-row" aria-current={active === project.id ? 'page' : undefined} onClick={() => onSelect(project.id)}>
                    <span className="framework-group-mark"><BotMark role="pm" /><BotMark role="dev" /><BotMark role="dev" /><BotMark role="qa" /></span>
                    <span className="framework-row-text"><strong>{project.group}</strong><small>Swarm 群聊 · {project.members}</small></span>
                    <span className="framework-row-end">
                      {project.blocked > 0 && <Pill tone="destructive" className="framework-notice"><CircleAlert aria-hidden /> {project.blocked} 阻塞</Pill>}
                      {project.running > 0 && <Pill tone="info" className="framework-notice"><Zap aria-hidden /> {project.running} 运行中</Pill>}
                    </span>
                  </button>
                </>}
              </div>
            )
          })}
        </section>
      </nav>
      <div className="framework-user">
        <span className="framework-user-avatar"><Avatar className="size-8"><AvatarFallback>AL</AvatarFallback></Avatar><span aria-hidden /></span>
        <span className="framework-row-text"><strong>Alex (编排管理员)</strong><small>Swarm 运行中 · 4 正常 / 1 异常</small></span>
        <Button size="icon" variant="ghost" aria-label="用户与外观设置" onClick={onSettings}><SlidersHorizontal /></Button>
      </div>
    </aside>
  )
}

export function FrameworkHeader({ project, sidebar, mobileOpen, setMobileOpen, showNavButton, openNav, light, toggleTheme, onSearch, onMembers, onFilters, onInbox }: {
  project: FrameworkProject
  sidebar: ReactNode
  mobileOpen: boolean
  setMobileOpen: (open: boolean) => void
  showNavButton: boolean
  openNav: () => void
  light: boolean
  toggleTheme: () => void
  onSearch: () => void
  onMembers: () => void
  onFilters: () => void
  onInbox: () => void
}) {
  const [starred, setStarred] = useState(false)
  const ThemeIcon = light ? Moon : Sun
  return (
    <header className="framework-header">
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetTrigger className="framework-mobile-trigger" render={<Button size="icon-touch" variant="ghost" aria-label="打开项目导航" />}>
          <Menu />
        </SheetTrigger>
        <SheetContent side="left" className="framework-nav-sheet" showCloseButton={false}>
          <SheetTitle className="sr-only">项目导航</SheetTitle>
          {sidebar}
        </SheetContent>
      </Sheet>
      {showNavButton && <Button size="icon" variant="ghost" className="framework-desktop-trigger" aria-label="展开项目导航" onClick={openNav}><PanelLeft /></Button>}
      <div className="framework-group-icon"><UsersRound aria-hidden /></div>
      <div className="framework-header-text">
        <h1>{project.title}</h1>
        <p>{project.id === 'research' ? 'PM Bot, Codex Bot, QA Bot, DevOps Bot + 6 位成员' : project.members}</p>
      </div>
      <div className="framework-header-actions">
        <Button size="icon" variant="ghost" aria-label="搜索当前视图" onClick={onSearch}><Search /></Button>
        <Button size="icon" variant="ghost" aria-label="查看成员" onClick={onMembers}><UsersRound /></Button>
        <Button size="icon" variant="ghost" aria-label="定位筛选" onClick={onFilters}><SlidersHorizontal /></Button>
        <Button size="icon" variant="ghost" aria-label="查看待处理通知" onClick={onInbox}><Bell /></Button>
        <Button size="icon" variant="ghost" aria-label="收藏项目组" aria-pressed={starred} onClick={() => setStarred(!starred)}><Star fill={starred ? 'currentColor' : 'none'} /></Button>
      </div>
      <Button size="icon" variant="ghost" className="framework-theme-button" aria-label={light ? '切换到暗色模式' : '切换到浅色模式'} onClick={toggleTheme}><ThemeIcon /></Button>
    </header>
  )
}
