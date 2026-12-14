import { useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState, Pill, QueryView, Segmented } from '@/components/common'
import { CodeDesignCard, FeedbackSheet, isCodeDesign } from '@/components/design/card'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, isMock } from '@/lib/backend'
import { previewPages, previewSrc } from '@/lib/preview'
import { usePrototype, usePrototypeInfo, useTaskAction } from '@/lib/queries'
import type { Message, PrototypeCardMessage, PrototypeInfo, Task } from '@/lib/types'
import { DetailCard } from './detail'

// Each design delivery records its P-id in the project conversation. Only read
// older pages if the most recent messages don't cover all earlier versions.
async function earlierVersions(task: Task, latest: number, signal: AbortSignal) {
  const conversation = 'group:' + task.projectId
  const versions = new Map<number, PrototypeCardMessage>()
  let before = ''
  do {
    let messages: Message[]
    if (isMock) {
      messages = await api.messages(conversation)
    } else {
      const query = before ? '?before=' + encodeURIComponent(before) : ''
      const response = await fetch(`/api/v1/conversations/${encodeURIComponent(conversation)}/messages${query}`, { signal })
      if (!response.ok) throw new Error('无法加载历史版本')
      messages = await response.json()
      before = response.headers.get('X-Next-Before') ?? ''
    }
    for (const m of messages) {
      if (m.kind === 'prototype' && m.taskId === task.id && m.prototypeId && m.version < latest) {
        versions.set(m.version, m)
      }
    }
  } while (before && versions.size < latest - 1)
  return [...versions.values()].sort((a, b) => a.version - b.version)
}

const loading = <Skeleton className="h-[50svh] w-full rounded-lg" />

export function TaskPrototype({ task, currentId }: { task: Task; currentId: string }) {
  const { t } = useTranslation()
  const current = usePrototypeInfo(currentId)
  const latest = current.data?.version ?? 1
  const history = useQuery({
    queryKey: ['designVersions', task.id, currentId, latest],
    queryFn: ({ signal }) => earlierVersions(task, latest, signal),
    enabled: latest > 1,
    staleTime: Infinity,
  })
  const [version, setVersion] = useState<number>()
  const previous = history.data?.find(m => m.version === version)
  const id = previous?.prototypeId ?? currentId
  const old = usePrototypeInfo(previous?.prototypeId)
  const [width, setWidth] = useState('375')

  return (
    <DetailCard title="原型预览" action={
      <a href={`#/proto/${id}?task=${task.id}`} target="_blank" rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm font-medium hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
        在新窗口打开 <ExternalLink className="size-4" aria-hidden />
      </a>
    }>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {current.data && <Tabs className="min-w-0 max-w-full" value={previous?.version ?? latest} onValueChange={setVersion}>
          <TabsList aria-label="原型版本" className="max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto">
            {[...(history.data ?? []).map(m => m.version), latest].map(v => (
              <TabsTrigger key={v} value={v} className="min-h-11 flex-none px-3 tabular-nums">{t('proto.version', { v })}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>}
        <div className="tabular-nums [&_button]:min-h-11">
          <Segmented label={t('proto.width')} value={width} onChange={setWidth}
            options={['375', '768', '1280'].map(value => ({ value, label: value }))} />
        </div>
      </div>
      {history.isError && <Button variant="outline" size="touch" onClick={() => history.refetch()}>重新加载历史版本</Button>}
      <QueryView query={previous ? old : current} loading={loading} empty={<EmptyState title={t('proto.missing')} />}>
        {info => {
          // Archived messages can share a preview ID. Never present a newer build as the old one.
          const record = previous && previous.version !== info.version
            ? { ...previous, id, screenshots: previous.screenshots ?? [] }
            : info
          return <Revision key={record.version} info={record} width={Number(width)} task={task} current={!previous} />
        }}
      </QueryView>
    </DetailCard>
  )
}

function Revision({ info, width, task, current }: { info: PrototypeInfo; width: number; task: Task; current: boolean }) {
  const { t } = useTranslation()
  const [page, setPage] = useState<string>()
  const pages = previewPages(info.screenshots)
  if (!pages.length) pages.push({ path: '/', name: '首页' })
  const path = page ?? pages[0].path
  const site = info.siteUrl && previewSrc(info.siteUrl, path)
  const live = site || !isCodeDesign(info)
  const shots = (info.screenshots ?? []).filter(s => s.artifactId)
  const waiting = current && task.state === 'awaiting_approval' && info.state === 'draft'
  return (
    <>
      {live && (
        <Tabs value={path} onValueChange={setPage}>
          <TabsList variant="line" aria-label={t('design.previewPage')} className="max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto">
            {pages.map(p => (
              <TabsTrigger key={p.path} value={p.path} title={p.path} className="min-h-11 max-w-full flex-none px-3">
                <span className="truncate">{p.name || p.path}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {site ? <Frame key={site} src={site} width={width} /> : live ? <HtmlPrototype id={info.id} path={path} width={width} /> :
        <p className="text-sm text-muted-foreground">此版本没有可交互的预览</p>}
      {waiting ? <Review version={info.version} taskId={task.id} /> : (
        <Pill tone={info.state === 'approved' ? 'success' : 'neutral'}>
          {{ approved: '已通过', rejected: '已退回', skipped: '已跳过', draft: '草稿' }[info.state]}
        </Pill>
      )}
      <details open={!live || !!info.feedbackImages?.length} className="rounded-lg bg-muted/50">
        <summary className="min-h-11 cursor-pointer rounded-lg px-3 py-3 text-sm font-medium hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
          设计说明{shots.length > 0 && `与截图（${shots.length} 张）`}
        </summary>
        <CodeDesignCard {...info} screenshots={shots} variant="task" canAct={false} className="rounded-lg border-0 bg-transparent" />
      </details>
    </>
  )
}

function HtmlPrototype({ id, path, width }: { id: string; path: string; width: number }) {
  const { t } = useTranslation()
  const proto = usePrototype(id)
  return (
    <QueryView query={proto} loading={loading} isEmpty={x => !x.url && !x.html} empty={<EmptyState title={t('proto.missing')} />}>
      {x => <Frame key={path} src={x.url && previewSrc(x.url, path)} html={x.html} width={width} />}
    </QueryView>
  )
}

// Keep the iframe's actual CSS viewport at the chosen breakpoint, even on a phone.
function Frame({ src, html, width }: { src?: string; html?: string; width: number }) {
  const container = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)
  useLayoutEffect(() => {
    const node = container.current!
    setAvailable(node.clientWidth)
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const scale = Math.min(1, available / width)
  return (
    <div ref={container} className="flex h-[clamp(20rem,50svh,40rem)] justify-center overflow-hidden rounded-lg bg-muted">
      {scale > 0 && <iframe title="内嵌原型" sandbox="allow-scripts" src={src} srcDoc={src ? undefined : html}
        className="shrink-0 origin-top bg-background" style={{ width, height: `${100 / scale}%`, transform: `scale(${scale})` }} />}
    </div>
  )
}

function Review({ taskId, version }: { taskId: string; version: number }) {
  const { t } = useTranslation()
  const action = useTaskAction()
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button size="touch" variant="outline" disabled={action.isPending} onClick={() => setOpen(true)}>{t('proto.changes')}</Button>
      <Button size="touch" disabled={action.isPending} aria-busy={action.isPending}
        onClick={() => action.mutate({ taskId, action: 'approve' }, {
          onSuccess: () => toast.success(t('toast.approvedDesign', { task: taskId })),
          onError: error => toast.error(error.message),
        })}>
        {action.isPending && <Loader2 className="animate-spin" aria-hidden />}{t('design.approve')}
      </Button>
      <FeedbackSheet version={version} open={open} onOpenChange={setOpen} taskId={taskId} hint={t('design.feedbackHint')} />
    </div>
  )
}
