import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Search } from 'lucide-react'
import { Control, ModalDialog } from '@/components/patterns'
import { MemberAvatar } from '@/components/bot/avatar'
import { useAllBots, useConversations } from '@/lib/queries'
import { useUi } from '@/store/ui'
import { ProjectMark } from './desktop-frame'

/** ⌘K on PC: the old sidebar search (projects, members, latest messages) as a dialog. */
export function GlobalSearch({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [query, setQuery] = useState('')
  const navigate = useNavigate()
  const openBot = useUi(s => s.openBot)
  const conversations = useConversations().data ?? []
  const bots = useAllBots().data?.filter(b => !b.deleted) ?? []
  const groups = conversations.filter(c => c.kind === 'group' && c.projectId)
  const term = query.trim().toLowerCase()
  const has = (text?: string) => !!text && text.toLowerCase().includes(term)
  const projects = groups.map((c, index) => ({ c, index, name: c.title.split(' · ')[0] }))
    .filter(({ c, name }) => !term || has(name) || conversations.some(item => item.projectId === c.projectId && has(item.preview)))
  const members = term ? bots.filter(b => has(b.name)).slice(0, 6) : []
  const close = (next: boolean) => { onOpenChange(next); if (!next) setQuery('') }
  const row = 'flex min-h-11 w-full items-center gap-(--ui-space-10) rounded-(--ui-radius-control) px-(--ui-space-10) text-start text-(length:--ui-text-2) hover:bg-(--ui-surface-3) focus-visible:bg-(--ui-surface-3) outline-none'
  return (
    <ModalDialog open={open} onOpenChange={close} title="搜索" size="sm" bodyClassName="grid gap-(--ui-space-12)">
      <label className="relative flex items-center">
        <Search aria-hidden className="pointer-events-none absolute start-(--ui-space-12) size-(--ui-icon-sm) text-(--iris-muted)" />
        <Control kind="input" id="project-search" type="search" autoFocus aria-label="搜索项目、消息或成员" placeholder="搜索项目、消息或成员"
          className="ps-(--ui-space-36)" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="grid gap-(--ui-space-2)" role="list" aria-label="搜索结果">
        {projects.map(({ c, index, name }) => {
          const hit = term && !has(name) ? conversations.find(item => item.projectId === c.projectId && has(item.preview)) : undefined
          return (
            <button key={c.id} type="button" role="listitem" className={row}
              onClick={() => { close(false); void navigate({ to: hit?.kind === 'pm' ? '/p/$pid/pm' : '/p/$pid/group', params: { pid: c.projectId! }, search: {} }) }}>
              <ProjectMark index={index} size="sm" />
              <span className="min-w-0 flex-1 truncate">{name}{hit && <span className="text-(--iris-muted)"> · {hit.preview}</span>}</span>
            </button>
          )
        })}
        {members.map(bot => (
          <button key={bot.id} type="button" role="listitem" className={row} onClick={() => { close(false); openBot(bot.id) }}>
            <MemberAvatar bot={bot} size={22} />
            <span className="min-w-0 flex-1 truncate">{bot.name}</span>
          </button>
        ))}
        {!projects.length && !members.length && <p className="px-(--ui-space-10) py-(--ui-space-12) text-(length:--ui-text-detail) text-(--iris-muted)">没有匹配的项目或成员</p>}
      </div>
    </ModalDialog>
  )
}
