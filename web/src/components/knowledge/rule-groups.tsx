import { useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { TimeAgo } from '@/components/common'
import { ListRow, Text } from '@/components/patterns'
import type { KnowledgeDoc } from '@/lib/types'
import { cn } from '@/lib/utils'
import { RuleType } from './shared'
import { category, groups, kind, newestFirst } from './rules'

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
  const groupsId = useId()
  const [expanded, setExpanded] = useState<Partial<Record<Domain, boolean>>>({})
  return <div className={cn('grid items-start gap-5', className)}>
    {groups.map(([key, label]) => {
      const items = docs.filter(d => category(d) === key).sort(newestFirst)
      if (!items.length) return null
      const open = wide && !!expanded[key]
      const overflow = items.length > previewLimit
      const listId = `${groupsId}-${key}`
      return <section key={key} aria-label={label} className="space-y-2">
        <h3>
          {wide && !overflow ? <Text kind="meta">{label}（{items.length} 条）</Text> :
            <ListRow interactive className="w-full justify-between text-start" render={<button type="button"
              aria-expanded={wide ? open : undefined} aria-controls={wide ? listId : undefined}
              onClick={() => wide ? setExpanded(prev => ({...prev, [key]: !prev[key]})) : openGroup(key)}/>}>
              <span>{label}（{items.length} 条）</span>
              <Text kind="meta" className="flex shrink-0 items-center gap-1">
                {open ? '收起' : `查看全部 ${items.length} 条`}<ChevronRight aria-hidden className={cn('size-4', open && '-rotate-90')}/>
              </Text>
            </ListRow>}
        </h3>
        <ul id={listId} className="space-y-2">
          {(open ? items : items.slice(0, previewLimit)).map(d => <li key={d.id}>
            <ListRow interactive className="w-full text-start" render={<button type="button" aria-current={selectedId === d.id || undefined}
              onClick={() => openRule(d)}/>}>
              <span className="grid w-full min-w-0 gap-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="min-w-0 truncate font-medium" title={d.title}>{d.title}</span>
                  {wide && <RuleType doc={d}/>}
                </span>
                {wide ? <>
                  {d.summary && <span className="line-clamp-2">{d.summary}</span>}
                  {(d.author || !!d.updated) && <Text kind="meta">
                    {d.author && `由 ${d.author} 提交`}{d.author && !!d.updated && ' · '}{!!d.updated && <TimeAgo at={d.updated}/>}
                  </Text>}
                </> : <Text kind="meta">{kind(d)}{!!d.updated && <> · <TimeAgo at={d.updated}/></>}</Text>}
                {d.status === 'unreadable' && <span className="text-destructive">文件读取失败</span>}
              </span>
            </ListRow>
          </li>)}
        </ul>
      </section>
    })}
  </div>
}
