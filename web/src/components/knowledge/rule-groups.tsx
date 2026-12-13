import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { TimeAgo } from '@/components/common'
import type { KnowledgeDoc } from '@/lib/types'
import { cn } from '@/lib/utils'
import { RuleType } from './shared'
import { category, frame, groups, kind, meta, newestFirst, row } from './rules'

const previewLimit = 3
type Domain = typeof groups[number][0]

export function RuleGroups({ wide, docs, openGroup, openRule, selectedId, className }: {
  wide: boolean
  docs: KnowledgeDoc[]
  openGroup: (group: Domain) => void
  openRule: (doc: KnowledgeDoc) => void
  selectedId?: string
  className?: string
}) {
  const [expanded, setExpanded] = useState<Partial<Record<Domain, boolean>>>({})
  return <div className={cn('grid items-start gap-5', className)}>
    {groups.map(([key, label]) => {
      const items = docs.filter(d => category(d) === key).sort(newestFirst)
      if (!items.length) return null
      const open = wide && !!expanded[key]
      const overflow = items.length > previewLimit
      return <section key={key} aria-label={label}>
        <h3 className="text-[13px] font-medium text-muted-foreground max-[769px]:text-sm max-[769px]:font-semibold max-[769px]:text-foreground">
          {wide && !overflow ? <span className="flex min-h-11 items-center">{label}（{items.length} 条）</span> :
          <button className={cn(row, 'flex min-h-11 w-full items-center justify-between gap-1 rounded-lg text-left hover:bg-transparent active:bg-transparent')}
            aria-expanded={wide ? open : undefined}
            onClick={() => wide ? setExpanded(prev => ({...prev, [key]: !prev[key]})) : openGroup(key)}>
            <span>{label}（{items.length} 条）</span>
            {(overflow || !wide) && <span className={cn('flex shrink-0 items-center text-xs font-normal text-muted-foreground', wide && 'text-sm text-primary')}>
              {open ? '收起' : `查看全部 ${items.length} 条`}<ChevronRight className={cn('size-4', open && '-rotate-90')}/>
            </span>}
          </button>}
        </h3>
        <ul className="space-y-2">
          {(open ? items : items.slice(0, previewLimit)).map(d => <li key={d.id}>
            <button className={cn(frame, row, 'max-[769px]:rounded-xl max-[769px]:shadow-none block w-full space-y-1 px-3 py-3 text-left', selectedId === d.id && '@min-[920px]:border-muted-foreground')}
              onClick={() => openRule(d)}>
              {wide ? <>
                <span className="flex items-center gap-2">
                  <span className="font-semibold">{d.title}</span>
                  <RuleType doc={d}/>
                  {!!d.updated && <span className={cn(meta,'ml-auto shrink-0')}><TimeAgo at={d.updated}/></span>}
                </span>
                {d.summary && <span className="line-clamp-2 text-sm">{d.summary}</span>}
                {d.author && <span className={cn('block',meta)}>由 {d.author} 提交</span>}
              </> : <>
              <span className="block text-sm font-medium max-[769px]:font-semibold">{d.title}</span>
              <span className={cn('block', meta)}>{kind(d)}{!!d.updated && <> · <TimeAgo at={d.updated}/></>}</span>
              </>}
              {d.status === 'unreadable' && <span className="block text-xs text-destructive">文件读取失败</span>}
            </button>
          </li>)}
        </ul>
      </section>
    })}
  </div>
}
