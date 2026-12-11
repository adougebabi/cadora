import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { BookOpen, CheckCheck, Eye, GitPullRequest, HelpCircle, NotebookPen, Server, Wallet, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState, ListSkeleton, PageHeader, Pill, QueryView, Section, TimeAgo } from '@/components/common'
import { Composer, MessageList } from '@/components/chat'
import { ChatDropZone } from '@/components/chat/images'
import { useDecide, useInbox, useMessages, useProjects, useResolveInbox, useReviewProposal, useTaskAction } from '@/lib/queries'
import type { InboxItem, InboxKind } from '@/lib/types'
import type { Tone } from '@/lib/status'

const kindMeta: Record<InboxKind, { tone: Tone; icon: typeof Eye }> = {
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
  const chat = useMessages('inbox')
  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader title={t('inbox.title')} subtitle={t('inbox.subtitle')} />
      <ChatDropZone conversationId="inbox" className="flex flex-1 flex-col">
        <div className="flex-1 space-y-6 px-3 py-4 lg:px-6">
          <QueryView
            query={inbox}
            loading={<ListSkeleton rows={4} avatar={false} />}
            empty={<EmptyState icon={<CheckCheck className="size-5" />} title={t('inbox.allClear')} detail={t('inbox.allClearDetail')} />}
          >
            {(items) => (
              <ul className="space-y-2.5">
                {items.map((item) => (
                  <li key={item.id}>
                    <InboxCard item={item} />
                  </li>
                ))}
              </ul>
            )}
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

function InboxCard({ item }: { item: InboxItem }) {
  const { t } = useTranslation()
  const projects = useProjects()
  const navigate = useNavigate()
  const act = useTaskAction()
  const decide = useDecide()
  const resolve = useResolveInbox()
  const review = useReviewProposal()
  const meta = kindMeta[item.kind]
  const Icon = meta.icon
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
      decide.mutate({ decisionId: item.id.replace(/^decision:/, ''), optionId: actionId }, { onSuccess: () => toast.success(t('toast.done')) })
    } else {
      resolve.mutate(item.id, { onSuccess: () => toast(t('toast.done')) })
    }
  }

  return (
    <article className="overflow-hidden rounded-xl border bg-card">
      <div className="space-y-1.5 p-3">
        <div className="flex items-center gap-2">
          <Pill tone={meta.tone}>
            <Icon className="size-3.5" />
            {t(`inbox.kind.${item.kind}`)}
          </Pill>
          {project && (
            <Link to="/p/$pid/group" params={{ pid: project.id }} className="truncate text-xs text-muted-foreground hover:text-foreground">
              {project.name}
            </Link>
          )}
          <span className="flex-1" />
          <TimeAgo at={item.at} />
        </div>
        <p className="text-[15px] font-medium">{item.title}</p>
        <p className="text-[13px] text-muted-foreground">{item.detail}</p>
      </div>
      <div className="flex gap-2 px-2 pb-2">
        {item.actions.map((a) => (
          <Button key={a.id} variant={a.primary ? 'default' : 'outline'} size="touch" className="flex-1" disabled={busy} onClick={() => run(a.id)}>
            {a.label}
          </Button>
        ))}
      </div>
    </article>
  )
}
