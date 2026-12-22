import { TabsRoot, TabsList, TabsContent } from '@/components/ui/tabs'
import { createPortal } from 'react-dom'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearch } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ArrowLeft, Brain, Check, Download, File, FolderOpen, History, Layers, Plus, RefreshCw, X } from 'lucide-react'
import { PageContainer } from '@/components/layout/page-container'
import { ListSkeleton, Pill, Section, TimeAgo } from '@/components/common'
import { Action, ActionRow, Badge, Card, Control, EmptyState, Field, FormOverlay, Inset, ListRow, Text } from '@/components/patterns'
import { Chip as ChipGroup } from '@/components/ui/chip'
import { RuleText, TaskLink } from '@/components/knowledge/shared'
import { archived, category, groups, isRule, meta, shortPath } from '@/components/knowledge/rules'
import { RuleGroups } from '@/components/knowledge/rule-groups'
import { Library, type Selection } from '@/components/knowledge/library'
import { useKnowledge, useMemories, useReviewProposal, useSetMemory, useWriteKnowledge } from '@/lib/queries'
import type { KnowledgeDoc, KnowledgeGroup, Memory, Proposal } from '@/lib/types'
import { useDraft } from '@/store/ui'
import { cn } from '@/lib/utils'
import { isMock } from '@/lib/backend'
import { ChipButton } from '@/components/ui/chip'
import { SubHeaderBar } from '@/components/layout/sub-header-bar'
import { useIsDesktop } from '@/lib/use-desktop'

const tabs = [['overview','待审提案',Download],['library','生效知识库',Layers],['history','变更历史',History]] as const
type Tab = typeof tabs[number][0]
const sourceName = { pm: 'PM', design: '设计 bot', person: '你' }

export default function KnowledgePanel({ pid, toolbar, scrollInMain }: { pid: string; toolbar: HTMLElement | null; scrollInMain: boolean }) {
  const panel = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(false)
  // PC shows the section switch as capsule chips, the same control as the board and group chat second rows.
  const desktop = useIsDesktop()
  useLayoutEffect(() => {
    const node = panel.current!
    const measure = () => setWide(node.clientWidth >= 920)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const {tab = 'overview'} = useSearch({from: '/p/$pid/knowledge'})
  const navigate = useNavigate({from:'/p/$pid/knowledge'})
  const query = useKnowledge(pid)
  const k = query.data
  const [writing,setWriting] = useState<KnowledgeDoc | 'new'>()
  // Keep the selected directory in the URL so browser Back restores the grouped preview.
  const hash = useLocation({select: location => location.hash})
  useLayoutEffect(() => {
    if (!k || !/^KP-\d+$/.test(hash)) return
    const proposal = k.proposals.find(p => p.id === hash)
    if (proposal && proposal.state !== 'open' && tab !== 'history') {
      void navigate({search:{tab:'history'}, hash, replace:true})
      return
    }
    const target = document.getElementById(hash)
    target?.scrollIntoView({block:'center'})
    target?.focus({preventScroll:true})
  }, [hash, k, tab, navigate])
  const group = hash === 'archive' ? 'archive' : groups.find(([key]) => key === hash)?.[0]
  const [current,setCurrent] = useState<Selection>({pane:'list'})
  const selection: Selection = current.group === group ? current : {group,pane:'list'}
  function select(next: Selection) {
    setCurrent(next)
    if (next.group !== group) void navigate({search:true, hash:next.group ?? ''})
  }
  const [search,setSearch] = useState('')
  const searchInput = useRef<HTMLInputElement>(null)
  const library = tab === 'library'
  const preview = !group && selection.pane === 'list'
  const libraryPreview = (wide || !!toolbar) && preview
  const showLibraryTabs = library && !wide && !libraryPreview && !!k
  const pending = k?.proposals.filter(p => p.state === 'open')
  const history = k?.proposals.filter(p => p.state !== 'open').sort((a,b) => (b.reviewed ?? 0)-(a.reviewed ?? 0))
  const docs = k?.docs.filter(d => isRule(d) && !archived(d))
  const counts = {overview: pending?.length, library: docs?.length, history: history?.length}
  function resetFilters() {
    setSearch('')
    select({...selection,type:'全部',pane:'list'})
    searchInput.current?.focus()
  }
  function change(next: Tab, initial: Selection = {pane:'list'}) {
    setCurrent(initial)
    setSearch('')
    void navigate({search: {tab: next === 'overview' ? undefined : next}, hash:initial.group ?? ''})
  }
  const renderRefresh = (inHeader = false) => <Action variant="ghost" iconOnly
    aria-label={inHeader && query.isFetching ? '正在刷新知识' : '刷新知识'}
    disabled={query.isFetching} aria-busy={query.isFetching} onClick={() => query.refetch()}
    className={inHeader ? '[--button-background:var(--ui-transparent)] [--button-hover:var(--ui-transparent)] [--button-active:var(--ui-transparent)] enabled:hover:opacity-(--ui-press-opacity) enabled:active:opacity-(--ui-press-opacity) data-touch-pressed:opacity-(--ui-press-opacity)' : undefined}>
    <RefreshCw className={cn(query.isFetching && 'animate-spin motion-reduce:animate-none')} />
  </Action>
  const sync = k && <div className={cn('flex items-center gap-1.5 whitespace-nowrap',meta)}>
    {k.sha ? <>
      <span className="size-2 rounded-full bg-success"/>.cadora/ · <code>{k.sha.slice(0,7)}</code>
      {k.at > 0 ? <span>· <TimeAgo at={k.at}/>同步</span> : '未返回同步时间'}
    </> : '仓库尚未同步'}
    {renderRefresh()}
  </div>
  return <TabsRoot ref={panel} value={tab} onValueChange={next => change(next)}
    className={cn('@container gap-0 [overflow-wrap:anywhere]', scrollInMain ? '[&_.overflow-y-auto]:overflow-y-visible' : 'h-full')}>
    {toolbar && createPortal(<>
      {renderRefresh(true)}
      <Action variant="ghost" iconOnly aria-label="新增规则" onClick={() => setWriting('new')}><Plus/></Action>
    </>,toolbar)}
    <SubHeaderBar className="shrink-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 max-lg:@3xl:px-5 @min-[920px]:flex-nowrap lg:px-0 lg:py-0">
        {desktop ? <div role="group" aria-label="项目知识" data-testid="knowledge-sections"
          className={cn('no-scrollbar flex min-w-0 shrink-0 items-center gap-(--ui-space-8) overflow-x-auto', showLibraryTabs && 'hidden')}>
          {tabs.map(([key, label]) => <ChipButton fill key={key} pressed={tab === key} onPressedChange={() => { if (tab !== key) change(key) }}>
            {label}{counts[key] != null && <span className="tabular-nums">({counts[key]})</span>}
          </ChipButton>)}
        </div> : <TabsList<Tab> label="项目知识" value={tab} className={cn("@min-[920px]:flex-1", showLibraryTabs && "hidden")}
          items={tabs.map(([key, label, Icon]) => ({
            value: key,
            label: <span className="inline-flex items-center gap-1">
              <Icon aria-hidden className="hidden size-4 @min-[500px]:block @min-[920px]:hidden"/>
              {label}
              {counts[key] != null && (key === 'overview'
                ? <Badge tone="warning" icon={false}>{counts[key]}</Badge>
                : <Text kind="meta" numeric>({counts[key]})</Text>)}
            </span>,
          }))}
        />}
        {wide && library && sync}
        <div className={cn('flex items-center justify-end', library
          ? 'min-w-0 basis-full @min-[690px]:flex-1'
          : 'w-full @min-[690px]:w-auto @min-[920px]:flex-1', toolbar && !library && 'hidden')}>
          {library ? <Control kind="input" ref={searchInput} type="search" aria-label="搜索规则" placeholder={wide ? '搜索规则' : '搜索规则、标签、任务'}
            value={search} onChange={e => {setSearch(e.target.value);if (!wide) select({...selection,pane:'list'})}}
            className="@min-[690px]:max-w-60"/>
            : sync}
        </div>
        {wide && library && <Action variant="ghost" iconOnly
          title={preview ? '规则目录' : '返回分组'} aria-label={preview ? '规则目录' : '返回分组'}
          onClick={() => select({pane:preview ? 'tree' : 'list'})}>
          {preview ? <FolderOpen/> : <ArrowLeft/>}
        </Action>}
        {!toolbar && <Action variant={wide ? 'primary' : 'secondary'} onClick={() => setWriting('new')}><Plus/>新增规则</Action>}
      </div>
    </SubHeaderBar>
    {query.isError && <PageContainer variant="fluid" padded={false} role="alert" className="py-2 text-sm lg:px-0">
      {k ? '更新失败，仍显示上次的内容' : '读取项目知识失败'}，{query.error.message}{' '}
      <Action disabled={query.isFetching} onClick={() => query.refetch()}>重试</Action>
    </PageContainer>}
    {tabs.map(([key]) => <TabsContent key={key} value={key}
      className="flex min-h-0 flex-1 flex-col text-base">
      {tab === key && (query.isError && !k ? <PageContainer variant="fluid" className="min-h-0 overflow-y-auto lg:px-0">
        {key === 'overview' && <Memories projectId={pid} />}
      </PageContainer>
      : isMock && k === null ? <EmptyState scope="section" reason="new" title="此项目没有演示知识" detail="可在项目导航中查看其他项目的知识"/>
      : !k || !docs || !pending || !history ? <ListSkeleton/> : <>
        {key === 'overview' && <PageContainer variant="fluid" className="min-h-0 space-y-6 overflow-y-auto lg:px-0">
          <section>
            <h2 className="mb-3 font-semibold">待您批准{pending.length > 0 && `（${pending.length} 项待处理提案）`}</h2>
            <div className="grid items-start gap-5 @min-[880px]:grid-cols-2">
              {pending.map(p => <div key={p.id}><ProposalCard p={p} update={docs.some(d => d.path === p.path)}/></div>)}
            </div>
            {!pending.length && <p className={meta}>没有待处理的提案</p>}
          </section>
          <section>
            <h2 className="mb-3 font-semibold">生效知识库</h2>
            {k.issues.map(issue => <p key={issue.path} role="alert" className="mb-2 text-destructive">{issue.path} 读取失败，{issue.message}</p>)}
            <RuleGroups docs={docs} wide={wide}
              openGroup={group => change('library',{group,pane:'list'})}
              openRule={d => change('library',{group:category(d),id:d.id,pane:'detail'})}/>
          </section>
          <HistoryList records={history.slice(0,5)}/>
          <Memories projectId={pid} />
        </PageContainer>}
        {key === 'history' && <PageContainer variant="fluid" className="min-h-0 overflow-y-auto lg:px-0"><HistoryList records={history}/></PageContainer>}
        {key === 'library' && <>
          {!wide && (!toolbar || !preview) && <div className="flex shrink-0 flex-wrap items-center justify-between px-3 py-1 @3xl:px-5 @3xl:py-3">
            <Action variant="ghost" className="-ms-2" onClick={() => group ? select({pane:'list',type:selection.type}) : change('overview')}><ArrowLeft/>{group ? '返回分组' : '返回总览'}</Action>{!toolbar && sync}
          </div>}
          <Library wide={wide} preview={libraryPreview} k={k} search={search} selection={selection} select={select} edit={setWriting}
            resetFilters={resetFilters}/>
        </>}
      </>)}
    </TabsContent>)}
    {writing && <WriteSheet projectId={pid} doc={writing === 'new' ? undefined : writing} open onOpenChange={open => {if(!open)setWriting(undefined)}}/>}
  </TabsRoot>
}

function ProposalCard({p,update}: {p: Proposal;update:boolean}) {
  const [expanded,setExpanded] = useState(false)
  const review = useReviewProposal()
  const act = (verdict: 'approve'|'reject') => review.mutate({id:p.id,verdict})
  const reviewing = review.isPending ? review.variables?.verdict : undefined
  const expandedId = useId()
  const actions = <ActionRow
    others={[{ disabled: reviewing === 'approve', busy: reviewing === 'reject', onClick: () => act('reject'), children: '忽略' }]}
    primary={{ disabled: reviewing === 'reject', busy: reviewing === 'approve', onClick: () => act('approve'), children: '写入仓库' }}
  />
  return <Card as="article" id={p.id} tabIndex={-1} actions={actions} className="focus-visible:outline-2 focus-visible:outline-ring">
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone="warning">{sourceName[p.source]} 提议的{p.kind}</Badge><TaskLink id={p.originTaskId}/>
      {!!p.created && <TimeAgo at={p.created} className="ml-auto"/>}
    </div>
    {review.isError && <p role="alert" className="text-destructive">{review.error.message}，请重试</p>}
    <Text kind="title" render={<h3/>} className="truncate" title={p.title}>{p.title}</Text>
    <Text kind="meta" render={<p/>} className="flex items-start gap-2"><File className="size-4 shrink-0"/>{p.path}（{update?'更新规则':'新增规则'}）</Text>
    {p.reason && <RuleText text={p.reason}/>}
    <Inset id={expandedId} inert={!expanded} className={cn('[&_strong]:block [&_strong]:pt-1', !expanded && 'max-h-56 overflow-hidden')}>
      <RuleText text={p.content.replace(/^#\s+.*\n*/, '') || p.content}/>
    </Inset>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Action variant="ghost" aria-expanded={expanded} aria-controls={expandedId} onClick={() => setExpanded(!expanded)}>
        {expanded?'收起全文':'展开全文'}
      </Action>
      {p.originTaskId ? <TaskLink id={p.originTaskId} label="查看关联任务"/> : <Text kind="meta">未记录关联任务</Text>}
    </div>
  </Card>
}

function HistoryList({records}: {records:Proposal[]}) {
  return <Card as="section" width="wide">
    <Text kind="title" render={<h2/>}>变更历史</Text>
    {!records.length ? <Text kind="meta">还没有处理过的提案</Text> : <ul className="space-y-1">
      {records.map(p => {
        const ignored = p.state === 'rejected'
        return <ListRow as="li" key={p.id} id={p.id} tabIndex={-1} className="focus-visible:outline-2 focus-visible:outline-ring"
          leading={ignored ? <X aria-hidden className="size-4 text-destructive"/> : <Check aria-hidden className="size-4 text-success-ink"/>}
          label={<span title={p.title}>{ignored?'已忽略':'已批准'}：{p.title}</span>}
          meta={<>{shortPath(p.path)} · {p.reviewer} {!!p.reviewed && <TimeAgo at={p.reviewed}/>}</>}
          actions={<TaskLink id={p.originTaskId || p.taskId}/>}
        />
      })}
    </ul>}
  </Card>
}
const writeKinds: { value: Exclude<KnowledgeGroup, 'direction'> | 'direction'; label: string; dir: string }[] = [
  { value: 'rule', label: '规则', dir: 'rules' },
  { value: 'spec', label: '规范', dir: 'specs' },
  { value: 'design', label: '设计', dir: 'design' },
  { value: 'decision', label: '决策', dir: 'decisions' },
  { value: 'direction', label: '方向', dir: '' },
]

function WriteSheet({ projectId, doc, open, onOpenChange }: { doc?: KnowledgeDoc; projectId: string; open: boolean; onOpenChange: (v: boolean) => void }) {
  const write = useWriteKnowledge(projectId)
  const scope = doc ? `knowledge:${projectId}:${doc.id}` : `knowledge:${projectId}`
  const [savedKind, setKind] = useDraft(`knowledge:${projectId}:kind`)
  const kind: KnowledgeGroup = doc?.group ?? writeKinds.find((k) => k.value === savedKind)?.value ?? 'rule'
  const [name, setName] = useDraft(`${scope}:name`)
  const [titleDraft, setTitleDraft] = useDraft(`${scope}:title`)
  const [bodyDraft, setBodyDraft] = useDraft(`${scope}:body`)
  const [editTitle, setEditTitle] = useState(() => titleDraft || doc?.title || '')
  const [editBody, setEditBody] = useState(() => bodyDraft || doc?.body || '')
  const title = doc ? editTitle : titleDraft
  const body = doc ? editBody : bodyDraft
  const setTitle = (v: string) => {
    setTitleDraft(v)
    if (doc) setEditTitle(v)
  }
  const setBody = (v: string) => {
    setBodyDraft(v)
    if (doc) setEditBody(v)
  }
  const slugOk = !!doc || kind === 'direction' || /^[a-z0-9][a-z0-9-]{1,40}$/.test(name)
  const [day] = useState(() => new Date().toISOString().slice(0, 10))
  const path = (() => {
    if (doc) return shortPath(doc.path)
    if (kind === 'direction') return 'direction.md'
    const dir = writeKinds.find((k) => k.value === kind)!.dir
    return `${dir}/${kind === 'decision' ? `${day}-` : ''}${name || '…'}.md`
  })()
  const canSubmit = slugOk && !!title.trim() && !!body.trim()
  const submit = () =>
    write.mutate(
      { path, content: `# ${title.trim()}\n\n${body.trim()}\n` },
      {
        onSuccess: () => {
          toast.success('已提交，团队会写进仓库并合并')
          onOpenChange(false)
          setName('')
          setTitle('')
          setBody('')
        },
        onError: (e) => toast.error(e.message),
      },
    )
  const formId = useId()
  return (
    <FormOverlay
      open={open}
      onOpenChange={onOpenChange}
      title={doc ? '编辑规则' : '新增规则'}
      description={`你写的直接生效：团队会提交到仓库的 .cadora/${path}`}
      footer={
        <>
          <Action variant="secondary" size="responsive" disabled={write.isPending} onClick={() => onOpenChange(false)}>
            取消
          </Action>
          <Action type="submit" form={formId} variant="primary" size="responsive" busy={write.isPending} disabled={!canSubmit}>
            提交规则
          </Action>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (canSubmit && !write.isPending) submit()
        }}
      >
        {!doc && (
          <Field id={`${formId}-kind`} label="类型">
            <ChipGroup<KnowledgeGroup> label="类型" value={kind} onChange={setKind} items={writeKinds} />
          </Field>
        )}
        {!doc && kind !== 'direction' && (
          <Field id="kn-name" label="文件名" error={name && !slugOk ? '只能用小写字母、数字和横线' : undefined}>
            <Control kind="input" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="英文短名，比如 no-alert"/>
          </Field>
        )}
        <Field id="kn-title" label="标题">
          <Control kind="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === 'direction' ? '方向' : '一句话说清这条'}/>
        </Field>
        <Field id="kn-body" label="内容">
          <Control kind="textarea" rows={5} value={body} onChange={(e) => setBody(e.target.value)}
            placeholder={kind === 'direction' ? '目标、近期重点、不做的事' : '具体怎么做，为什么'}/>
        </Field>
      </form>
    </FormOverlay>
  )
}

// Project memory (design §7.7): facts PM keeps and the person's constraints. Suggested ones (from an
// investigation) count only once he confirms them.
function Memories({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const memories = useMemories(projectId)
  const set = useSetMemory(projectId)
  const list = memories.data ?? []
  return (
    <Section
      title={
        <span className="flex items-center gap-1.5">
          <Brain className="size-4" />
          {t('memory.title')}
          {list.length > 1 && <span className="tabular-nums">· {list.length}</span>}
        </span>
      }
    >
      {memories.isError && <div role="alert" className="text-sm">
        读取项目记忆失败，{memories.error.message}{' '}
        <Action disabled={memories.isFetching} onClick={() => memories.refetch()}>重试</Action>
      </div>}
      {memories.isPending ? <ListSkeleton rows={2} avatar={false}/> : memories.isError && !memories.data ? null : list.length === 0 ? (
        <div className="rounded-xl border border-dashed p-4 text-[13px] text-muted-foreground">{t('memory.empty')}</div>
      ) : (
        <ul className="space-y-1 rounded-xl border bg-card p-1">
          {list.map((m: Memory) => (
            <li key={m.id} className="flex min-h-12 flex-wrap items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1 basis-40">
                <p className="text-[14px] [overflow-wrap:anywhere]">{m.text}</p>
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  {t(m.kind === 'fact' ? 'memory.fact' : 'memory.constraint')}
                  {m.tags.length > 0 && <span>· {m.tags.join('、')}</span>}
                  <span>·</span>
                  <TimeAgo at={m.created} />
                </p>
              </div>
              {m.state === 'suggested' && <Pill tone="warning">{t('memory.suggested')}</Pill>}
              <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-3 gap-x-(--ui-space-20)">
                {m.state === 'suggested' && (
                  <Action variant="primary" size="compact" disabled={set.isPending} onClick={() => set.mutate({ id: m.id, state: 'active' })}>
                    {t('memory.confirm')}
                  </Action>
                )}
                <Action
                  size="compact"
                  variant="destructive"
                  disabled={set.isPending}
                  onClick={() => set.mutate({ id: m.id, state: 'deleted' }, { onSuccess: () => toast(t('memory.removed')) })}
                >
                  {t('memory.remove')}
                </Action>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
