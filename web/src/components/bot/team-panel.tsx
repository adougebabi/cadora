import { Link, useNavigate } from '@tanstack/react-router'
import { ChevronRight, FileText, MessageSquare, Settings2, UsersRound, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { TimeAgo } from '@/components/common'
import { Action, ModalDialog, SideSheet } from '@/components/patterns'
import { isRunningTask } from '@/lib/queue'
import { useAllBots, useProject, useTasks } from '@/lib/queries'
import type { Bot, Task } from '@/lib/types'
import { useUi } from '@/store/ui'
import { MemberAvatar } from './avatar'
import { useIsDesktop } from '@/lib/use-desktop'

/** How long ago something counts as 「刚刚完成」. */
const RECENT_MS = 6 * 60 * 60 * 1000
const waitingStates = new Set<Task['state']>(['awaiting_approval', 'awaiting_merge'])

type Group = 'working' | 'waiting' | 'done' | 'idle'
type Entry = { bot: Bot; group: Group; task?: Task }

export function RoleTag({ role }: { role: Bot['role'] }) {
  const { t } = useTranslation()
  return <span data-role-tag={role} className="iris-role-tag">{role === 'pm' ? 'PM' : t(`role.${role}`)}</span>
}

function ownedBy(bot: Bot) {
  return (task: Task) => (task.runBotId ?? task.botId) === bot.id || task.botId === bot.id
}

/** Each member's place in the panel: what they run, what waits on you, what they just finished. */
function teamEntries(bots: Bot[], tasks: Task[], now: number): Entry[] {
  return bots.map(bot => {
    const mine = tasks.filter(ownedBy(bot)).filter(task => task.kind !== 'parent')
    const current = mine.find(task => task.id === bot.currentTaskId) ?? mine.find(isRunningTask)
    if (current && !waitingStates.has(current.state)) return { bot, group: 'working', task: current }
    const waiting = (current && waitingStates.has(current.state) ? current : undefined) ?? mine.find(task => waitingStates.has(task.state))
    if (waiting) return { bot, group: 'waiting', task: waiting }
    const done = mine.filter(task => task.state === 'done' && now - task.updatedAt < RECENT_MS).sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (done) return { bot, group: 'done', task: done }
    return { bot, group: bot.status === 'working' ? 'working' : 'idle' }
  })
}

/** One line under the task title: progress, the version waiting for you, or when it finished. */
function entryMeta({ bot, group, task }: Entry, t: TFunction): ReactNode {
  if (!task) return bot.activity || t(`botStatus.${bot.status}`)
  if (group === 'done') return <>完成于 <TimeAgo at={task.updatedAt} /></>
  if (group === 'waiting') return task.state === 'awaiting_merge' ? '等你确认合并' : task.plan ? `方案 v${task.plan.version} 等你拍板` : '等你确认'
  const checked = task.criteria.filter(c => c.status === 'pass').length
  if (task.state === 'verifying' && task.criteria.length) return `已完成 ${checked} / ${task.criteria.length} 项`
  if (task.execution) return `第 ${task.execution.attempt} 次运行 · ${task.execution.percent}%`
  return <>{t(`taskState.${task.state}`)} · <TimeAgo at={task.updatedAt} /></>
}

const groupTitle: Record<Exclude<Group, 'idle'>, string> = { working: '正在工作', waiting: '等待确认', done: '刚刚完成' }

/** Cadora Iris 成员与动态 (K 09 / K 12): the team grouped by what they are doing, as a side panel. */
export function MemberSheet() {
  const pid = useUi(s => s.memberSheet)
  const openMembers = useUi(s => s.openMembers)
  // PC (Cadora Channels G08): a floating 成员与动态 panel; the phone keeps its sheet with the two links.
  const desktop = useIsDesktop('(min-width: 769px)')
  return (
    <SideSheet open={!!pid} onOpenChange={open => !open && openMembers(null)} title={desktop ? '成员与动态' : <TeamTitle pid={pid} />}
      description={pid ? desktop ? <TeamCount pid={pid} /> : <TeamOnline pid={pid} /> : undefined}
      className={desktop ? 'iris-team-sheet iris-team-float' : 'iris-team-sheet'}
      footer={pid && !desktop ? <TeamFooter pid={pid} onDone={() => openMembers(null)} /> : undefined}>
      {pid && <TeamBody pid={pid} />}
    </SideSheet>
  )
}

function TeamTitle({ pid }: { pid: string | null }) {
  const project = useProject(pid ?? '')
  return <>{(pid && project.data?.name) || '成员与动态'}</>
}

function useTeam(pid: string) {
  const bots = useAllBots()
  return (bots.data ?? []).filter(b => b.projectId === pid && !b.deleted)
}

function TeamCount({ pid }: { pid: string }) {
  const project = useProject(pid)
  const team = useTeam(pid)
  return <>{project.data?.name || pid} · {team.length} 位成员</>
}

function TeamOnline({ pid }: { pid: string }) {
  const team = useTeam(pid)
  const online = team.filter(b => b.status !== 'offline').length
  return <span className="inline-flex items-center gap-(--ui-space-6)"><span className="iris-team-dot" aria-hidden />{online} 位成员在线</span>
}

function TeamBody({ pid }: { pid: string }) {
  const { t } = useTranslation()
  const team = useTeam(pid)
  const tasks = useTasks(pid)
  const openBot = useUi(s => s.openBot)
  const openMembers = useUi(s => s.openMembers)
  // eslint-disable-next-line react-hooks/purity -- 「刚刚完成」 is judged against the time the panel opens.
  const now = Date.now()
  const entries = teamEntries(team, tasks.data ?? [], now)
  const [showIdle, setShowIdle] = useState(false)
  const desktop = useIsDesktop('(min-width: 769px)')
  const groups = (['working', 'waiting', 'done', 'idle'] as const)
    .map(group => ({ group, items: entries.filter(entry => entry.group === group) }))
    .filter(({ items }) => items.length)
  if (!team.length) return <p className="text-(--ui-ink-3)">这个项目还没有成员。</p>
  const idle = groups.find(item => item.group === 'idle')
  const recent = (tasks.data ?? []).filter(task => task.updatedAt).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3)
  return (
    <div className="grid gap-(--ui-space-24)">
      {groups.filter(item => item.group !== 'idle' || showIdle).map(({ group, items }) => (
        <section key={group} aria-label={group === 'idle' ? '其他成员' : groupTitle[group]} data-team-group={group}>
          <h3 className="iris-team-heading">{group === 'idle' ? '其他成员' : groupTitle[group]}<span>{items.length}</span></h3>
          <ul className="grid">
            {items.map(entry => (
              <li key={entry.bot.id}>
                <button type="button" className="iris-team-row" onClick={() => { openMembers(null); openBot(entry.bot.id) }} aria-label={`${entry.bot.name}的资料`}>
                  <MemberAvatar bot={entry.bot} size={44} />
                  <span className="grid min-w-0 flex-1 gap-(--ui-space-2) text-start">
                    <span className="flex min-w-0 items-center gap-(--ui-space-8)">
                      <b className="truncate font-semibold text-(--ui-ink-1)">{entry.bot.name}</b>
                      <RoleTag role={entry.bot.role} />
                    </span>
                    {entry.task && <span className="truncate text-(--ui-ink-1)">{entry.task.title}</span>}
                    <span className="truncate text-(length:--ui-text-3) text-(--ui-ink-3)">{entryMeta(entry, t)}</span>
                  </span>
                  <ChevronRight className="size-(--ui-icon-sm) shrink-0 text-(--ui-ink-3)" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {idle && !showIdle && (desktop
        ? <button type="button" className="iris-team-more" onClick={() => setShowIdle(true)}>显示其余 {idle.items.length} 位成员</button>
        // Cadora Mobile M14: the idle members fold into one row.
        : <button type="button" className="iris-team-row iris-team-others" onClick={() => setShowIdle(true)}>
            <UsersRound aria-hidden className="size-(--ui-icon-sm) shrink-0 text-(--ui-ink-3)" />
            <span className="flex-1 text-start text-(--ui-ink-1)">其他成员</span>
            <span className="text-(length:--ui-text-3) text-(--ui-ink-3)">{idle.items.length} 人</span>
            <ChevronRight className="size-(--ui-icon-sm) shrink-0 text-(--ui-ink-3)" aria-hidden />
          </button>)}
      {recent.length > 0 && <section aria-label="最近动态" data-team-group="recent">
        <h3 className="iris-team-heading">最近动态</h3>
        <ul className="grid gap-(--ui-space-10)">
          {recent.map(task => <li key={task.id} className="flex min-w-0 items-baseline gap-(--ui-space-12) text-(length:--ui-text-3)">
            <TimeAgo at={task.updatedAt} className="shrink-0 text-(--ui-ink-3)" />
            <span className="min-w-0 truncate text-(--ui-ink-1)">{task.title} · {t(`taskState.${task.state}`)}</span>
          </li>)}
        </ul>
      </section>}
    </div>
  )
}

function TeamFooter({ pid, onDone }: { pid: string; onDone: () => void }) {
  return (
    <div className="grid w-full grid-cols-2 gap-(--ui-space-16)">
      <Action variant="secondary" className="iris-team-link" nativeButton={false} role="link" render={<Link to="/p/$pid/group" params={{ pid }} onClick={onDone} />}>
        <MessageSquare aria-hidden />项目群聊
      </Action>
      <Action variant="secondary" className="iris-team-link" nativeButton={false} role="link" render={<Link to="/p/$pid/pm" params={{ pid }} onClick={onDone} />}>
        <FileText aria-hidden />联系 PM
      </Action>
    </div>
  )
}

/**
 * Cadora Iris 成员资料 (K 11): who the member is and what they are on, from any avatar.
 * Settings (engine, model tiers, quota) are one step further, behind 配置成员.
 */
export function MemberProfile({ bot, open, onClose, onConfigure }: {
  bot: Bot
  open: boolean
  onClose: () => void
  onConfigure: () => void
}) {
  const { t } = useTranslation()
  const tasks = useTasks(bot.projectId)
  const openMembers = useUi(s => s.openMembers)
  const navigate = useNavigate()
  const mine = (tasks.data ?? []).filter(ownedBy(bot)).filter(task => task.kind !== 'parent')
  const current = mine.find(task => task.id === bot.currentTaskId) ?? mine.find(isRunningTask) ?? mine.find(task => waitingStates.has(task.state))
  const done = mine.filter(task => task.state === 'done').length
  const review = mine.filter(task => task.state === 'verifying' || waitingStates.has(task.state)).length
  const queued = mine.filter(task => task.state === 'ready' || task.state === 'triage').length
  const waitingOnYou = current && waitingStates.has(current.state)
  const prototype = bot.role === 'design' ? (current?.prototypeId ? current : mine.find(task => task.prototypeId)) : undefined
  const go = (to: () => void) => { onClose(); to() }
  return (
    <ModalDialog open={open} onOpenChange={next => !next && onClose()} showCloseButton={false} size="sm"
      title={`${bot.name}的资料`} description={bot.activity || t(`botStatus.${bot.status}`)}
      className={`iris-profile iris-profile-${bot.role} max-w-(--ui-card-w-compact) overflow-hidden`} bodyClassName="space-y-0">
        <div className="iris-profile-cover" aria-hidden />
        <button type="button" className="iris-profile-close" aria-label="关闭" onClick={onClose}><X aria-hidden /></button>
        <div className="grid gap-(--ui-space-16) px-(--ui-space-24) pb-(--ui-space-24)">
          <div className="iris-profile-avatar"><MemberAvatar bot={bot} size={88} /></div>
          <div className="grid gap-(--ui-space-6)">
            <p aria-hidden className="flex items-center gap-(--ui-space-8) text-(length:--ui-text-display) font-semibold text-(--ui-ink-1)">
              {bot.name}<RoleTag role={bot.role} />
            </p>
            <p className="flex flex-wrap items-center gap-x-(--ui-space-12) gap-y-(--ui-space-4) text-(length:--ui-text-3)">
              <span aria-hidden className="text-(--ui-primary-ink)">{bot.activity || t(`botStatus.${bot.status}`)}</span>
              <span aria-hidden className="text-(--ui-ink-3)">·</span>
              <Link to="/p/$pid/group" params={{ pid: bot.projectId }} search={current ? { thread: current.id } : {}} onClick={onClose} className="inline-flex items-center text-(--ui-primary-ink) hover:underline">
                查看相关消息<ChevronRight className="size-(--ui-icon-sm)" aria-hidden />
              </Link>
            </p>
          </div>
          {current ? (
            <Link to="/p/$pid/task/$tid" params={{ pid: bot.projectId, tid: current.id }} onClick={onClose} className="iris-profile-task">
              <span className="flex items-center justify-between gap-(--ui-space-8) text-(length:--ui-text-3)">
                <span className="inline-flex items-center gap-(--ui-space-6) font-medium">
                  <span className="iris-team-dot" data-tone={waitingOnYou ? 'warning' : 'running'} aria-hidden />
                  {waitingOnYou ? '等你确认' : t(`taskState.${current.state}`)}
                </span>
                <span className="text-(--ui-ink-3)">{current.id}{current.plan ? ` · 第 ${current.plan.version} 版` : ''}</span>
              </span>
              <b className="font-semibold text-(--ui-ink-1)">{current.title}</b>
            </Link>
          ) : (
            <p className="iris-profile-task text-(--ui-ink-3)">现在没有进行中的任务</p>
          )}
          <dl className="iris-profile-stats">
            <div><dt>已完成</dt><dd>{done}</dd></div>
            <div><dt>待验收</dt><dd>{review}</dd></div>
            <div><dt>排队中</dt><dd>{queued}</dd></div>
          </dl>
          <div className="grid grid-cols-[1fr_1fr_auto] gap-(--ui-space-12)">
            <Action variant="secondary" onClick={() => go(() => openMembers(bot.projectId))}>团队动态</Action>
            {prototype?.prototypeId
              ? <Action variant="primary" onClick={() => go(() => void navigate({ to: '/proto/$protoId', params: { protoId: prototype.prototypeId! } }))}>查看原型</Action>
              : current
                ? <Action variant="primary" onClick={() => go(() => void navigate({ to: '/p/$pid/task/$tid', params: { pid: bot.projectId, tid: current.id } }))}>查看任务</Action>
                : <Action variant="primary" onClick={() => go(() => void navigate({ to: '/p/$pid/group', params: { pid: bot.projectId } }))}>项目群聊</Action>}
            <Action variant="secondary" aria-label="配置成员" title="配置成员" onClick={onConfigure}><Settings2 aria-hidden /></Action>
          </div>
        </div>
    </ModalDialog>
  )
}
