import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { MessageCircle, SlidersHorizontal, BookOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState, ListSkeleton, PageHeader, QueryView, Segmented } from '@/components/common'
import { AvatarStack } from '@/components/bot'
import { TaskBoard, TaskBoardError, TaskBoardSkeleton } from '@/components/task'
import { NewTaskButton } from '@/components/task/new-task'
import { ActivityBar, Composer, MessageList } from '@/components/chat'
import { ChatDropZone } from '@/components/chat/images'
import { useBots, useTeam, useMarkRead, useMessages, useProject, useTasks } from '@/lib/queries'
import { useUi } from '@/store/ui'

/**
 * The project group reads like a work chat: PM hands out tasks with @mentions, bots answer and post results,
 * and the people who are busy right now sit above the composer. The board is one tab of the group.
 */
export default function GroupPage() {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/group' })
  const project = useProject(pid)
  const bots = useTeam(pid)
  const onRecord = useBots(pid)
  const tasks = useTasks(pid)
  // The open tab lives in the URL, so a refresh or a shared link keeps it (ui-spec I-18).
  const search = useSearch({ from: '/p/$pid/group' })
  const tab = search.tab ?? 'chat'
  const timeline = useMessages(`group:${pid}`, tab === 'chat')
  const setTab = (v: 'chat' | 'board') => navigate({
    to: '/p/$pid/group', params: { pid },
    search: (prev) => ({ ...prev, tab: v === 'board' ? v : undefined }), replace: true,
  })
  const setLabel = (label?: string) => navigate({
    to: '/p/$pid/group', params: { pid }, search: { tab: 'board', label },
  })
  const openMembers = useUi((s) => s.openMembers)
  const navigate = useNavigate()
  const markRead = useMarkRead()
  const lastId = tab === 'chat' ? [...(timeline.data ?? [])].reverse().find((m) => !(m.kind === 'text' && m.localStatus))?.id : undefined
  useEffect(() => {
    if (lastId) markRead.mutate(`group:${pid}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId])
  const name = project.data?.name ?? ''
  const goTask = (tid: string) => navigate({ to: '/p/$pid/task/$tid', params: { pid, tid } })
  const openCount = tasks.data?.filter((x) => !['done', 'canceled'].includes(x.state)).length ?? 0

  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader
        back
        title={t('home.groupTitle', { project: name })}
        subtitle={
          bots.data && (
            <button onClick={() => openMembers(pid)} className="flex items-center gap-2 py-0.5" aria-label={t('group.members')}>
              <AvatarStack bots={bots.data} size={18} max={5} />
              <span>{t('group.memberCount', { count: bots.data.length })}</span>
            </button>
          )
        }
        actions={
          <>
            <Button variant="ghost" size="icon-touch" aria-label={t('home.pmTitle', { project: name })} render={<Link to="/p/$pid/pm" params={{ pid }} />}>
              <MessageCircle />
            </Button>
            <Button variant="ghost" size="icon-touch" aria-label="项目知识" render={<Link to="/p/$pid/knowledge" params={{ pid }} />}>
              <BookOpen />
            </Button>
            <Button variant="ghost" size="icon-touch" aria-label={t('group.settings')} render={<Link to="/p/$pid/settings" params={{ pid }} />}>
              <SlidersHorizontal />
            </Button>
          </>
        }
      />

      <div className="sticky top-14 z-10 flex justify-center border-b bg-background/95 px-3 py-2 backdrop-blur">
        <Segmented
          as="tabs"
          label={t('group.view')}
          value={tab}
          onChange={setTab}
          options={[
            { value: 'chat', label: t('group.chat') },
            { value: 'board', label: openCount ? `${t('group.board')} · ${openCount}` : t('group.board') },
          ]}
        />
      </div>

      {tab === 'chat' ? (
        <ChatDropZone conversationId={`group:${pid}`} className="flex flex-1 flex-col">
          <div role="tabpanel" aria-label={t('group.chat')} className="flex-1">
            <QueryView query={timeline} loading={<ListSkeleton rows={5} />} empty={<EmptyState title={t('chat.empty')} detail={t('group.emptyChat')} />}>
              {(list) => <MessageList autoScroll jumpOffset="bottom-40" messages={list} projectId={pid} onTaskClick={goTask} />}
            </QueryView>
          </div>
          <Composer conversationId={`group:${pid}`} placeholder={t('group.placeholder')} bots={bots.data} top={bots.data && <ActivityBar bots={bots.data} onTaskClick={goTask} />} />
        </ChatDropZone>
      ) : (
        <div role="tabpanel" aria-label={t('group.board')}>
          <QueryView
            query={tasks}
            loading={<TaskBoardSkeleton headerAction={bots.data && <NewTaskButton projectId={pid} bots={bots.data} />} />}
            error={(retry) => <TaskBoardError onRetry={retry} headerAction={bots.data && <NewTaskButton projectId={pid} bots={bots.data} />} />}
            empty={
              <TaskBoard
                projectId={pid}
                tasks={[]}
                label={search.label}
                onLabelChange={setLabel}
                bots={onRecord.data ?? []}
                headerAction={bots.data && <NewTaskButton projectId={pid} bots={bots.data} />}
                emptyAction={
                  <Button size="touch" onClick={() => navigate({ to: '/p/$pid/pm', params: { pid } })}>
                    {t('group.goPm')}
                  </Button>
                }
              />
            }
          >
            {(list) => (
              <TaskBoard
                projectId={pid}
                tasks={list}
                label={search.label}
                onLabelChange={setLabel}
                bots={onRecord.data ?? []}
                headerAction={bots.data && <NewTaskButton projectId={pid} bots={bots.data} />}
                emptyAction={
                  <Button size="touch" onClick={() => navigate({ to: '/p/$pid/pm', params: { pid } })}>
                    {t('group.goPm')}
                  </Button>
                }
              />
            )}
          </QueryView>
        </div>
      )}
    </div>
  )
}
