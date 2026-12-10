import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useRouter, useSearch } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, PageHeader, QueryView, Segmented } from '@/components/common'
import { usePrototype, useTask, useTaskAction } from '@/lib/queries'

export default function ProtoPage() {
  const { t } = useTranslation()
  const { protoId } = useParams({ from: '/proto/$protoId' })
  const { task: taskId } = useSearch({ from: '/proto/$protoId' })
  const proto = usePrototype(protoId)
  const task = useTask(taskId ?? '')
  const act = useTaskAction()
  const router = useRouter()
  const [width, setWidth] = useState<'375' | 'full'>('375')
  const canApprove = task.data?.state === 'awaiting_approval'

  return (
    <div className="flex h-dvh flex-col">
      <PageHeader
        back
        title={t('proto.title', { id: protoId })}
        subtitle={task.data ? `${task.data.id} · ${task.data.title}` : undefined}
        actions={
          <div className="hidden lg:block">
            <Segmented label={t('proto.width')} value={width} onChange={setWidth} options={[{ value: '375', label: '375px' }, { value: 'full', label: t('proto.fullWidth') }]} />
          </div>
        }
      />
      <div className="min-h-0 flex-1 bg-muted/50 lg:p-6">
        <QueryView query={proto} isEmpty={(p) => !p.url && !p.html} loading={<Skeleton className="m-auto h-full w-full max-w-[375px]" />} empty={<EmptyState title={t('proto.missing')} />}>
          {(p) => (
            // Prototypes are untrusted pages: sandboxed without same-origin, so they cannot reach the app's cookies or storage.
            <iframe
              title={t('proto.title', { id: protoId })}
              src={p.url}
              srcDoc={p.url ? undefined : p.html}
              sandbox="allow-scripts"
              className={width === '375' ? 'mx-auto h-full w-full bg-background lg:w-[375px] lg:rounded-2xl lg:border lg:shadow-lg' : 'h-full w-full bg-background lg:rounded-xl lg:border'}
            />
          )}
        </QueryView>
      </div>
      {taskId && (
        <div className="pb-safe flex gap-2 border-t bg-background p-3">
          <Button variant="outline" size="touch" className="flex-1" onClick={() => toast(t('proto.changesSoon'))}>
            {t('proto.changes')}
          </Button>
          <Button
            size="touch"
            className="flex-[2]"
            disabled={!canApprove || act.isPending}
            onClick={() =>
              act.mutate(
                { taskId, action: 'approve' },
                {
                  onSuccess: () => {
                    toast.success(t('toast.approved', { task: taskId }))
                    router.history.back()
                  },
                },
              )
            }
          >
            {canApprove ? t('proto.approve') : t('chat.approved')}
          </Button>
        </div>
      )}
    </div>
  )
}
