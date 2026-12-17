import { useNavigate, useParams } from '@tanstack/react-router'
import { Link2 } from 'lucide-react'
import { TaskRef } from '@/components/chat/card'
import { Mention } from '@/components/chat'
import { MarkdownReferences } from '@/components/chat/markdown-references'
import { Markdown } from '@/components/chat/markdown'
import { TimeAgo } from '@/components/common'
import { Action, Badge } from '@/components/patterns'
import { useBots } from '@/lib/queries'
import type { KnowledgeDoc } from '@/lib/types'

import { kind, types, meta } from './rules'

export function RuleType({ doc }: {doc: KnowledgeDoc}) {
  const type = kind(doc)
  return <Badge tone={type === types[2] ? 'primary' : type === types[1] ? 'warning' : 'info'}>{type}</Badge>
}

export function Updated({ doc }: {doc: KnowledgeDoc}) {
  return <span className={meta}>
    {!!doc.author && <>由 {doc.author} </>}
    {!!doc.updated && <>更新于 <TimeAgo at={doc.updated} /></>}
    {doc.commit && <> · <code className="select-text">{doc.commit.slice(0,7)}</code></>}
  </span>
}

export function TaskLink({ id, label }: {id?: string; label?: string}) {
  const { pid } = useParams({ from: '/p/$pid/knowledge' })
  const navigate = useNavigate()
  if (!id) return null
  const open = () => navigate({to: '/p/$pid/task/$tid', params: {pid, tid: id}})
  if (!label) return <span className="inline-flex min-w-11 justify-center align-middle [&_button]:select-text"><TaskRef id={id} onClick={open}/></span>
  return <Action size="compact" variant={label === '关联任务' ? 'secondary' : 'ghost'} onClick={open}>
    <Link2 />{label} <span className="select-text">{id}</span>
  </Action>
}

export function RuleText({ text }: {text: string}) {
  const {pid} = useParams({from:'/p/$pid/knowledge'})
  const bots = useBots(pid).data ?? []
  const names = bots.map(b => b.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a,b) => b.length-a.length)
  const pattern = new RegExp('(' + ['T-\\d+', ...names.map(n => '@'+n)].join('|') + ')', 'g')
  function references(value: string) {
    return value.split(pattern).map((part,i) => {
      if (i % 2 === 0) return part
      if (part.startsWith('@')) return <Mention key={i} bot={bots.find(b => b.name === part.slice(1))}/>
      return <TaskLink key={i} id={part}/>
    })
  }
  return <MarkdownReferences.Provider value={references}><Markdown text={text}/></MarkdownReferences.Provider>
}
