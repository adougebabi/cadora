import { ChevronRight } from 'lucide-react'
import { TimeAgo } from '@/components/common'
import type { KnowledgeDoc } from '@/lib/types'
import { cn } from '@/lib/utils'
import { category, frame, groups, kind, meta, newestFirst, row } from './rules'

const previewLimit = 3
type Domain = typeof groups[number][0]

export function RuleGroups({ docs, openGroup, openRule, selectedId, className }: {
  docs: KnowledgeDoc[]
  openGroup: (group: Domain) => void
  openRule: (doc: KnowledgeDoc) => void
  selectedId?: string
  className?: string
}) {
  return <div className={cn('grid items-start gap-5', className)}>
    {groups.map(([key, label]) => {
      const items = docs.filter(d => category(d) === key).sort(newestFirst)
      if (!items.length) return null
      return <section key={key} aria-label={label}>
        <h3 className="text-[13px] font-medium text-muted-foreground">
          <button className={cn(row, 'flex min-h-11 w-full items-center justify-between gap-1 rounded-lg text-left hover:bg-transparent active:bg-transparent')}
            onClick={() => openGroup(key)}>
            <span>{label}（{items.length} 条）</span>
            {items.length > previewLimit && <span className="flex shrink-0 items-center text-xs">
              查看全部 {items.length} 条<ChevronRight className="size-4"/>
            </span>}
          </button>
        </h3>
        <ul className="space-y-2">
          {items.slice(0, previewLimit).map(d => <li key={d.id}>
            <button className={cn(frame, row, 'block w-full space-y-1 px-3 py-3 text-left', selectedId === d.id && '@min-[920px]:border-muted-foreground')}
              onClick={() => openRule(d)}>
              <span className="block text-sm font-medium">{d.title}</span>
              <span className={cn('block', meta)}>{kind(d)}{!!d.updated && <> · <TimeAgo at={d.updated}/></>}</span>
              {d.status === 'unreadable' && <span className="block text-xs text-destructive">文件读取失败</span>}
            </button>
          </li>)}
        </ul>
      </section>
    })}
  </div>
}
