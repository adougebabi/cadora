import type { KnowledgeDoc } from '@/lib/types'

export const groups = [
  ['workflow', '协作与流程规范', 'Workflow Rules'],
  ['design', 'UI 与设计规范', 'Design Specs'],
  ['ops', '环境与运维规范', 'Ops & Limits'],
] as const
export const types = ['全部', 'PM规则', '设计规范', '系统规范'] as const
export const kind = (d: KnowledgeDoc) => d.group === 'design' ? types[2] : d.group === 'spec' ? types[3] : types[1]
export const category = (d: KnowledgeDoc) => d.category ?? (d.group === 'design' ? 'design' : d.group === 'spec' ? 'ops' : 'workflow')
export const meta = 'text-xs text-muted-foreground'
export const shortPath = (path: string) => path.replace(/^\.cadora\//, '')
/** Files in force; superseded or rejected ones are history, and direction.md is not a rule. */
export const archived = (d: KnowledgeDoc) => ['archived', 'superseded', 'rejected'].includes(d.status)
export const isRule = (d: KnowledgeDoc) => d.group !== 'direction'

export const newestFirst = (a: KnowledgeDoc, b: KnowledgeDoc) => (b.updated ?? 0) - (a.updated ?? 0)
