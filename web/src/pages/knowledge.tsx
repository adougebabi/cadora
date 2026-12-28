import { staggerItem } from '@/lib/motion'
import { createPortal } from 'react-dom'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { ArrowLeft, BookOpen, Check, CircleAlert, ClipboardCheck, Clock, GitCompare, History, RefreshCw, Search, Tag } from 'lucide-react'
import { PageContainer } from '@/components/layout/page-container'
import { ListSkeleton, TimeAgo } from '@/components/common'
import { Action, Badge, ContentPanel, Control, DirectoryRow, EmptyState, Inset, ModalDialog, PanelSection } from '@/components/patterns'
import { RuleText, RuleType, Updated } from '@/components/knowledge/shared'
import { displayState } from '@/lib/queue'
import { archived, category, groups, isRule, kind, meta, newestFirst, shortPath } from '@/components/knowledge/rules'
import { useKnowledge, useReviewProposal, useTasks } from '@/lib/queries'
import type { KnowledgeDoc, KnowledgeView, Proposal } from '@/lib/types'
import { cn } from '@/lib/utils'
import { isMock } from '@/lib/backend'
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
  const tasks = useTasks(pid)
  const { t } = useTranslation()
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
  // Any state: a proposal just written stays open on its 审核完成 state (Cadora Iris E 13).
  const activeProposal = !activeDoc && docId ? k?.proposals.find(p => p.id === docId) : undefined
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

  const directoryTitle = filter === 'pending' ? '待审核' : filter === 'archive' ? '已归档' : groups.find(([key]) => key === filter)?.[1].replace(/规范$/, '')
  const searchField = (
    <label className="relative block">
      <Search aria-hidden className="pointer-events-none absolute start-(--ui-space-12) top-1/2 size-(--ui-space-16) -translate-y-1/2 text-(--ui-ink-3)" />
      <Control kind="input" ref={searchInput} type="search" aria-label="搜索知识" placeholder="搜索规则、目录或任务"
        value={search} onChange={e => setSearch(e.target.value)}
        className="min-h-(--ui-control-h-touch) w-full border-transparent bg-(--ui-surface-3) ps-[calc(var(--ui-space-12)*3)]" />
    </label>
  )
  const ruleRows = (docs: KnowledgeDoc[]) => (
    <ul>
      {docs.map((d, index) => (
        <li key={d.id} {...staggerItem(index)}>
          <DirectoryRow icon={<BookOpen />} title={d.title} onClick={() => openItem(d.id)}
            detail={d.status === 'unreadable'
              ? <span className="text-destructive">文件读取失败：{k?.issues.find(i => i.path === d.path)?.message ?? '原因未返回'}</span>
              : d.summary || shortPath(d.path)}
            end={d.updated ? <span className="font-normal text-(--ui-ink-3)"><TimeAgo at={d.updated} />更新</span> : undefined} />
        </li>
      ))}
    </ul>
  )
  const linkedTasks = [...new Set(filteredDocs.map(d => d.taskId).filter((id): id is string => !!id))]
    .map(id => tasks.data?.find(task => task.id === id) ?? { id })
  const proposalCards = (
    <ul className="grid gap-(--ui-space-12)">
      {filteredPending.map((p, index) => (
        <li key={p.id} {...staggerItem(index)}><ProposalCard p={p} onOpen={() => openItem(p.id)} /></li>
      ))}
    </ul>
  )

  return (
    <div className={cn('@container flex min-h-0 flex-col [overflow-wrap:anywhere]', !scrollInMain && 'h-full')}>
      {toolbar && createPortal(renderRefresh(true), toolbar)}
      {query.isError && (
        <PageContainer variant="fluid" padded={false} role="alert" className="py-2 text-sm lg:px-0">
          {k ? '更新失败，仍显示上次的内容' : '读取项目知识失败'}，{query.error.message}{' '}
          <Action disabled={query.isFetching} onClick={() => query.refetch()}>重试</Action>
        </PageContainer>
      )}
      <PageContainer variant="fluid" className={cn('min-h-0 flex-1 lg:px-0', !scrollInMain && 'overflow-y-auto')}>
        <ContentPanel data-knowledge-panel>
          {query.isError && !k ? null : isMock && k === null ? (
            <EmptyState scope="section" reason="new" title="此项目没有演示知识" detail="可在项目导航中查看其他项目的知识" />
          ) : !k || !activeDocs || !pending ? (
            <ListSkeleton />
          ) : activeDoc ? (
            <DocDetail
              doc={activeDoc}
              k={k}
              error={k.issues.find(i => i.path === activeDoc.path)?.message}
              backLabel={filter === 'all' ? '项目知识' : directoryTitle ?? '项目知识'}
              onBack={closeDetail}
              onReload={() => void query.refetch()}
              reloading={query.isFetching}
            />
          ) : activeProposal ? (
            <ProposalDetail proposal={activeProposal} current={k.docs.find(d => d.path === activeProposal.path)} onBack={closeDetail} />
          ) : filter === 'all' && !term ? (
            <>
              {searchField}
              {k.issues.map(issue => !k.docs.some(d => d.path === issue.path) && (
                <p role="alert" key={issue.path} className="text-destructive">{issue.path} 读取失败，{issue.message}</p>
              ))}
              {pending.length > 0 && (
                <PanelSection title={<>待审核<span className="ms-(--ui-space-8) tabular-nums">{pending.length}</span></>}>{proposalCards}</PanelSection>
              )}
              <PanelSection aria-labelledby="knowledge-directory-title" title={<span id="knowledge-directory-title">规则目录</span>}
                end={<span className="text-(--ui-primary-ink)">共 {activeDocs.length} 份</span>}>
                <ul>
                  {groups.map(([key, label]) => (
                    <li key={key}>
                      <DirectoryRow icon={<BookOpen />} title={label.replace(/规范$/, '')} onClick={() => changeFilter(key)}
                        end={`${activeDocs.filter(d => category(d) === key).length} 份`} />
                    </li>
                  ))}
                  <li>
                    <DirectoryRow icon={<Clock />} title="已归档" onClick={() => changeFilter('archive')}
                      end={archivedDocs?.length ? `${archivedDocs.length} 份` : '查看历史'} />
                  </li>
                </ul>
              </PanelSection>
              {sync}
            </>
          ) : (
            <>
              {filter !== 'all' && (
                <div className="grid gap-(--ui-space-16)">
                  <Action variant="ghost" size="compact" className="-ms-(--ui-space-8) justify-self-start text-(--ui-ink-3)" onClick={() => changeFilter('all')}>
                    <ArrowLeft />项目知识
                  </Action>
                  <div className="flex items-baseline justify-between gap-(--ui-space-12)">
                    <h2 className="text-(length:--ui-text-1) font-bold text-(--ui-ink-1)">{directoryTitle}</h2>
                    <span className={meta}>{filter === 'pending' ? filteredPending.length : filteredDocs.length} 份</span>
                  </div>
                </div>
              )}
              {searchField}
              {filter === 'pending' || (term && filteredPending.length > 0) ? (
                filteredPending.length > 0 ? (
                  filter === 'pending' ? <section aria-label="待审核提案">{proposalCards}</section> : <PanelSection title="待审核">{proposalCards}</PanelSection>
                ) : (
                  <EmptyState scope="section" reason={term ? 'filtered' : 'new'}
                    title={term ? '没有匹配的待审核提案' : '没有待审核的提案'}
                    detail={term ? undefined : '新规则或规范提案会先出现在这里等待你确认'}
                    action={term ? { onClick: () => setSearch(''), children: '清除搜索' } : undefined} />
                )
              ) : null}
              {filter !== 'pending' && (filteredDocs.length > 0 ? (
                filter === 'all'
                  ? <PanelSection title="匹配的规则">{ruleRows(filteredDocs)}</PanelSection>
                  : <section aria-label={`${directoryTitle}规则`}>{ruleRows(filteredDocs)}</section>
              ) : (
                <EmptyState
                  scope="section"
                  reason={term || filter !== 'all' ? 'filtered' : 'new'}
                  title={term ? '没有匹配的规则' : '该目录暂无规则'}
                  action={term ? { onClick: () => setSearch(''), children: '清除搜索' } : undefined}
                />
              ))}
              {filter !== 'pending' && linkedTasks.length > 0 && (
                <PanelSection title="关联任务">
                  <ul>
                    {linkedTasks.map(task => (
                      <li key={task.id}>
                        <DirectoryRow icon={<ClipboardCheck />} title={'title' in task ? task.title : task.id}
                          detail={'state' in task ? `${task.id} · ${t(`taskState.${displayState(task)}`)}` : undefined}
                          onClick={() => void navigate({ to: '/p/$pid/task/$tid', params: { pid, tid: task.id } })} />
                      </li>
                    ))}
                  </ul>
                </PanelSection>
              )}
            </>
          )}
        </ContentPanel>
      </PageContainer>
    </div>
  )
}

function ProposalCard({ p, onOpen }: { p: Proposal; onOpen: () => void }) {
  return (
    <article id={p.id} tabIndex={-1} data-proposal-card
      className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-(--ui-space-12) gap-y-(--ui-space-8) rounded-(--ui-radius-card) bg-(--ui-user-bubble) p-(--ui-space-16) outline-offset-2 focus-visible:outline-2 focus-visible:outline-(--ui-focus)">
      <h3 className="col-span-2 text-(length:--ui-text-card) font-bold text-(--ui-ink-1)">{p.title}</h3>
      {p.reason && <p className="col-span-2 line-clamp-2 text-(length:--ui-text-2) text-(--ui-ink-2)">{p.reason}</p>}
      <p className="pt-(--ui-space-12) pb-(--ui-space-8) text-(length:--ui-text-detail) text-(--ui-ink-3)">
        {p.id}{p.originTaskId && <> · {p.originTaskId}</>} · {sourceName[p.source]}提议{!!p.created && <> · <TimeAgo at={p.created} /></>}
      </p>
      <Action variant="primary" onClick={onOpen}>查看提案</Action>
    </article>
  )
}

function DetailBack({ label, onBack }: { label: string; onBack: () => void }) {
  return (
    <Action variant="ghost" size="compact" className="-ms-(--ui-space-8) justify-self-start text-(--ui-ink-3)" onClick={onBack}>
      <ArrowLeft />{label}
    </Action>
  )
}

const prose = 'grid gap-(--ui-space-16) text-(length:--ui-text-chat) text-(--ui-ink-2) [&_h4]:mt-(--ui-space-8) [&_h4]:text-(length:--ui-text-card) [&_h4]:font-bold [&_h4]:text-(--ui-ink-1) [&_li]:my-(--ui-space-4)'

function TaskRow({ id, detail }: { id?: string; detail: string }) {
  const { pid } = useParams({ from: '/p/$pid/knowledge' })
  const navigate = useNavigate()
  const task = useTasks(pid).data?.find(item => item.id === id)
  if (!id) return null
  return (
    <DirectoryRow icon={<ClipboardCheck />} title={task?.title ?? id} detail={task ? `${id} · ${detail}` : detail}
      onClick={() => void navigate({ to: '/p/$pid/task/$tid', params: { pid, tid: id } })} />
  )
}

function ProposalDetail({ proposal: p, current, onBack }: { proposal: Proposal; current?: KnowledgeDoc; onBack: () => void }) {
  const review = useReviewProposal()
  const [diffOpen, setDiffOpen] = useState(false)
  const act = (verdict: 'approve' | 'reject') => review.mutate({ id: p.id, verdict }, { onSuccess: () => { if (verdict === 'reject') onBack() } })
  const reviewing = review.isPending ? review.variables?.verdict : undefined
  // Cadora Iris 写入失败 (E 07) / 写入成功 (E 13): the result of 写入仓库 stays on this page.
  const writeFailed = review.isError && review.variables?.verdict === 'approve'
  const written = p.state === 'approved' || p.state === 'applied'
  const justWritten = written && review.isSuccess && review.variables?.verdict === 'approve'
  const body = p.content.replace(/^#\s+.*\n*/, '') || p.content

  return (
    <article className="grid gap-(--ui-space-24)">
      <div className="grid gap-(--ui-space-12)">
        <DetailBack label="项目知识" onBack={onBack} />
        <div className="flex flex-wrap items-start justify-between gap-(--ui-space-12)">
          <h2 className="text-(length:--ui-text-1) font-bold text-balance text-(--ui-ink-1)">{p.title}</h2>
          {written ? <Badge tone="success">已写入</Badge> : p.state === 'rejected' ? <Badge tone="neutral">已忽略</Badge> : <Badge tone="warning">待审核</Badge>}
        </div>
        <p className={meta}>{p.id} · {sourceName[p.source]}提议 · {p.kind} · {shortPath(p.path)}{!!p.created && <> · <TimeAgo at={p.created} /></>}</p>
      </div>
      {writeFailed ? (
        <div className="iris-callout" data-tone="danger" role="alert">
          <p className="iris-callout-title"><CircleAlert aria-hidden />暂时写入失败</p>
          <p className="iris-callout-detail">意见和提案已保留，请重试。{review.error.message && <span className="text-(--ui-ink-3)">（{review.error.message}）</span>}</p>
        </div>
      ) : justWritten ? (
        <div className="iris-callout" data-tone="success" role="status">
          <p className="iris-callout-title"><Check aria-hidden />审核完成</p>
          <p className="iris-callout-detail">新规则已保存，可回到项目知识查看。</p>
        </div>
      ) : p.reason && (
        <div className="grid gap-(--ui-space-8) rounded-(--ui-radius-inset) bg-(--ui-user-bubble) p-(--ui-space-16)">
          <p className="flex items-center gap-(--ui-space-8) text-(length:--ui-text-chat) font-bold text-(--ui-primary-ink)"><BookOpen aria-hidden className="size-(--ui-space-16)" />为什么提出这项修改</p>
          <p className="text-(length:--ui-text-detail) text-(--ui-ink-2)">{p.reason}</p>
        </div>
      )}
      {review.isError && !writeFailed && <p role="alert" className="text-destructive">{review.error.message}，请重试</p>}
      <PanelSection title="拟写入内容">
        <div className={prose}><RuleText text={body} /></div>
      </PanelSection>
      <ul>
        <li>
          <DirectoryRow icon={<GitCompare />} title="查看版本差异" detail={current ? `对比 ${shortPath(p.path)} 的现有内容` : '新文件，没有旧版本'}
            aria-haspopup="dialog" onClick={() => setDiffOpen(true)} />
        </li>
        {p.originTaskId && <li><TaskRow id={p.originTaskId} detail="关联任务" /></li>}
      </ul>
      <ModalDialog open={diffOpen} onOpenChange={setDiffOpen} title="版本差异" description={p.path} size="lg">
        <LineDiff before={current?.body ?? ''} after={p.content} />
      </ModalDialog>
      {written || p.state === 'rejected' ? (
        <Action variant="primary" className="w-full" onClick={onBack}>回到项目知识</Action>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-(--ui-space-12)">
          <Action variant="secondary" disabled={reviewing === 'approve'} busy={reviewing === 'reject'} onClick={writeFailed ? onBack : () => act('reject')}>{writeFailed ? '稍后处理' : '忽略'}</Action>
          <Action variant="primary" className="min-w-(--ui-card-w-min)" disabled={reviewing === 'reject'} busy={reviewing === 'approve'} onClick={() => act('approve')}>{writeFailed ? '重试写入' : '写入仓库'}</Action>
        </div>
      )}
    </article>
  )
}

/** Line-level diff (longest common subsequence); rules are short, so the quadratic table is fine. */
function LineDiff({ before, after }: { before: string; after: string }) {
  const a = before ? before.split('\n') : []
  const b = after.split('\n')
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  const rows: { sign: ' ' | '-' | '+'; text: string }[] = []
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { rows.push({ sign: ' ', text: a[i] }); i++; j++ }
    else if (j < b.length && (i >= a.length || table[i][j + 1] >= table[i + 1][j])) rows.push({ sign: '+', text: b[j++] })
    else rows.push({ sign: '-', text: a[i++] })
  }
  const added = rows.filter(r => r.sign === '+').length
  const removed = rows.filter(r => r.sign === '-').length
  return (
    <div className="grid gap-(--ui-space-8)">
      <p className={meta}>新增 {added} 行 · 删除 {removed} 行</p>
      <pre data-testid="line-diff" className="max-h-[60dvh] overflow-auto rounded-(--ui-radius-inset) bg-(--ui-surface-2) py-(--ui-space-8) font-mono text-(length:--ui-text-3) leading-relaxed">
        {rows.map((row, index) => (
          <div key={index} data-sign={row.sign} className={cn('px-(--ui-space-12) whitespace-pre-wrap [overflow-wrap:anywhere]',
            row.sign === '+' && 'bg-(--ui-pill-success-bg) text-(--ui-success-ink)', row.sign === '-' && 'bg-(--ui-danger-soft) text-(--ui-danger-ink) line-through')}>
            <span aria-hidden className="me-(--ui-space-8) select-none">{row.sign}</span>
            <span className="sr-only">{row.sign === '+' ? '新增：' : row.sign === '-' ? '删除：' : ''}</span>
            {row.text || ' '}
          </div>
        ))}
      </pre>
    </div>
  )
}

/** Turns `yaml: line 3: invalid indentation …` into a heading a person can act on. */
function readIssue(error?: string) {
  const match = error?.match(/^(\w+):\s*line (\d+):\s*(.+)$/i)
  if (!match) return { title: error ? '文件格式有误' : '仓库没有返回文件内容', format: undefined, line: undefined, reason: error }
  const [, format, line, reason] = match
  const what = /indent/i.test(reason) ? '缩进有误' : /mapping|key/i.test(reason) ? '字段写法有误' : '格式有误'
  return { title: `第 ${line} 行${what}`, format: format.toUpperCase(), line, reason: reason.replace(/\s+in .*$/, '') }
}

/** Cadora Iris 读取异常 (E 09): what is wrong, where, and the way out. */
function ReadError({ path, error, onBack, onReload, reloading }: { path: string; error?: string; onBack: () => void; onReload: () => void; reloading: boolean }) {
  const issue = readIssue(error)
  return (
    <div className="grid gap-(--ui-space-24)" data-testid="knowledge-read-error">
      <div className="iris-callout" data-tone="danger" role="alert">
        <p className="iris-callout-title"><CircleAlert aria-hidden />{issue.title}</p>
        <p className="iris-callout-detail">{error ? '修复文件头后再重新读取。' : '请刷新知识或检查文件。'}</p>
      </div>
      {error && (
        <PanelSection title="错误详情">
          <div className="grid gap-(--ui-space-8) rounded-(--ui-radius-inset) bg-(--ui-surface-2) p-(--ui-space-16) text-(length:--ui-text-3) text-(--ui-ink-2) [overflow-wrap:anywhere]">
            <p>{[issue.format, issue.reason].filter(Boolean).join(' · ')}</p>
            <p>{path.split('/').pop()}{issue.line && ` · 第 ${issue.line} 行`}</p>
          </div>
        </PanelSection>
      )}
      <div className="flex items-center justify-between gap-(--ui-space-12)">
        <Action variant="secondary" onClick={onBack}>返回目录</Action>
        <Action variant="primary" className="min-w-(--ui-card-w-min)" busy={reloading} onClick={onReload}><RefreshCw />重新加载</Action>
      </div>
    </div>
  )
}

function DocDetail({ doc, k, error, backLabel, onBack, onReload, reloading }: {
  doc: KnowledgeDoc
  k: KnowledgeView
  error?: string
  backLabel: string
  onBack: () => void
  onReload: () => void
  reloading: boolean
}) {
  const [historyOpen, setHistoryOpen] = useState(false)
  const versions = k.proposals.filter(p => p.path === doc.path && (p.state === 'approved' || p.state === 'applied')).sort((a, b) => (b.reviewed ?? 0) - (a.reviewed ?? 0))
  const missing = error || !doc.body?.trim()
  const docTags = [doc.section, ...(doc.tags ?? [])].filter(Boolean)

  return (
    <article className="grid gap-(--ui-space-24)">
      <div className="grid gap-(--ui-space-12)">
        <DetailBack label={backLabel} onBack={onBack} />
        <h2 className="text-(length:--ui-text-1) font-bold text-balance text-(--ui-ink-1)">{doc.title}</h2>
        <div className="flex flex-wrap items-center gap-(--ui-space-8)">
          <span className={cn(meta, 'select-text')}>{doc.path}</span>
          <RuleType doc={doc} />
          {docTags.map(tag => <Badge key={tag} tone="primary" icon={<Tag />}>{tag}</Badge>)}
        </div>
        <Updated doc={doc} />
      </div>
      {missing ? (
        <ReadError path={doc.path} error={error} onBack={onBack} onReload={onReload} reloading={reloading} />
      ) : (
        <div className={prose}>
          {doc.summary && <Inset><p>{doc.summary}</p></Inset>}
          <RuleText text={doc.body.replace(/^#\s+.*\n*/, '') || doc.body} />
        </div>
      )}
      {!missing && <PanelSection title="来源与历史">
        <ul>
          {doc.taskId && <li><TaskRow id={doc.taskId} detail="来源任务" /></li>}
          <li>
            <DirectoryRow icon={<History />} title="版本历史" detail={versions.length ? `${versions.length} 次已批准的修改` : '没有审批记录'}
              onClick={() => setHistoryOpen(true)} />
          </li>
        </ul>
      </PanelSection>}
      <ModalDialog open={historyOpen} onOpenChange={setHistoryOpen} title="版本历史" description={`${doc.path} 的已批准提案`}>
        {!versions.length && <p className={meta}>没有可查看的审批记录</p>}
        {versions.map(p => (
          <details key={p.id} className="border-t text-sm">
            <summary className="min-h-11 py-3 select-none">{p.title} · {p.reviewer} {!!p.reviewed && <TimeAgo at={p.reviewed} />}</summary>
            <RuleText text={p.content} />
          </details>
        ))}
      </ModalDialog>
    </article>
  )
}
