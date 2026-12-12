import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState, ListSkeleton, PageHeader, QueryView } from '@/components/common'
import { Composer, MessageList } from '@/components/chat'
import { ChatDropZone } from '@/components/chat/images'
import { MemberAvatar } from '@/components/bot/avatar'
import { awaitingReply, useBots, useMarkRead, useMe, useMessages, useProject, useTasks } from '@/lib/queries'
import { useUi } from '@/store/ui'

export default function PmPage() {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/pm' })
  const project = useProject(pid)
  const messages = useMessages(`pm:${pid}`)
  // Task ids in PM's replies show each task's state and bot (T-98).
  const tasks = useTasks(pid)
  // PM's "thinking…" line in the header comes from its bot status: keep it fresh while a reply is coming.
  const bots = useBots(pid, awaitingReply(messages.data) ? 3_000 : undefined)
  const navigate = useNavigate()
  const markRead = useMarkRead()
  const lastId = [...(messages.data ?? [])].reverse().find((m) => !(m.kind === 'text' && m.localStatus))?.id
  useEffect(() => {
    if (lastId) markRead.mutate(`pm:${pid}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId])
  const openBot = useUi((s) => s.openBot)
  const me = useMe()
  const pm = bots.data?.find((b) => b.role === 'pm')
  const name = project.data?.name ?? ''

  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader
        back
        title={
          pm ? (
            <button onClick={() => openBot(pm.id)} className="flex max-w-full items-center gap-2 pt-1 text-left">
              <MemberAvatar bot={pm} size={24} />
              <span className="truncate">{pm.name}</span>
            </button>
          ) : (
            t('home.pmTitle', { project: name })
          )
        }
        subtitle={pm ? `${name} · ${pm.activity ? pm.activity + '…' : `${me.data?.provider || pm.engine} · ${t('group.costToday', { cost: pm.costToday.toFixed(2) })}`}` : undefined}
        actions={
          <Button variant="ghost" size="icon-touch" aria-label={t('home.groupTitle', { project: name })} render={<Link to="/p/$pid/group" params={{ pid }} />}>
            <Users />
          </Button>
        }
      />
      <ChatDropZone conversationId={`pm:${pid}`} className="flex flex-1 flex-col">
        <div className="flex-1">
          <QueryView query={messages} loading={<ListSkeleton rows={4} />} empty={<EmptyState title={t('chat.empty')} detail={t('chat.emptyDetail')} />}>
            {(list) => <MessageList autoScroll messages={list} tasks={tasks.data} projectId={pid} onTaskClick={(tid) => navigate({ to: '/p/$pid/task/$tid', params: { pid, tid } })} />}
          </QueryView>
        </div>
        <Composer conversationId={`pm:${pid}`} placeholder={t('chat.placeholder')} />
      </ChatDropZone>
    </div>
  )
}
