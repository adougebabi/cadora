import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { QueryView } from '@/components/common'
import { Action, ActionRow, Badge, EmptyState, Inset, Segmented } from '@/components/patterns'
import { CodeDesignCard, FeedbackSheet, isCodeDesign } from '@/components/design/card'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/backend'
import { previewPages, previewSrc } from '@/lib/preview'
import { usePrototype, usePrototypeInfo, useTaskAction } from '@/lib/queries'
import type { PrototypeCardMessage, PrototypeInfo, Task } from '@/lib/types'
import { DetailCard } from './detail'

// Each design delivery records its P-id in the project conversation. Only read
// older pages if the most recent messages don't cover all earlier versions.
async function earlierVersions(task: Task, latest: number, signal: AbortSignal) {
  const conversation = 'group:' + task.projectId
  const versions = new Map<number, PrototypeCardMessage>()
  let before = ''
  do {
    const { messages, nextBefore } = await api.messagePage(conversation, before, signal)
    before = nextBefore
    for (const m of messages) {
      if (m.kind === 'prototype' && m.taskId === task.id && m.prototypeId && m.version < latest) {
        versions.set(m.version, m)
      }
    }
  } while (before && versions.size < latest - 1)
  return [...versions.values()].sort((a, b) => a.version - b.version)
}

const previewWidths = ['375', '768', '1280'].map(value => ({ value, label: value }))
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
  const [version, setVersion] = useState<string>()
  const versionPanelId = useId()
  const previous = history.data?.find(m => String(m.version) === version)
  const id = previous?.prototypeId ?? currentId
  const old = usePrototypeInfo(previous?.prototypeId)
  const [width, setWidth] = useState('375')

  const selectedVersion = String(previous?.version ?? latest)
  const versions = [...(history.data ?? []).map(m => m.version), latest]

  return (
    <DetailCard title="原型预览" width="wide">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented as="radio" label={t('proto.width')} value={width} onChange={setWidth} options={previewWidths} />
        <Action nativeButton={false} render={<a href={`#/proto/${id}?task=${task.id}`} target="_blank" rel="noopener noreferrer" />}>
          在新窗口打开 <ExternalLink aria-hidden />
        </Action>
      </div>
      {current.data && (
        <Segmented
          as="tabs"
          label="原型版本"
          value={selectedVersion}
          onChange={setVersion}
          className="self-start"
          options={versions.map(v => ({
            value: String(v),
            label: t('proto.version', { v }),
            id: `${versionPanelId}-${v}`,
            'aria-controls': v === Number(selectedVersion) ? versionPanelId : undefined,
          }))}
        />
      )}
      {history.isError && <Action className="self-start" onClick={() => history.refetch()}>重新加载历史版本</Action>}
      <div
        id={versionPanelId}
        role={current.data ? 'tabpanel' : undefined}
        aria-labelledby={current.data ? `${versionPanelId}-${selectedVersion}` : undefined}
        className="grid min-w-0 grid-cols-1 gap-4"
      >
        <QueryView query={previous ? old : current} loading={loading} empty={<EmptyState scope="section" reason="new" title={t('proto.missing')} />}>
          {info => {
            if (!info) return null
            // Archived messages can share a preview ID. Never present a newer build as the old one.
            const record = previous && previous.version !== info.version
              ? { ...previous, id, screenshots: previous.screenshots ?? [] }
              : info
            return <Revision key={record.version} info={record} width={Number(width)} task={task} current={!previous} />
          }}
        </QueryView>
      </div>
    </DetailCard>
  )
}

function Revision({ info, width, task, current }: { info: PrototypeInfo; width: number; task: Task; current: boolean }) {
  const { t } = useTranslation()
  const [page, setPage] = useState<string>()
  const pagePanelId = useId()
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
        <Segmented
          as="tabs"
          label={t('design.previewPage')}
          value={path}
          onChange={setPage}
          className="justify-self-start"
          options={pages.map((p, i) => ({
            value: p.path,
            label: p.name || p.path,
            id: `${pagePanelId}-${i}`,
            'aria-controls': p.path === path ? pagePanelId : undefined,
          }))}
        />
      )}
      {live ? (
        <div id={pagePanelId} role="tabpanel" aria-labelledby={`${pagePanelId}-${pages.findIndex(p => p.path === path)}`}>
          {site ? <Frame key={site} src={site} width={width} /> : <HtmlPrototype id={info.id} path={path} width={width} />}
        </div>
      ) : <p className="text-sm text-muted-foreground">此版本没有可交互的预览</p>}
      {waiting ? <Review version={info.version} taskId={task.id} /> : (
        <Badge className="justify-self-start" tone={info.state === 'approved' ? 'success' : 'neutral'}>
          {{ approved: '已通过', rejected: '已退回', skipped: '已跳过', draft: '草稿' }[info.state]}
        </Badge>
      )}
      <Inset render={<details open={!live || !!info.feedbackImages?.length} />}>
        <summary className="min-h-11 cursor-pointer rounded-lg px-3 py-3 text-sm font-medium hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
          设计说明{shots.length > 0 && `与截图（${shots.length} 张）`}
        </summary>
        <CodeDesignCard {...info} screenshots={shots} variant="task" canAct={false} className="rounded-lg border-0 bg-transparent" />
      </Inset>
    </>
  )
}

function HtmlPrototype({ id, path, width }: { id: string; path: string; width: number }) {
  const { t } = useTranslation()
  const proto = usePrototype(id)
  return (
    <QueryView query={proto} loading={loading} isEmpty={x => !x.url && !x.html} empty={<EmptyState scope="section" reason="new" title={t('proto.missing')} />}>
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
    <div ref={container} className="flex h-[clamp(20rem,50svh,40rem)] w-full justify-center overflow-hidden rounded-lg bg-muted">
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
    <>
      <ActionRow
        others={[{ children: t('proto.changes'), disabled: action.isPending, onClick: () => setOpen(true) }]}
        primary={{
          children: t('design.approve'),
          busy: action.isPending,
          onClick: () => action.mutate({ taskId, action: 'approve' }, {
            onSuccess: () => toast.success(t('toast.approvedDesign', { task: taskId })),
            onError: error => toast.error(error.message),
          }),
        }}
      />
      <FeedbackSheet version={version} open={open} onOpenChange={setOpen} taskId={taskId} hint={t('design.feedbackHint')} />
    </>
  )
}
