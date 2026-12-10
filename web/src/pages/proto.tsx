import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useRouter } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, PageHeader, QueryView, Segmented } from '@/components/common'
import { usePrototype, useTaskAction } from '@/lib/queries'

export default function ProtoPage() {
  const { t } = useTranslation()
  const { protoId } = useParams({ from: '/proto/$protoId' })
  const proto = usePrototype(protoId)
  const act = useTaskAction()
  const router = useRouter()
  const [width, setWidth] = useState<'375' | 'full'>('375')

  return (
    <div className="flex h-dvh flex-col">
      <PageHeader
        back
        title={t('proto.title', { id: protoId })}
        subtitle="T-22 · 收藏功能 · 第 2 版"
        actions={
          <div className="hidden lg:block">
            <Segmented
              label="预览宽度"
              value={width}
              onChange={setWidth}
              options={[
                { value: '375', label: '375px' },
                { value: 'full', label: '全宽' },
              ]}
            />
          </div>
        }
      />
      <div className="min-h-0 flex-1 bg-muted/50 lg:p-6">
        <QueryView query={proto} loading={<Skeleton className="m-auto h-full w-full max-w-[375px]" />} empty={<EmptyState title="原型不存在" />}>
          {(html) => (
            // Prototypes are untrusted pages: sandboxed without same-origin, so they cannot reach the app's storage.
            <iframe
              title={t('proto.title', { id: protoId })}
              srcDoc={html}
              sandbox="allow-scripts"
              className={width === '375' ? 'mx-auto h-full w-full bg-background lg:w-[375px] lg:rounded-2xl lg:border lg:shadow-lg' : 'h-full w-full bg-background lg:rounded-xl lg:border'}
            />
          )}
        </QueryView>
      </div>
      <div className="pb-safe flex gap-2 border-t bg-background p-3">
        <Button variant="outline" size="touch" className="flex-1" onClick={() => toast('修改意见入口：会打开 PM 对话并带上这一版原型')}>
          {t('proto.changes')}
        </Button>
        <Button
          size="touch"
          className="flex-[2]"
          disabled={act.isPending}
          onClick={() =>
            act.mutate(
              { taskId: 'T-22', action: 'approve' },
              {
                onSuccess: () => {
                  toast.success(t('toast.approved', { task: 'T-22' }))
                  router.history.back()
                },
              },
            )
          }
        >
          {t('proto.approve')}
        </Button>
      </div>
    </div>
  )
}
