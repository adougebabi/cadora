import { useState } from 'react'
import { Archive, FileText, Folder, FolderOpen, History, Pencil, Tag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Pill, Segmented, TimeAgo } from '@/components/common'
import { cn } from '@/lib/utils'
import type { KnowledgeDoc, KnowledgeView } from '@/lib/types'
import { RuleGroups } from './rule-groups'
import { RuleText, RuleType, TaskLink, Updated } from './shared'
import { archived as isArchived, category, compact, frame, groups, isRule, kind, meta, newestFirst, row, shortPath, types } from './rules'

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
const directory = cn(row,'flex w-full items-center gap-2 rounded-lg px-2 text-left min-h-11 sm:pointer-fine:min-h-9 @max-[1040px]:text-[13px] aria-pressed:bg-muted aria-pressed:font-semibold')
const tags = (doc:KnowledgeDoc) => [doc.section,...(doc.tags ?? [])].filter(Boolean)

export function Library({wide,preview,k,search,selection,select,edit}: {
  wide:boolean; preview:boolean; k:KnowledgeView; search:string; selection:Selection; select:(s:Selection)=>void; edit:(doc:KnowledgeDoc)=>void
}) {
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
  const empty = <p className="p-4 text-sm text-muted-foreground">{search || type !== '全部' ? '没有匹配的规则，请调整关键词或筛选条件' : '该目录暂无规则'}</p>
  return <>
    {!preview && <div className="flex justify-center py-1 @min-[920px]:hidden [&_button]:h-11">
      <Segmented label="知识库视图" value={pane} options={[...panes]} onChange={next => select({...selection,pane:next})}/>
    </div>}
    <div className={cn('grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]', !preview && '@min-[920px]:grid-cols-[minmax(184px,18%)_32%_1fr]')}>
      {!preview && <nav aria-label="规则目录" className={cn(column,'@min-[920px]:border-r',pane!=='tree' && 'hidden')}>
        <div className={heading}>
          <h2 className="font-semibold">规则目录 <span className="hidden @min-[1030px]:inline">(Directories)</span></h2>
          <p className={meta}>.cadora/rules/</p>
        </div>
        <div className="space-y-1 p-2">
          <button className={directory} aria-pressed={!group} onClick={() => select({pane:wide ? 'tree' : 'list'})}><FolderOpen className="size-4 shrink-0"/>全部规则 ({active.length})</button>
          {groups.map(([key,label]) => {
            const items = active.filter(d => category(d) === key)
            return <div key={key}>
              <button className={cn(directory,'font-medium')} aria-pressed={key===group && !section} onClick={() => select({group:key,pane:'list'})}>
                <FolderOpen className="size-4 shrink-0"/>{label} ({items.length})
              </button>
              <div className="ml-4 border-l pl-2">
                {[...new Set(items.map(d => d.section))].map(s => s && <button key={s} className={directory} aria-pressed={key===group && section===s} onClick={() => select({group:key,section:s,pane:'list'})}>{s}</button>)}
              </div>
            </div>
          })}
          <button className={cn(directory,'text-muted-foreground')} aria-pressed={group==='archive'} onClick={() => select({group:'archive',pane:'list'})}><Archive className="size-4"/>已归档历史 ({archived.length})</button>
        </div>
      </nav>}
      <section key={group} aria-label="规则列表" className={cn(column,preview ? 'px-1 min-[769px]:[scrollbar-gutter:stable]' : '@min-[920px]:border-r',pane!=='list' && 'hidden')}>
        {!preview && <div className={cn(heading,'px-3')}>
          <h2 aria-live="polite" className="mb-2 font-semibold tabular-nums">{groups.find(([key]) => key === group)?.[1]} 共 {list.length} 条规则{section && ' · '+section}</h2>
          <div className="flex flex-wrap gap-1">
            {types.map(t => <button key={t} aria-pressed={type===t} onClick={() => select({...selection,type:t,id:undefined})}
              className={cn(row,'min-h-11 min-w-11 rounded-full border px-1.5 text-xs tabular-nums @min-[1040px]:px-2 aria-pressed:bg-muted aria-pressed:font-semibold sm:pointer-fine:min-h-8 sm:pointer-fine:min-w-8')}>{t}{t !== '全部' && ` (${filtered(t).length})`}</button>)}
          </div>
        </div>}
        {k.issues.map(issue => !k.docs.some(d => d.path === issue.path) && <p role="alert" key={issue.path} className="p-3 text-destructive">{issue.path} 读取失败，{issue.message}</p>)}
        {!selected && empty}
        {!group ? <RuleGroups wide={wide} className="px-3 pb-4" docs={list} selectedId={preview ? undefined : selected?.id}
          openGroup={group => select({group,type,pane:'list'})}
          openRule={d => select({...selection,id:d.id,pane:'detail'})}/>
        : <ul className="space-y-2.5 p-3" key={JSON.stringify([group,section,type,search])}>
          {list.map(d => <li key={d.id} className={cn(frame,'relative isolate space-y-1 rounded-xl p-3 hover:border-muted-foreground',d.id === selected.id && 'border-muted-foreground bg-muted/55')}>
            <button aria-pressed={d.id===selected.id} onClick={() => select({...selection,id:d.id,pane:'detail'})}
              className="block text-left font-semibold outline-none select-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring/50 focus-visible:after:ring-inset">{d.title}</button>
            <div className={cn('flex items-center gap-1.5',meta)}><Folder className="size-3.5 shrink-0"/>{shortPath(d.path)}{d.taskId && <> · <TaskLink id={d.taskId}/></>}</div>
            <RuleType doc={d}/>
            {d.status === 'unreadable' ? <p className="line-clamp-2 text-[13px] text-destructive">文件读取失败：{k.issues.find(i => i.path === d.path)?.message ?? '原因未返回'}</p>
              : <p className="line-clamp-2 text-[13px]">{d.summary}</p>}
            <Updated doc={d}/>
          </li>)}
        </ul>}
      </section>
      {!preview && <section key={selected?.id} aria-label="规则详情" className={cn(column,'bg-card',pane!=='detail' && 'hidden')}>
        {selected ? <Detail doc={selected} k={k} error={error?.message} edit={edit}/> : empty}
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
      <div className="flex flex-wrap gap-1.5 [&_button]:px-2">
        <Button className={compact} variant="outline" disabled={!!missing || isArchived(doc)} onClick={() => edit(doc)}><Pencil/>编辑规则</Button>
        <Button className={compact} variant="outline" onClick={() => setHistory(true)}><History/>版本历史</Button>
        <TaskLink id={doc.taskId} label="关联任务"/>
      </div>
    </div>
    <article className="p-4 sm:p-6">
      <h2 className="mb-3 text-xl font-semibold text-balance">{doc.title}</h2>
      <div className="mb-5 flex flex-wrap items-center gap-2 pb-4">
        <RuleType doc={doc}/>
        {tags(doc).map(tag => <Pill key={tag} tone="primary"><Tag className="size-3"/>{tag}</Pill>)}
        {doc.taskId && <span className={meta}>关联任务 <TaskLink id={doc.taskId}/></span>}
      </div>
      {missing ? <p role="alert">无法读取规则正文，{error || '仓库没有返回文件内容'}。请刷新知识或检查文件。</p> :
        <div className="text-[15px] [&_h4]:mt-4 [&_h4]:pb-2 [&_h4]:text-lg [&_li]:my-1">
          {doc.summary && <p className="mb-4 rounded-lg bg-muted/50 p-3 leading-relaxed">{doc.summary}</p>}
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
