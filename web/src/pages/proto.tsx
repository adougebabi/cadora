import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useRouter, useSearch } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { EmptyState, PageHeader, Pill, QueryView, Segmented } from '@/components/common'
import { CodeDesignCard, isCodeDesign } from '@/components/design/card'
import { useFeedback, usePrototype, usePrototypeInfo, useTask, useTaskAction } from '@/lib/queries'

export default function ProtoPage() {
  const { t } = useTranslation()
  const { protoId } = useParams({ from: '/proto/$protoId' })
  const { task: taskId } = useSearch({ from: '/proto/$protoId' })
  const proto = usePrototype(protoId)
  const info = usePrototypeInfo(protoId)
  const task = useTask(taskId ?? info.data?.taskId ?? '')
  const act = useTaskAction()
  const feedback = useFeedback()
  const router = useRouter()
  const [width, setWidth] = useState<'375' | 'full'>('375')
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const tid = taskId ?? info.data?.taskId
  const waiting = task.data?.state === 'awaiting_approval' && task.data.prototypeId === protoId
  const p = info.data
  const codeMode = isCodeDesign(p)

  if (codeMode && p) {
    return (
      <div className="min-h-svh pb-10">
        <PageHeader
          back
          title={t('design.sectionTitle')}
          subtitle={task.data ? `${task.data.id} · ${task.data.title}` : undefined}
          actions={
            p.siteUrl ? (
              <div className="hidden lg:block">
                <Segmented label={t('proto.width')} value={width} onChange={setWidth} options={[{ value: '375', label: '375px' }, { value: 'full', label: t('proto.fullWidth') }]} />
              </div>
            ) : undefined
          }
        />
        {p.siteUrl && (
          <div className="h-[75dvh] bg-muted/50 lg:p-6">
            {/* The design runs on mock data in a sandbox without same-origin: it cannot reach the app's cookies or storage. */}
            <iframe
              title={t('design.openPreview')}
              src={p.siteUrl}
              sandbox="allow-scripts"
              className={width === '375' ? 'mx-auto h-full w-full bg-background lg:w-[375px] lg:rounded-2xl lg:border lg:shadow-lg' : 'h-full w-full bg-background lg:rounded-xl lg:border'}
            />
          </div>
        )}
        <div className="mx-auto max-w-3xl px-3 py-4 lg:px-6">
          {p.siteUrl && <p className="pb-3 text-[13px] text-muted-foreground">{t('design.clickHint')}</p>}
          <CodeDesignCard
            taskId={tid ?? p.taskId}
            version={p.version}
            state={p.state}
            note={p.note}
            notes={p.notes}
            feedback={p.feedback}
            branch={p.branch}
            commitSha={p.commitSha}
            commitUrl={p.commitUrl}
            screenshots={p.screenshots}
            canAct={Boolean(tid && waiting)}
            variant="task"
            onActionDone={() => router.history.back()}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-dvh flex-col">
      <PageHeader
        back
        title={
          <span className="flex items-center gap-2">
            {t('proto.title', { id: protoId })}
            {p && <Pill tone={p.state === 'approved' ? 'success' : p.state === 'draft' ? 'warning' : 'neutral'}>{p.state === 'approved' ? t('proto.approvedState') : p.state === 'rejected' ? t('proto.rejectedState') : p.state === 'skipped' ? t('task.design.skipped') : t('proto.version', { v: p.version })}</Pill>}
          </span>
        }
        subtitle={task.data ? `${task.data.id} · ${task.data.title}` : undefined}
        actions={
          <div className="hidden lg:block">
            <Segmented label={t('proto.width')} value={width} onChange={setWidth} options={[{ value: '375', label: '375px' }, { value: 'full', label: t('proto.fullWidth') }]} />
          </div>
        }
      />
      {p && (p.notes || p.note) && (
        <details className="border-b bg-background px-4 py-2 text-[13px]">
          <summary className="min-h-9 cursor-pointer py-2 text-muted-foreground">{t('proto.note')}</summary>
          <p className="pb-2 whitespace-pre-wrap">{p.notes || p.note}</p>
          {p.feedback && <p className="pb-2 text-muted-foreground">{t('proto.earlier', { text: p.feedback })}</p>}
        </details>
      )}
      <div className="min-h-0 flex-1 bg-muted/50 lg:p-6">
        <QueryView query={proto} isEmpty={(x) => !x.url && !x.html} loading={<Skeleton className="m-auto h-full w-full max-w-[375px]" />} empty={<EmptyState title={t('proto.missing')} />}>
          {(x) => (
            // Prototypes are untrusted pages: sandboxed without same-origin, so they cannot reach the app's cookies or storage.
            <iframe
              title={t('proto.title', { id: protoId })}
              src={x.url}
              srcDoc={x.url ? undefined : x.html}
              sandbox="allow-scripts"
              className={width === '375' ? 'mx-auto h-full w-full bg-background lg:w-[375px] lg:rounded-2xl lg:border lg:shadow-lg' : 'h-full w-full bg-background lg:rounded-xl lg:border'}
            />
          )}
        </QueryView>
      </div>
      {tid && waiting && (
        <div className="pb-safe flex gap-2 border-t bg-background p-3">
          <Button variant="outline" size="touch" className="flex-1" onClick={() => setOpen(true)}>
            {t('proto.changes')}
          </Button>
          <Button
            size="touch"
            className="flex-[2]"
            disabled={act.isPending}
            onClick={() =>
              act.mutate(
                { taskId: tid, action: 'approve' },
                {
                  onSuccess: () => {
                    toast.success(t('toast.approved', { task: tid }))
                    router.history.back()
                  },
                },
              )
            }
          >
            {t('proto.approve')}
          </Button>
        </div>
      )}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="mx-auto w-full max-w-lg rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
          <form
            className="space-y-4 px-4 pt-5"
            onSubmit={(e) => {
              e.preventDefault()
              if (!tid) return
              feedback.mutate(
                { taskId: tid, text },
                {
                  onSuccess: () => {
                    toast.success(t('proto.sent'))
                    setOpen(false)
                    setText('')
                    router.history.back()
                  },
                  onError: (err) => toast.error(err.message),
                },
              )
            }}
          >
            <div>
              <SheetTitle className="text-[17px] font-semibold">{t('proto.feedbackTitle')}</SheetTitle>
              <SheetDescription className="text-[13px]">{t('proto.feedbackHint')}</SheetDescription>
            </div>
            <label htmlFor="proto-feedback" className="sr-only">{t('proto.feedbackTitle')}</label>
            <textarea id="proto-feedback" rows={4} autoFocus value={text} onChange={(e) => setText(e.target.value)} className="w-full resize-none rounded-lg border bg-card px-3 py-2.5 outline-none [field-sizing:content] focus-visible:ring-3 focus-visible:ring-ring/50" />
            <Button type="submit" size="touch" className="w-full" disabled={!text.trim() || feedback.isPending}>
              {t('proto.send')}
            </Button>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  )
}
