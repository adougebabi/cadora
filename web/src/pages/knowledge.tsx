import { staggerItem } from '@/lib/motion'
import { createPortal } from 'react-dom'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useSearch } from '@tanstack/react-router'
import { ArrowLeft, FileText, Folder, History, RefreshCw, Tag } from 'lucide-react'
import { PageContainer } from '@/components/layout/page-container'
import { ListSkeleton, TimeAgo } from '@/components/common'
import { Action, ActionRow, Badge, Card, Control, EmptyState, Inset, ModalDialog } from '@/components/patterns'
import { Chip as ChipGroup } from '@/components/ui/chip'
import { RuleText, RuleType, TaskLink, Updated } from '@/components/knowledge/shared'
import { archived, category, groups, isRule, kind, meta, newestFirst, shortPath } from '@/components/knowledge/rules'
import { useKnowledge, useReviewProposal } from '@/lib/queries'
import type { KnowledgeDoc, KnowledgeView, Proposal } from '@/lib/types'
import { cn } from '@/lib/utils'
import { isMock } from '@/lib/backend'
import { SubHeaderBar } from '@/components/layout/sub-header-bar'
import type { KnowledgeFilter as FilterKey } from '@/router'

const sourceName = { pm: 'PM', design: '设计', person: '你' }

export default function KnowledgePanel({ pid, toolbar, scrollInMain }: {
  pid: string
  toolbar: HTMLElement | null
  scrollInMain: boolean
}) {
  const { doc: docId, filter: urlFilter, q: search = '' } = useSearch({ from: '/p/$pid/knowledge' })
  const navigate = useNavigate({ from: '/p/$pid/knowledge' })
  const query = useKnowledge(pid)
  const k = query.data
  const searchInput = useRef<HTMLInputElement>(null)
  const hash = useLocation({ select: location => location.hash })
  const linkedProposal = /^KP-\d+$/.test(hash) && k?.proposals.some(p => p.id === hash && p.state === 'open')
  const filter = urlFilter ?? (linkedProposal ? 'pending' : 'all')

  useLayoutEffect(() => {
    if (!k || !/^KP-\d+$/.test(hash)) return
    const target = document.getElementById(hash)
    target?.scrollIntoView({ block: 'center' })
    target?.focus({ preventScroll: true })
  }, [hash, k])

  const pending = k?.proposals.filter(p => p.state === 'open')
  const allRules = k?.docs.filter(isRule)
  const activeDocs = allRules?.filter(d => !archived(d))
  const archivedDocs = allRules?.filter(archived)

  const activeDoc = docId && allRules?.find(d => d.id === docId)
  const activeProposal = !activeDoc && docId ? pending?.find(p => p.id === docId) : undefined
  const term = search.trim().toLowerCase()

  function setSearch(q: string) {
    void navigate({ search: previous => ({ ...previous, q: q || undefined }), hash: true, replace: true })
  }

  function changeFilter(next: FilterKey) {
    void navigate({
      search: previous => ({ ...previous, doc: undefined, filter: next === 'all' ? undefined : next }),
      hash: '', replace: !docId,
    })
  }

  function openItem(id: string) {
    void navigate({ search: previous => ({ ...previous, tab: 'library', doc: id, filter: filter === 'all' ? undefined : filter }) })
  }

  function closeDetail() {
    void navigate({ search: previous => ({ ...previous, tab: 'library', doc: undefined }) })
  }

  const renderRefresh = (inHeader = false) => (
    <Action variant="ghost" iconOnly
      aria-label={inHeader && query.isFetching ? '正在刷新知识' : '刷新知识'}
      disabled={query.isFetching} aria-busy={query.isFetching} onClick={() => query.refetch()}
      className={inHeader ? '[--button-background:var(--ui-transparent)] [--button-hover:var(--ui-transparent)] [--button-active:var(--ui-transparent)] enabled:hover:opacity-(--ui-press-opacity) enabled:active:opacity-(--ui-press-opacity) data-touch-pressed:opacity-(--ui-press-opacity)' : undefined}>
      <RefreshCw className={cn(query.isFetching && 'animate-spin motion-reduce:animate-none')} />
    </Action>
  )
  const sync = k && (
    <div className={cn('flex items-center gap-1.5 whitespace-nowrap', meta)}>
      {k.sha ? (
        <>
          <span className="size-2 rounded-full bg-success" />.cadora/ · <code>{k.sha.slice(0, 7)}</code>
          {k.at > 0 ? <span>· <TimeAgo at={k.at} />同步</span> : '未返回同步时间'}
        </>
      ) : '仓库尚未同步'}
      {renderRefresh()}
    </div>
  )

  const filteredDocs = (filter === 'archive'
    ? (archivedDocs ?? [])
    : (activeDocs ?? []).filter(d => filter === 'all' || category(d) === filter)
  )
    .filter(d => !term || [d.title, kind(d), d.taskId, shortPath(d.path), d.section, ...(d.tags ?? [])].join(' ').toLowerCase().includes(term))
    .sort(newestFirst)

  const filteredPending = (pending ?? []).filter(
    p => !term || [p.title, p.path, p.reason, p.originTaskId].join(' ').toLowerCase().includes(term),
  )

  const filterItems: { value: FilterKey; label: ReactNode }[] = [
    { value: 'all', label: `全部目录 (${activeDocs?.length ?? 0})` },
    {
      value: 'pending',
      label: (
        <span className="inline-flex items-center gap-1.5">
          {(pending?.length ?? 0) > 0 && <span aria-hidden className="size-2 rounded-full bg-warning" />}
          <span>待审核 ({pending?.length ?? 0})</span>
        </span>
      ),
    },
    ...groups.map(([key, label]) => ({
      value: key as FilterKey,
      label: `${label} (${activeDocs?.filter(d => category(d) === key).length ?? 0})`,
    })),
    { value: 'archive', label: `已归档 (${archivedDocs?.length ?? 0})` },
  ]

  return (
    <div className={cn('@container flex min-h-0 flex-col [overflow-wrap:anywhere]', !scrollInMain && 'h-full')}>
      {toolbar && createPortal(renderRefresh(true), toolbar)}
      <SubHeaderBar className="shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 @3xl:px-5 lg:px-0 lg:py-0">
          <ChipGroup<FilterKey>
            fill
            label="项目知识筛选"
            value={filter}
            onChange={changeFilter}
            className="no-scrollbar min-w-0 flex-1 overflow-x-auto"
            items={filterItems}
          />
          <div className="flex min-w-0 shrink-0 items-center justify-end gap-2">
            {!activeDoc && !activeProposal && (
              <Control
                kind="input"
                ref={searchInput}
                type="search"
                aria-label="搜索知识"
                placeholder="搜索规则、目录、任务"
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="w-44 @xl:w-56"
              />
            )}
            <div className="hidden @4xl:flex">{sync}</div>
          </div>
        </div>
      </SubHeaderBar>
      {query.isError && (
        <PageContainer variant="fluid" padded={false} role="alert" className="py-2 text-sm lg:px-0">
          {k ? '更新失败，仍显示上次的内容' : '读取项目知识失败'}，{query.error.message}{' '}
          <Action disabled={query.isFetching} onClick={() => query.refetch()}>重试</Action>
        </PageContainer>
      )}
      <PageContainer variant="fluid" className={cn('min-h-0 flex-1 space-y-6 lg:px-0', !scrollInMain && 'overflow-y-auto')}>
        {query.isError && !k ? null : isMock && k === null ? (
          <EmptyState scope="section" reason="new" title="此项目没有演示知识" detail="可在项目导航中查看其他项目的知识" />
        ) : !k || !activeDocs || !pending ? (
          <ListSkeleton />
        ) : activeDoc ? (
          <DocDetail
            doc={activeDoc}
            k={k}
            error={k.issues.find(i => i.path === activeDoc.path)?.message}
            onBack={closeDetail}
          />
        ) : activeProposal ? (
          <ProposalDetail proposal={activeProposal} onBack={closeDetail} />
        ) : filter === 'pending' ? (
          filteredPending.length > 0 ? (
            <div className="grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-3">
              {filteredPending.map((p, index) => (
                <div key={p.id} {...staggerItem(index)} className="flex min-w-0">
                  <ProposalCard p={p} onOpen={() => openItem(p.id)} />
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              scope="section"
              reason={term ? 'filtered' : 'new'}
              title={term ? '没有匹配的待审核提案' : '没有待审核的提案'}
              detail={term ? undefined : '新规则或规范提案会先出现在这里等待你确认'}
              action={term ? { onClick: () => setSearch(''), children: '清除搜索' } : undefined}
            />
          )
        ) : (
          <section aria-labelledby="knowledge-directory-title" className="space-y-4">
            <h2 id="knowledge-directory-title" className="sr-only">知识目录</h2>
            {k.issues.map(issue => !k.docs.some(d => d.path === issue.path) && (
              <p role="alert" key={issue.path} className="text-destructive">{issue.path} 读取失败，{issue.message}</p>
            ))}
            {filteredDocs.length > 0 ? (
              <div className="grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-3">
                {filteredDocs.map((d, index) => (
                  <div key={d.id} {...staggerItem(index)} className="flex min-w-0">
                    <KnowledgeCard
                      badge={<RuleType doc={d} />}
                      path={shortPath(d.path)}
                      title={d.title}
                      summary={d.summary}
                      error={d.status === 'unreadable' ? `文件读取失败：${k.issues.find(i => i.path === d.path)?.message ?? '原因未返回'}` : undefined}
                      footerMeta={<Updated doc={d} />}
                      taskId={d.taskId}
                      onOpen={() => openItem(d.id)}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                scope="section"
                reason={term || filter !== 'all' ? 'filtered' : 'new'}
                title={term || filter !== 'all' ? '没有匹配的规则' : '该目录暂无规则'}
                action={term || filter !== 'all' ? {
                  onClick: () => void navigate({ search: { tab: 'library' }, hash: '', replace: true }),
                  children: '重置筛选',
                } : undefined}
              />
            )}
          </section>
        )}
      </PageContainer>
    </div>
  )
}

function KnowledgeCard({
  id,
  badge,
  path,
  title,
  summary,
  error,
  footerMeta,
  taskId,
  onOpen,
  actions,
}: {
  id?: string
  badge: ReactNode
  path: string
  title: string
  summary?: ReactNode
  error?: string
  footerMeta: ReactNode
  taskId?: string
  onOpen: () => void
  actions?: ReactNode
}) {
  return (
    <Card
      as="article"
      id={id}
      tabIndex={id ? -1 : undefined}
      width="full"
      density="compact"
      actions={actions}
      className="h-full justify-between transition-colors duration-150 hover:border-ring/50 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="shrink-0 whitespace-nowrap">{badge}</div>
        <span className={cn('flex min-w-0 items-center gap-1 truncate', meta)} title={path}>
          <Folder aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{path}</span>
        </span>
      </div>
      <button
        type="button"
        onClick={onOpen}
        className="group/doc grid min-w-0 flex-1 content-start gap-1.5 rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="line-clamp-2 font-semibold text-foreground transition-colors group-hover/doc:text-primary-ink" title={title}>
          {title}
        </span>
        {error ? (
          <span className="line-clamp-2 text-(length:--ui-text-3) text-destructive">{error}</span>
        ) : (
          summary && <span className="line-clamp-2 text-(length:--ui-text-3) text-muted-foreground">{summary}</span>
        )}
      </button>
      <div className="flex items-center justify-between gap-2 border-t pt-2">
        {footerMeta}
        {taskId && <TaskLink id={taskId} />}
      </div>
    </Card>
  )
}

function ProposalCard({ p, onOpen }: { p: Proposal; onOpen: () => void }) {
  const review = useReviewProposal()
  const act = (verdict: 'approve' | 'reject') => review.mutate({ id: p.id, verdict })
  const reviewing = review.isPending ? review.variables?.verdict : undefined

  return (
    <KnowledgeCard
      id={p.id}
      badge={<Badge tone="warning">{sourceName[p.source]}提议 · {p.kind}</Badge>}
      path={shortPath(p.path)}
      title={p.title}
      summary={p.reason}
      error={review.isError ? `${review.error.message}，请重试` : undefined}
      footerMeta={!!p.created ? <span className={meta}><TimeAgo at={p.created} /></span> : <span />}
      taskId={p.originTaskId}
      onOpen={onOpen}
      actions={
        <ActionRow
          others={[{ size: 'compact', disabled: reviewing === 'approve', busy: reviewing === 'reject', onClick: () => act('reject'), children: '忽略' }]}
          primary={{ size: 'compact', disabled: reviewing === 'reject', busy: reviewing === 'approve', onClick: () => act('approve'), children: '写入仓库' }}
        />
      }
    />
  )
}

function ProposalDetail({ proposal: p, onBack }: { proposal: Proposal; onBack: () => void }) {
  const review = useReviewProposal()
  const act = (verdict: 'approve' | 'reject') => review.mutate({ id: p.id, verdict }, { onSuccess: onBack })
  const reviewing = review.isPending ? review.variables?.verdict : undefined

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Action variant="ghost" size="compact" className="-ms-2" onClick={onBack}>
          <ArrowLeft />返回知识列表
        </Action>
        <div className="flex flex-wrap items-center gap-2">
          <TaskLink id={p.originTaskId} label="关联任务" />
          <ActionRow
            others={[{ size: 'compact', disabled: reviewing === 'approve', busy: reviewing === 'reject', onClick: () => act('reject'), children: '忽略' }]}
            primary={{ size: 'compact', disabled: reviewing === 'reject', busy: reviewing === 'approve', onClick: () => act('approve'), children: '写入仓库' }}
          />
        </div>
      </div>
      <Card as="article" width="full">
        <div className="flex items-center gap-2">
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="truncate font-semibold">{shortPath(p.path)}</p>
            {!!p.created && <span className={meta}><TimeAgo at={p.created} /></span>}
          </div>
        </div>
        <h2 className="text-xl font-semibold text-balance">{p.title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="warning">{sourceName[p.source]}提议 · {p.kind}</Badge>
        </div>
        {review.isError && <p role="alert" className="text-destructive">{review.error.message}，请重试</p>}
        <div className="space-y-4 text-(length:--ui-text-2) [&_h4]:mt-4 [&_h4]:pb-2 [&_h4]:text-lg [&_li]:my-1">
          {p.reason && <Inset><p>{p.reason}</p></Inset>}
          <RuleText text={p.content.replace(/^#\s+.*\n*/, '') || p.content} />
        </div>
      </Card>
    </div>
  )
}

function DocDetail({ doc, k, error, onBack }: {
  doc: KnowledgeDoc
  k: KnowledgeView
  error?: string
  onBack: () => void
}) {
  const [historyOpen, setHistoryOpen] = useState(false)
  const versions = k.proposals.filter(p => p.path === doc.path && (p.state === 'approved' || p.state === 'applied')).sort((a, b) => (b.reviewed ?? 0) - (a.reviewed ?? 0))
  const missing = error || !doc.body?.trim()
  const docTags = [doc.section, ...(doc.tags ?? [])].filter(Boolean)

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Action variant="ghost" size="compact" className="-ms-2" onClick={onBack}>
          <ArrowLeft />返回知识列表
        </Action>
        <div className="flex flex-wrap items-center gap-2">
          <Action variant="secondary" size="compact" onClick={() => setHistoryOpen(true)}>
            <History aria-hidden />版本历史
          </Action>
          <TaskLink id={doc.taskId} label="关联任务" />
        </div>
      </div>
      <Card as="article" width="full">
        <div className="flex items-center gap-2">
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="truncate font-semibold">{shortPath(doc.path)}</p>
            <Updated doc={doc} />
          </div>
        </div>
        <h2 className="text-xl font-semibold text-balance">{doc.title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <RuleType doc={doc} />
          {docTags.map(tag => <Badge key={tag} tone="primary" icon={<Tag />}>{tag}</Badge>)}
        </div>
        {missing ? (
          <p role="alert" className="text-destructive">无法读取规则正文，{error || '仓库没有返回文件内容'}。请刷新知识或检查文件。</p>
        ) : (
          <div className="space-y-4 text-(length:--ui-text-2) [&_h4]:mt-4 [&_h4]:pb-2 [&_h4]:text-lg [&_li]:my-1">
            {doc.summary && <Inset><p>{doc.summary}</p></Inset>}
            <RuleText text={doc.body.replace(/^#\s+.*\n*/, '') || doc.body} />
          </div>
        )}
      </Card>
      <ModalDialog open={historyOpen} onOpenChange={setHistoryOpen} title="版本历史" description={`${doc.path} 的已批准提案`}>
        {!versions.length && <p className={meta}>没有可查看的审批记录</p>}
        {versions.map(p => (
          <details key={p.id} className="border-t text-sm">
            <summary className="min-h-11 py-3 select-none">{p.title} · {p.reviewer} {!!p.reviewed && <TimeAgo at={p.reviewed} />}</summary>
            <RuleText text={p.content} />
          </details>
        ))}
      </ModalDialog>
    </div>
  )
}
