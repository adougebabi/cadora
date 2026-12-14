import { createPortal } from 'react-dom'
import { useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearch } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ArrowLeft, Brain, Check, Download, File, FolderOpen, History, Layers, Plus, RefreshCw, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { ListSkeleton, Pill, Section, Segmented, TimeAgo } from '@/components/common'
import { RuleText, TaskLink } from '@/components/knowledge/shared'
import { archived, category, compact, frame, groups, isRule, meta, shortPath } from '@/components/knowledge/rules'
import { RuleGroups } from '@/components/knowledge/rule-groups'
import { Library, type Selection } from '@/components/knowledge/library'
import { useKnowledge, useMemories, useReviewProposal, useSetMemory, useWriteKnowledge } from '@/lib/queries'
import type { KnowledgeDoc, KnowledgeGroup, Memory, Proposal } from '@/lib/types'
import { useDraft } from '@/store/ui'
import { cn } from '@/lib/utils'

const tabs = [['overview','待审提案',Download],['library','生效知识库',Layers],['history','变更历史',History]] as const
type Tab = typeof tabs[number][0]
const sourceName = { pm: 'PM', design: '设计 bot', person: '你' }

export default function KnowledgePanel({ pid, toolbar }: { pid: string; toolbar: HTMLElement | null }) {
  const panel = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(false)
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
  const library = tab === 'library'
  const preview = !group && selection.pane === 'list'
  const pending = k?.proposals.filter(p => p.state === 'open')
  const history = k?.proposals.filter(p => p.state !== 'open').sort((a,b) => (b.reviewed ?? 0)-(a.reviewed ?? 0))
  const docs = k?.docs.filter(d => isRule(d) && !archived(d))
  const counts = {overview: pending?.length, library: docs?.length, history: history?.length}
  function change(next: Tab, initial: Selection = {pane:'list'}) {
    setCurrent(initial)
    setSearch('')
    void navigate({search: {tab: next === 'overview' ? undefined : next}, hash:initial.group ?? ''})
  }
  const sync = k && <div className={cn('flex items-center gap-1.5 whitespace-nowrap',meta)}>
    {k.sha ? <>
      <span className="size-2 rounded-full bg-success"/>.cadora/ · <code>{k.sha.slice(0,7)}</code>
      {k.at > 0 ? <span>· <TimeAgo at={k.at}/>同步</span> : '未返回同步时间'}
    </> : '仓库尚未同步'}
    <Button variant="ghost" size="icon-touch" className="sm:pointer-fine:size-8" aria-label="刷新知识" disabled={query.isFetching} aria-busy={query.isFetching} onClick={() => query.refetch()}><RefreshCw className={cn('size-3.5!', query.isFetching && 'animate-spin')}/></Button>
  </div>
  return <Tabs ref={panel} value={tab} onValueChange={v => change(v as Tab)} className="@container h-full min-w-0 gap-0! [overflow-wrap:anywhere]">
    {toolbar && createPortal(<>
      <Button size="icon-touch" variant="ghost" aria-label="刷新知识" disabled={query.isFetching} aria-busy={query.isFetching} onClick={() => query.refetch()}><RefreshCw className={cn(query.isFetching && 'animate-spin')}/></Button>
      <Button size="icon-touch" variant="ghost" aria-label="新增规则" onClick={() => setWriting('new')}><Plus/></Button>
    </>,toolbar)}
    <div className="shrink-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 @3xl:px-5 @min-[920px]:flex-nowrap">
        <TabsList aria-label="项目知识" className="h-auto! w-full rounded-full @min-[690px]:w-fit @min-[920px]:gap-2 @min-[920px]:bg-transparent @min-[920px]:p-0">
          {tabs.map(([key,label,Icon]) => <TabsTrigger key={key} value={key} className="h-11! rounded-full gap-1 px-1 data-active:text-primary text-[13px] tabular-nums select-none data-active:bg-card data-active:font-semibold sm:pointer-fine:h-8! @min-[500px]:px-2 @min-[1010px]:px-3 @min-[500px]:text-sm @min-[920px]:rounded-full @min-[920px]:border-border @min-[920px]:data-active:bg-primary @min-[920px]:data-active:text-primary-foreground">
            <Icon className={cn('hidden @min-[500px]:block @min-[920px]:hidden',key==='overview' && 'text-warning')}/>{label}
            {counts[key] != null && (key === 'overview' ? <Pill tone="warning" className="h-5 rounded-full px-1.5">{counts[key]}</Pill> : <span>({counts[key]})</span>)}
          </TabsTrigger>)}
        </TabsList>
        {wide && library && sync}
        <div className={cn(toolbar && (!library || preview) && 'hidden!', 'flex items-center justify-end',library ? 'min-w-0 flex-1' : 'w-full @min-[690px]:w-auto @min-[920px]:flex-1')}>
          {library ? <div className="relative w-full @min-[690px]:max-w-60">
            <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"/>
            <Input type="search" aria-label="搜索规则" placeholder={wide ? "搜索规则" : "搜索规则、标签、任务"} value={search}
              onChange={e => {setSearch(e.target.value);if (!wide) select({...selection,pane:'list'})}} className="h-11 bg-card pl-9 sm:pointer-fine:h-9 md:text-[13px]"/>
          </div> : sync}
        </div>
        {wide && library && <Button variant="ghost" size="icon-touch" className="pointer-fine:size-9"
          title={preview ? '规则目录' : '返回分组'} aria-label={preview ? '规则目录' : '返回分组'}
          onClick={() => select({pane:preview ? 'tree' : 'list'})}>
          {preview ? <FolderOpen/> : <ArrowLeft/>}
        </Button>}
        <Button variant={wide ? 'default' : 'outline'} className={cn('h-11 sm:pointer-fine:h-9', toolbar && 'hidden', !wide && 'bg-card')} onClick={() => setWriting('new')}><Plus/>新增规则</Button>
      </div>
    </div>
    {query.isError && <div role="alert" className="px-3 py-2 text-sm @3xl:px-5">
      {k ? '更新失败，仍显示上次的内容' : '读取项目知识失败'}，{query.error.message}{' '}
      <Button variant="outline" disabled={query.isFetching} onClick={() => query.refetch()}>重试</Button>
    </div>}
    {query.isError && !k ? <div className="min-h-0 space-y-7 overflow-y-auto px-3 py-4 @3xl:px-5">
      {tab === 'overview' && <Memories projectId={pid} />}
    </div>
    : !k || !docs || !pending || !history ? <ListSkeleton/> : <>
      {tab === 'overview' && <TabsContent value="overview" className="min-h-0 space-y-7 overflow-y-auto px-3 py-4 @3xl:px-5">
        <section>
          <h2 className="mb-3 font-semibold">待您批准{pending.length > 0 && `（${pending.length} 项待处理提案）`}</h2>
          <div className="grid items-start gap-4 @min-[880px]:grid-cols-2">
            {pending.map(p => <ProposalCard key={p.id} p={p} update={docs.some(d => d.path === p.path)}/>)}
          </div>
          {!pending.length && <p className={meta}>没有待处理的提案</p>}
        </section>
        <section>
          <h2 className="mb-3 font-semibold">生效知识库 {!!docs.length && `（.cadora/ 实时规则 · ${docs.length} 条已生效）`}<span className="ml-3 hidden text-xs font-normal text-muted-foreground sm:inline">—　按规范域分组</span></h2>
          {k.issues.map(issue => <p key={issue.path} role="alert" className="mb-2 text-destructive">{issue.path} 读取失败，{issue.message}</p>)}
          <RuleGroups docs={docs} wide={wide}
            openGroup={group => change('library',{group,pane:'list'})}
            openRule={d => change('library',{group:category(d),id:d.id,pane:'detail'})}/>
        </section>
        <HistoryList records={history.slice(0,5)} recent/>
        <Memories projectId={pid} />
      </TabsContent>}
      {tab === 'history' && <TabsContent value="history" className="min-h-0 overflow-y-auto p-4"><HistoryList records={history}/></TabsContent>}
      {library && <TabsContent value="library" className="flex min-h-0 flex-col">
        {!wide && (!toolbar || !preview) && <div className="flex shrink-0 flex-wrap items-center justify-between px-3 py-1 @3xl:px-5 @3xl:py-3">
          <Button variant="ghost" className="-ml-2 h-11 sm:pointer-fine:h-9" onClick={() => group ? select({pane:'list',type:selection.type}) : change('overview')}><ArrowLeft/>{group ? '返回分组' : '返回总览'}</Button>{!toolbar && sync}
        </div>}
        <Library wide={wide} preview={(wide || !!toolbar) && preview} k={k} search={search} selection={selection} select={select} edit={setWriting}/>
      </TabsContent>}
    </>}
    {writing && <WriteSheet projectId={pid} doc={writing === 'new' ? undefined : writing} open onOpenChange={open => {if(!open)setWriting(undefined)}}/>}
  </Tabs>
}

function ProposalCard({p,update}: {p: Proposal;update:boolean}) {
  const [expanded,setExpanded] = useState(false)
  const review = useReviewProposal()
  const act = (verdict: 'approve'|'reject') => review.mutate({id:p.id,verdict})
  const actions = (
        <div className="flex justify-end gap-2">
          <Button variant="outline" className={compact} disabled={review.isPending} onClick={() => act('reject')}>忽略</Button>
          <Button className={compact} disabled={review.isPending} onClick={() => act('approve')}>写入仓库</Button>
        </div>
  )
  return <article id={p.id} tabIndex={-1} className={cn(frame,'min-w-0 focus:ring-2 focus:ring-ring')}>
    <div className="space-y-2 px-3 pt-3 pb-4 @3xl:px-4">
      <div className="flex min-h-11 flex-wrap items-center gap-2">
        <Pill tone="warning">{sourceName[p.source]} 提议的{p.kind}</Pill><TaskLink id={p.originTaskId}/>
        {!!p.created && <TimeAgo at={p.created} className="ml-auto"/>}
        <div className="hidden @min-[450px]:block">{actions}</div>
      </div>
      {review.isError && <p role="alert" className="text-destructive">{review.error.message}，请重试</p>}
      <h3 className="text-base font-semibold">{p.title}</h3>
      <p className="flex items-start gap-1.5 text-[13px] text-muted-foreground"><File className="mt-0.5 size-4 shrink-0"/>{p.path}（{update?'更新规则':'新增规则'}）</p>
      {p.reason && <RuleText text={p.reason}/>}
      <div className={cn('rounded-md bg-muted/65 p-3 text-sm [&_strong]:block [&_strong]:pt-1',!expanded && 'max-h-56 overflow-y-auto @min-[880px]:h-56')}>
        <RuleText text={p.content.replace(/^#\s+.*\n*/, '') || p.content}/>
      </div>
    </div>
    <footer className="flex min-h-11 items-center justify-between px-2">
      <Button variant="link" className="h-11" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded?'收起全文':'展开全文'}</Button>
      {p.originTaskId ? <TaskLink id={p.originTaskId} label="查看关联任务"/> : <span className={cn(meta,'px-3')}>未记录关联任务</span>}
    </footer>
    <div className="p-2 pt-0 @min-[450px]:hidden [&_button]:flex-1">{actions}</div>
  </article>
}

function HistoryList({records,recent}: {records:Proposal[];recent?:boolean}) {
  return <section>
    <h2 className="mb-3 font-semibold">{recent?'最近提交历史（Recent Commits）':'变更历史'}</h2>
    {!records.length ? <p className={meta}>还没有处理过的提案</p> : <ul className={cn(frame,'space-y-1')}>
      {records.map(p => {
        const ignored = p.state === 'rejected'
        return <li key={p.id} id={recent ? undefined : p.id} tabIndex={-1} className="grid focus:ring-2 focus:ring-ring min-h-11 grid-cols-[1fr_auto] items-center gap-x-3 px-4 py-2 text-[13px] @3xl:grid-cols-[2fr_1.2fr_auto_1fr]">
          <span className="flex items-center gap-2">{ignored ? <X className="size-4 shrink-0 text-destructive"/>:<Check className="size-4 shrink-0 text-success"/>}{ignored?'已忽略':'已批准'}：{p.title}</span>
          <span className={cn(meta,'row-start-2 @3xl:row-auto')}>{shortPath(p.path)}</span>
          <span className="flex min-h-11 items-center justify-end sm:pointer-fine:min-h-7"><TaskLink id={p.originTaskId || p.taskId}/></span>
          <span className={cn(meta,'text-right')}>{p.reviewer} {!!p.reviewed && <TimeAgo at={p.reviewed}/>}</span>
        </li>
      })}
    </ul>}
  </section>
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
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto max-h-[92svh] w-full max-w-lg overflow-y-auto rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
        <form
          className="space-y-4 px-4 pt-5"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <div>
            <SheetTitle className="text-[17px] font-semibold">{doc ? '编辑规则' : '新增规则'}</SheetTitle>
            <SheetDescription className="text-[13px]">你写的直接生效：团队会提交到仓库的 .cadora/{path}</SheetDescription>
          </div>
          {!doc && <div className="overflow-x-auto [&_button]:h-11 [&_button]:min-w-14 [&_button]:px-2">
            <Segmented label="类型" value={kind} onChange={setKind} options={writeKinds.map((k) => ({ value: k.value, label: k.label }))} />
          </div>}
          {!doc && kind !== 'direction' && (
            <div className="space-y-1.5">
              <label htmlFor="kn-name" className="text-[13px] font-medium">文件名</label>
              <Input id="kn-name" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="英文短名，比如 no-alert" className="h-11" aria-invalid={!!name && !slugOk} />
              {!!name && !slugOk && <p className="text-xs text-destructive">只能用小写字母、数字和横线</p>}
            </div>
          )}
          <div className="space-y-1.5">
            <label htmlFor="kn-title" className="text-[13px] font-medium">标题</label>
            <Input id="kn-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === 'direction' ? '方向' : '一句话说清这条'} className="h-11" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="kn-body" className="text-[13px] font-medium">内容</label>
            <textarea
              id="kn-body"
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={kind === 'direction' ? '目标、近期重点、不做的事' : '具体怎么做，为什么'}
              className="w-full resize-none rounded-lg border bg-card px-3 py-2.5 outline-none [field-sizing:content] focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </div>
          <Button type="submit" size="touch" className="w-full" disabled={!slugOk || !title.trim() || !body.trim() || write.isPending}>
            提交
          </Button>
        </form>
      </SheetContent>
    </Sheet>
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
        <Button variant="outline" disabled={memories.isFetching} onClick={() => memories.refetch()}>重试</Button>
      </div>}
      {memories.isPending ? <ListSkeleton rows={2} avatar={false}/> : memories.isError && !memories.data ? null : list.length === 0 ? (
        <div className="rounded-xl border border-dashed p-4 text-[13px] text-muted-foreground">{t('memory.empty')}</div>
      ) : (
        <ul className="space-y-1 rounded-xl border bg-card p-1">
          {list.map((m: Memory) => (
            <li key={m.id} className="flex min-h-12 items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-[14px] [overflow-wrap:anywhere]">{m.text}</p>
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  {t(m.kind === 'fact' ? 'memory.fact' : 'memory.constraint')}
                  {m.tags.length > 0 && <span>· {m.tags.join('、')}</span>}
                  <span>·</span>
                  <TimeAgo at={m.created} />
                </p>
              </div>
              {m.state === 'suggested' && <Pill tone="warning">{t('memory.suggested')}</Pill>}
              {m.state === 'suggested' && (
                <Button size="sm" disabled={set.isPending} onClick={() => set.mutate({ id: m.id, state: 'active' })}>
                  {t('memory.confirm')}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={set.isPending}
                onClick={() => set.mutate({ id: m.id, state: 'deleted' }, { onSuccess: () => toast(t('memory.removed')) })}
              >
                {t('memory.remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
