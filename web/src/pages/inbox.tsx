import { ResetButton } from '@/components/engine-limit'
import { InboxAvatar, MemberAvatar } from '@/components/bot/avatar'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { BookOpen, CheckCheck, ChevronRight, TriangleAlert, Clock, Eye, GitPullRequest, HelpCircle, NotebookPen, Server, Wallet, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState, ListSkeleton, PageHeader, Pill, QueryView, Section, TimeAgo } from '@/components/common'
import { Composer, MessageList } from '@/components/chat'
import { cardRowClass, ChatCard, ChatCardActions, ChatCardBody, ChatCardInset, ChatCardMeta, ChatCardText, ChatCardTitle, TaskRef } from '@/components/chat/card'
import { ChatDropZone } from '@/components/chat/images'
import { useAllBots, useDecide, useInbox, useMessages, useProjects, useResolveInbox, useReviewProposal, useTaskAction } from '@/lib/queries'
import type { Bot, InboxItem, InboxKind } from '@/lib/types'
import type { Tone } from '@/lib/status'

const kindMeta: Record<InboxKind, { tone: Tone; icon: typeof Eye }> = {
  failure: { tone: 'warning', icon: TriangleAlert },
  prototype: { tone: 'warning', icon: Eye },
  merge: { tone: 'success', icon: GitPullRequest },
  decision: { tone: 'warning', icon: HelpCircle },
  knowledge: { tone: 'info', icon: BookOpen },
  budget: { tone: 'warning', icon: Wallet },
  quota: { tone: 'info', icon: Zap },
  space: { tone: 'neutral', icon: Server },
  debt: { tone: 'neutral', icon: NotebookPen },
}

export default function InboxPage() {
  const { t } = useTranslation()
  const inbox = useInbox()
  const bots = useAllBots()
  const activeBots = bots.data?.filter(bot => !bot.deleted && bot.currentTaskId)
  const chat = useMessages('inbox')
  const pending = inbox.data?.filter(item => !item.waiting).length ?? 0
  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader
        title={t('inbox.title')}
        subtitle={t('inbox.subtitle')}
        actions={
          pending > 0 ? (
            <Pill tone="warning" icon={Clock} className="me-1 tabular-nums lg:me-0">
              {t('home.pending', { count: pending })}
            </Pill>
          ) : undefined
        }
      />
      <ChatDropZone conversationId="inbox" className="flex flex-1 flex-col">
        <div className="flex-1 space-y-6 px-3 py-4 lg:px-6">
          <QueryView
            query={inbox}
            loading={<ListSkeleton rows={4} avatar={false} />}
            empty={<EmptyState icon={<CheckCheck className="size-5" />} title={t('inbox.allClear')} detail={t('inbox.allClearDetail')} />}
          >
            {(items) => [false, true].map(waiting => {
              const group = items.filter(item => !!item.waiting === waiting)
              return group.length > 0 && (
                <Section key={String(waiting)} title={waiting ? '等待中' : '待处理'}>
                  <ul className="space-y-3">
                    {group.map(item => (
                      <li key={item.id}>
                        <InboxCard
                          item={item}
                          bot={activeBots?.find(b => b.projectId === item.projectId && b.currentTaskId === item.taskId)}
                        />
                      </li>
                    ))}
                  </ul>
                </Section>
              )
            })}
          </QueryView>
          <Section title={t('role.inbox') + ' bot'}>
            <QueryView query={chat} loading={<ListSkeleton rows={1} />} empty={null}>
              {(messages) => <MessageList messages={messages} />}
            </QueryView>
          </Section>
        </div>
        <Composer conversationId="inbox" placeholder={t('inbox.askPlaceholder')} />
      </ChatDropZone>
    </div>
  )
}

function InboxCard({ item, bot }: { item: InboxItem; bot?: Bot }) {
  const { t } = useTranslation()
  const projects = useProjects()
  const navigate = useNavigate()
  const act = useTaskAction(item.projectId)
  const decide = useDecide(item.projectId, item.taskId)
  const resolve = useResolveInbox()
  const review = useReviewProposal()
  const meta = kindMeta[item.kind]
  const project = projects.data?.find((p) => p.id === item.projectId)
  const busy = act.isPending || decide.isPending || resolve.isPending || review.isPending

  const run = (actionId: string) => {
    if (item.kind === 'knowledge') {
      if (actionId === 'view' && item.projectId) navigate({ to: '/p/$pid/knowledge', params: { pid: item.projectId } })
      else if (item.proposalId && (actionId === 'approve' || actionId === 'reject'))
        review.mutate({ id: item.proposalId, verdict: actionId }, { onSuccess: () => toast.success(actionId === 'approve' ? '已批准，团队会提交到仓库' : '这条不写了') })
      return
    }
    if (actionId === 'view') {
      if (item.kind === 'prototype' && item.prototypeId) navigate({ to: '/proto/$protoId', params: { protoId: item.prototypeId }, search: { task: item.taskId } })
      else if (item.taskId && item.projectId) navigate({ to: '/p/$pid/task/$tid', params: { pid: item.projectId, tid: item.taskId } })
      return
    }
    if (item.kind === 'budget' && actionId === 'settings' && item.projectId) {
      navigate({ to: '/p/$pid/settings', params: { pid: item.projectId } })
      return
    }
    if (item.kind === 'merge' && actionId === 'merge') {
      act.mutate({ taskId: item.taskId!, action: 'merge' }, { onSuccess: () => toast.success(t('toast.merged', { task: item.taskId })) })
    } else if (item.kind === 'prototype' && actionId === 'approve') {
      act.mutate({ taskId: item.taskId!, action: 'approve' }, { onSuccess: () => toast.success(t('toast.approved', { task: item.taskId })) })
    } else if (item.kind === 'decision') {
      decide.mutate({ decisionId: item.id.replace(/^decision:/, ''), optionId: actionId, label: item.actions.find(a => a.id === actionId)?.label }, { onSuccess: () => { if (actionId !== 'skip') toast.success(t('toast.done')) } })
    } else {
      resolve.mutate(item.id, { onSuccess: () => toast(item.kind === 'quota' ? '已移到等待中' : t('toast.done')) })
    }
  }

  // Heavy last: the primary action sits against the right edge (A-01), matching PM chat cards.
  const actions = [...item.actions].sort((x, y) => Number(!!x.primary) - Number(!!y.primary))

  return (
    <ChatCard busy={busy}>
      <ChatCardText>
        <ChatCardMeta>
          {bot ? <MemberAvatar bot={bot} size={24} label={bot.name} /> : <InboxAvatar size={24} />}
          {item.taskId && item.projectId && (
            <TaskRef id={item.taskId} onClick={(tid) => navigate({ to: '/p/$pid/task/$tid', params: { pid: item.projectId!, tid } })} />
          )}
          <Pill tone={meta.tone} icon={meta.icon}>
            {t(`inbox.kind.${item.kind}`)}
          </Pill>
          {project && (
            <Link
              to="/p/$pid/group"
              params={{ pid: project.id }}
              className="relative max-w-full truncate rounded-sm text-xs text-muted-foreground underline-offset-2 outline-none after:absolute after:top-1/2 after:left-1/2 after:h-11 after:w-full after:min-w-11 after:-translate-x-1/2 after:-translate-y-1/2 hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {project.name}
            </Link>
          )}
          <TimeAgo at={item.at} className="ms-auto shrink-0" />
        </ChatCardMeta>
        <ChatCardTitle>{item.title}</ChatCardTitle>
        {item.detail && <ChatCardBody>{item.detail}</ChatCardBody>}
      </ChatCardText>
      {(actions.length > 0 || item.affectedTasks?.length || item.quotaTarget) && (
        <ChatCardInset>
          {item.affectedTasks?.map(task => (
            <Link key={task.id} className={cardRowClass} to="/p/$pid/task/$tid" params={{ pid: task.projectId, tid: task.id }}>
              <span className="shrink-0 font-mono text-foreground">{task.id}</span>
              <span className="min-w-0 flex-1 truncate" title={task.title}>{task.title}</span>
              <span className="shrink-0">{task.state === 'parked' ? '已挂起' : t(`taskState.${task.state}`)}</span>
              <ChevronRight className="size-4 shrink-0" aria-hidden />
            </Link>
          ))}
          <ChatCardActions>
            {actions.map((a) => (
              <Button key={a.id} type="button" variant={a.primary && item.kind !== 'quota' ? 'default' : 'outline'} size="touch" disabled={busy} onClick={() => run(a.id)}>
                {a.label}
              </Button>
            ))}
            {item.quotaTarget && <ResetButton {...item.quotaTarget} />}
          </ChatCardActions>
        </ChatCardInset>
      )}
    </ChatCard>
  )
}
