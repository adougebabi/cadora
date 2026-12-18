import { Tabs } from '@/components/ui/tabs'
import { Chip as FilterChips } from '@/components/ui/chip'
import { useId, useState } from 'react'
import { Archive, FileText, Folder, FolderOpen, History, Pencil, Tag } from 'lucide-react'
import { Action, Badge, Chip, EmptyState, Inset, ListRow } from '@/components/patterns'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { TimeAgo } from '@/components/common'
import { cn } from '@/lib/utils'
import type { KnowledgeDoc, KnowledgeView } from '@/lib/types'
import { RuleGroups } from './rule-groups'
import { RuleText, RuleType, TaskLink, Updated } from './shared'
import { archived as isArchived, category, groups, isRule, kind, meta, newestFirst, shortPath, types } from './rules'

export type Selection = {
  group?: KnowledgeDoc['category'] | 'archive'
  section?: string
  id?: string
  type?: typeof types[number]
  pane: 'tree' | 'list' | 'detail'
}

const panes = [{value:'tree',label:'目录'},{value:'list',label:'列表'},{value:'detail',label:'详情'}] as const
const heading = 'px-4 py-3'
const column = 'min-w-0 overflow-y-auto @min-[920px]:block'
const directory = 'w-full'
const tags = (doc:KnowledgeDoc) => [doc.section,...(doc.tags ?? [])].filter(Boolean)

export function Library({wide,preview,k,search,selection,select,edit,resetFilters}: {
  wide:boolean; preview:boolean; k:KnowledgeView; search:string; selection:Selection; select:(s:Selection)=>void; edit:(doc:KnowledgeDoc)=>void; resetFilters:()=>void
}) {
  const viewId = useId()
  const {group,section,id,type='全部',pane} = selection
  const rules = k.docs.filter(isRule)
  const active = rules.filter(d => !isArchived(d))
  const archived = rules.filter(isArchived)
  const scoped = group === 'archive' ? archived : active.filter(d => (!group || category(d) === group) && (!section || d.section === section))
  const matches = scoped.filter(d => [d.title,kind(d),d.taskId,shortPath(d.path),...tags(d)].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const filtered = (t:typeof type) => t === '全部' ? matches : matches.filter(d => kind(d) === t)
  const list = filtered(type).sort(newestFirst)
  const selected = list.find(d => d.id === id) ?? list[0]
  const error = k.issues.find(i => i.path === selected?.path)
  const empty = search.trim() || type !== '全部'
    ? <EmptyState scope="section" reason="filtered" title="没有匹配的规则"
      action={{ onClick: resetFilters, children: '重置筛选' }}/>
    : <EmptyState scope="section" reason="new" title="该目录暂无规则"/>
  return <>
    {!preview && <div className="flex px-3 py-1 @min-[920px]:hidden">
      <Tabs label="知识库视图" size="compact" value={pane} items={panes.map(item => ({ ...item, id: `${viewId}-tab-${item.value}`, 'aria-controls': `${viewId}-pane-${item.value}` }))} onChange={next => select({...selection,pane:next})}/>
    </div>}
    <div className={cn('grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]', !preview && '@min-[920px]:grid-cols-[minmax(184px,18%)_32%_1fr]')}>
      {!preview && <nav aria-label="规则目录" id={`${viewId}-pane-tree`} role={!wide && !preview ? "tabpanel" : undefined} aria-labelledby={!wide && !preview ? `${viewId}-tab-tree` : undefined} className={cn(column,'@min-[920px]:border-r',pane!=='tree' && 'hidden')}>
        <div className={heading}>
          <h2 className="font-semibold">规则目录 <span className="hidden @min-[1030px]:inline">(Directories)</span></h2>
          <p className={meta}>.cadora/rules/</p>
        </div>
        <div className="space-y-1 p-2">
          <Chip className={directory} pressed={!group} onPressedChange={() => select({pane:wide ? 'tree' : 'list'})}>
            <FolderOpen aria-hidden/><span className="truncate">全部规则 ({active.length})</span>
          </Chip>
          {groups.map(([key,label]) => {
            const items = active.filter(d => category(d) === key)
            return <div key={key} className="space-y-1">
              <Chip className={directory} pressed={key===group && !section} onPressedChange={() => select({group:key,pane:'list'})}>
                <FolderOpen aria-hidden/><span className="truncate" title={label}>{label} ({items.length})</span>
              </Chip>
              <div className="ml-4 space-y-1 border-l pl-2">
                {[...new Set(items.map(d => d.section))].map(s => s && <Chip key={s} className={directory}
                  pressed={key===group && section===s} onPressedChange={() => select({group:key,section:s,pane:'list'})}>
                  <span className="truncate" title={s}>{s}</span>
                </Chip>)}
              </div>
            </div>
          })}
          <Chip className={directory} pressed={group==='archive'} onPressedChange={() => select({group:'archive',pane:'list'})}>
            <Archive aria-hidden/><span className="truncate">已归档历史 ({archived.length})</span>
          </Chip>
        </div>
      </nav>}
      <section key={group} aria-label="规则列表" id={`${viewId}-pane-list`} role={!wide && !preview ? "tabpanel" : undefined} aria-labelledby={!wide && !preview ? `${viewId}-tab-list` : undefined} className={cn(column,preview ? 'px-1 min-[769px]:[scrollbar-gutter:stable]' : '@min-[920px]:border-r',pane!=='list' && 'hidden')}>
        {!preview && <div className={cn(heading,'px-3')}>
          <h2 aria-live="polite" className="mb-2 font-semibold tabular-nums">{groups.find(([key]) => key === group)?.[1]} 共 {list.length} 条规则{section && ' · '+section}</h2>
          <FilterChips label="规则类型" flow="wrap" value={type}
            onChange={next => select({...selection,type:next,id:undefined})}
            items={types.map(value => ({
              value,
              label: <>{value}{value !== '全部' && ` (${filtered(value).length})`}</>,
              onClick: value === type ? () => select({...selection,id:undefined}) : undefined,
            }))}/>
        </div>}
        {k.issues.map(issue => !k.docs.some(d => d.path === issue.path) && <p role="alert" key={issue.path} className="p-3 text-destructive">{issue.path} 读取失败，{issue.message}</p>)}
        {!selected ? <div className="px-3 pb-4">{empty}</div>
          : !group ? <RuleGroups wide={wide} className="px-3 pb-4" docs={list} selectedId={preview ? undefined : selected.id}
            openGroup={group => select({group,type,pane:'list'})}
            openRule={d => select({...selection,id:d.id,pane:'detail'})}/>
          : <ul className="space-y-2 p-3" key={JSON.stringify([group,section,type,search])}>
            {list.map(d => <li key={d.id} className="flex items-center gap-2">
              <ListRow interactive className="min-w-0 flex-1 text-start" render={<button type="button"
                aria-pressed={d.id===selected.id} onClick={() => select({...selection,id:d.id,pane:'detail'})}/>}>
                <span className="grid w-full min-w-0 gap-1">
                  <span className="truncate font-medium" title={d.title}>{d.title}</span>
                  <span className={cn('flex items-center gap-2',meta)}><Folder aria-hidden className="size-4 shrink-0"/>{shortPath(d.path)}</span>
                  <span><RuleType doc={d}/></span>
                  {d.status === 'unreadable' ? <span className="line-clamp-2 text-destructive">文件读取失败：{k.issues.find(i => i.path === d.path)?.message ?? '原因未返回'}</span>
                    : <span className="line-clamp-2">{d.summary}</span>}
                  <Updated doc={d}/>
                </span>
              </ListRow>
              {d.taskId && <TaskLink id={d.taskId}/>}
            </li>)}
          </ul>}
      </section>
      {!preview && <section key={selected?.id} aria-label="规则详情" id={`${viewId}-pane-detail`}
        role={!wide && !preview ? "tabpanel" : undefined} aria-labelledby={!wide && !preview ? `${viewId}-tab-detail` : undefined} className={cn(column,'bg-card',pane!=='detail' && 'hidden')}>
        {selected ? <Detail doc={selected} k={k} error={error?.message} edit={edit}/> : !wide && pane === 'detail' && empty}
      </section>}
    </div>
  </>
}

function Detail({doc,k,error,edit}:{doc:KnowledgeDoc;k:KnowledgeView;error?:string;edit:(d:KnowledgeDoc)=>void}) {
  const [history,setHistory] = useState(false)
  const versions = k.proposals.filter(p => p.path===doc.path && (p.state==='approved'||p.state==='applied')).sort((a,b) => (b.reviewed??0)-(a.reviewed??0))
  const missing = error || !doc.body?.trim()
  return <>
    <div className={cn(heading,'flex flex-wrap items-center justify-between gap-2')}>
      <div className="flex items-center gap-2">
        <FileText className="size-4 shrink-0 text-muted-foreground"/>
        <div><p className="font-semibold">{shortPath(doc.path)}</p><Updated doc={doc}/></div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Action size="compact" disabled={!!missing || isArchived(doc)} onClick={() => edit(doc)}><Pencil aria-hidden/>编辑规则</Action>
        <Action size="compact" onClick={() => setHistory(true)}><History aria-hidden/>版本历史</Action>
        <TaskLink id={doc.taskId} label="关联任务"/>
      </div>
    </div>
    <article className="p-4 sm:p-6">
      <h2 className="mb-3 text-xl font-semibold text-balance">{doc.title}</h2>
      <div className="mb-5 flex flex-wrap items-center gap-2 pb-4">
        <RuleType doc={doc}/>
        {tags(doc).map(tag => <Badge key={tag} tone="primary" icon={<Tag/>}>{tag}</Badge>)}
        {doc.taskId && <span className={meta}>关联任务 <TaskLink id={doc.taskId}/></span>}
      </div>
      {missing ? <p role="alert">无法读取规则正文，{error || '仓库没有返回文件内容'}。请刷新知识或检查文件。</p> :
        <div className="text-[15px] [&_h4]:mt-4 [&_h4]:pb-2 [&_h4]:text-lg [&_li]:my-1">
          {doc.summary && <Inset className="mb-4"><p>{doc.summary}</p></Inset>}
          <RuleText text={doc.body.replace(/^#\s+.*\n*/, '') || doc.body}/>
        </div>}
    </article>
    <Sheet open={history} onOpenChange={setHistory}>
      <SheetContent className="overflow-y-auto p-5">
        <SheetTitle>版本历史</SheetTitle>
        <SheetDescription className="[overflow-wrap:anywhere]">{doc.path} 的已批准提案</SheetDescription>
        {!versions.length && <p className={meta}>没有可查看的审批记录</p>}
        {versions.map(p => <details key={p.id} className="border-t text-sm">
          <summary className="min-h-11 py-3 select-none">{p.title} · {p.reviewer} {!!p.reviewed && <TimeAgo at={p.reviewed}/>}</summary>
          <RuleText text={p.content}/>
        </details>)}
      </SheetContent>
    </Sheet>
  </>
}
