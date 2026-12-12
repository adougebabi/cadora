import { useState, type ReactNode } from 'react'
import { useParams } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { BookOpen, Brain, ChevronDown, Compass, Gavel, Palette, Plus, ScrollText, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { EmptyState, PageHeader, Pill, QueryView, Section, Segmented, TimeAgo } from '@/components/common'
import { useKnowledge, useMemories, useProject, useReviewProposal, useSetMemory, useWriteKnowledge } from '@/lib/queries'
import type { KnowledgeDoc, KnowledgeGroup, KnowledgeView, Memory, Proposal } from '@/lib/types'
import { cn } from '@/lib/utils'

// Project knowledge (.cadora/ in the repository): what every bot works by. Proposals wait for the person;
// approved ones are committed to the repository and merged by the team like any other change.

const groups: { key: KnowledgeGroup; title: string; hint: string; icon: typeof BookOpen }[] = [
  { key: 'direction', title: '方向', hint: 'PM 拆需求、排优先级时对照', icon: Compass },
  { key: 'rule', title: '规则', hint: '每次开发和设计都会带上', icon: ShieldCheck },
  { key: 'spec', title: '规范', hint: '改动涉及的目录对得上时带上', icon: ScrollText },
  { key: 'design', title: '设计规范', hint: '设计 bot 出原型、开发 bot 做界面时参考', icon: Palette },
  { key: 'decision', title: '决策', hint: '做过的重要决定和理由', icon: Gavel },
]

const sourceName: Record<Proposal['source'], string> = { pm: 'PM', design: '设计 bot', person: '你' }

export default function KnowledgePage() {
  const { pid } = useParams({ from: '/p/$pid/knowledge' })
  const project = useProject(pid)
  const knowledge = useKnowledge(pid)
  const [writing, setWriting] = useState(false)
  return (
    <div className="min-h-svh pb-10">
      <PageHeader
        back
        title="项目知识"
        subtitle={project.data?.name}
        actions={
          <Button variant="ghost" size="touch" onClick={() => setWriting(true)}>
            <Plus />
            写一条
          </Button>
        }
      />
      <QueryView
        query={knowledge}
        isEmpty={(k) => !k || (k.docs.length === 0 && k.proposals.length === 0)}
        loading={<div className="space-y-3 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full rounded-xl" />)}</div>}
        empty={
          <EmptyState
            icon={<BookOpen className="size-5" />}
            title="还没有项目知识"
            detail="在仓库的 .cadora/ 下写 direction.md、rules/、specs/、design/，空间同步后会出现在这里；也可以直接在这里写一条"
            action={<Button size="touch" onClick={() => setWriting(true)}>写一条规则</Button>}
          />
        }
      >
        {(k) => <KnowledgeBody k={k!} />}
      </QueryView>
      <div className="mx-auto max-w-2xl px-3 pb-4 lg:px-6">
        <Memories projectId={pid} />
      </div>
      <WriteSheet projectId={pid} open={writing} onOpenChange={setWriting} />
    </div>
  )
}

function KnowledgeBody({ k }: { k: KnowledgeView }) {
  const open = k.proposals.filter((p) => p.state === 'open')
  const handled = k.proposals.filter((p) => p.state !== 'open').slice(0, 6)
  return (
    <div className="mx-auto max-w-2xl space-y-6 px-3 py-4 lg:px-6">
      {open.length > 0 && (
        <Section title={`等你批准 · ${open.length}`}>
          <ul className="space-y-2.5">
            {open.map((p) => (
              <li key={p.id}>
                <ProposalCard p={p} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {groups.map((g) => {
        const docs = k.docs.filter((d) => d.group === g.key)
        if (docs.length === 0 && g.key !== 'direction') return null
        const Icon = g.icon
        return (
          <Section
            key={g.key}
            title={
              <span className="flex items-center gap-1.5">
                <Icon className="size-4" />
                {g.title}
                {docs.length > 1 && <span className="tabular-nums">· {docs.length}</span>}
              </span>
            }
          >
            <p className="-mt-1 px-1 text-xs text-muted-foreground">{g.hint}</p>
            {docs.length === 0 ? (
              <div className="rounded-xl border border-dashed p-4 text-[13px] text-muted-foreground">
                还没有写方向。没有方向时 PM 只能按你每次说的话拆任务；写清目标、近期重点和不做的事，它会据此判断优先级。
              </div>
            ) : (
              <ul className="space-y-2">
                {docs.map((d) => (
                  <li key={d.id}>
                    <DocCard doc={d} defaultOpen={g.key === 'direction'} />
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )
      })}

      {k.issues.length > 0 && (
        <Section title="有问题的文件">
          <ul className="space-y-1.5 rounded-xl border bg-card p-3 text-[13px]">
            {k.issues.map((i) => (
              <li key={i.path + i.code}>
                <span className="font-mono text-xs">{i.path}</span>：{i.message}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {handled.length > 0 && (
        <Section title="最近的提案">
          <ul className="space-y-1 rounded-xl border bg-card p-1">
            {handled.map((p) => (
              <li key={p.id} className="flex min-h-12 items-center gap-2 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px]">{p.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {sourceName[p.source]}提议的{p.kind}{p.taskId ? ` · ${p.taskId}` : ''}
                  </p>
                </div>
                <Pill tone={p.state === 'approved' ? 'success' : 'neutral'}>{p.state === 'approved' ? '已批准' : '没采用'}</Pill>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <p className="px-1 text-xs text-muted-foreground">
        {k.sha ? (
          <>
            来自仓库的 .cadora/（{k.sha.slice(0, 7)}），<TimeAgo at={k.at} />同步。改动都走提案：批准后由团队提交并合并。
          </>
        ) : (
          '还没有空间同步过这个项目的仓库。'
        )}
      </p>
    </div>
  )
}

function DocCard({ doc, defaultOpen }: { doc: KnowledgeDoc; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen)
  const id = `doc-${doc.id.replace(/[^a-z0-9-]/gi, '-')}`
  return (
    <article className="rounded-xl border bg-card">
      <button aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className={cn(
        'flex min-h-14 w-full items-start gap-3 p-3 text-left',
        doc.group === 'rule' && 'group/rule rounded-[inherit] hover:bg-sidebar-accent/60',
      )}>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="text-[15px] font-medium">{doc.title}</p>
          {!open && doc.summary && <p className="line-clamp-2 text-[13px] text-muted-foreground">{doc.summary}</p>}
          {doc.paths.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-1">
              {doc.paths.map((p) => (
                <span key={p} className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{p}</span>
              ))}
            </div>
          )}
        </div>
        <ChevronDown className={cn('mt-0.5 size-5 shrink-0 text-muted-foreground transition-transform ease-out motion-safe:group-hover/rule:translate-x-[3px]', open && 'rotate-180')} />
      </button>
      {open && (
        <div id={id} className="space-y-2 px-3 pb-3">
          <Markdown text={doc.body.replace(/^#\s+.*\n*/, '')} />
          <p className="font-mono text-[11px] text-muted-foreground">{doc.path}</p>
        </div>
      )}
    </article>
  )
}

function ProposalCard({ p }: { p: Proposal }) {
  const review = useReviewProposal()
  const [expanded, setExpanded] = useState(false)
  const body = p.content.trim()
  const long = body.length > 220
  const act = (verdict: 'approve' | 'reject') =>
    review.mutate(
      { id: p.id, verdict },
      { onSuccess: () => toast.success(verdict === 'approve' ? '已批准，团队会提交到仓库' : '这条不写了'), onError: (e) => toast.error(e.message) },
    )
  return (
    <article className="overflow-hidden rounded-xl border bg-card">
      <div className="space-y-2 p-3">
        <div className="flex items-center gap-2">
          <Pill tone="warning">{sourceName[p.source]}提议的{p.kind}</Pill>
          <span className="flex-1" />
          <TimeAgo at={p.created} />
        </div>
        <p className="text-[15px] font-medium">{p.title}</p>
        {p.reason && <p className="text-[13px] text-muted-foreground">{p.reason}</p>}
        <div className={cn('relative rounded-lg bg-muted/60 p-3', !expanded && long && 'max-h-40 overflow-hidden')}>
          <Markdown text={body.replace(/^#\s+.*\n*/, '')} />
          <p className="pt-2 font-mono text-[11px] text-muted-foreground">{p.path}</p>
          {!expanded && long && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-muted to-transparent" />}
        </div>
        {long && (
          <button onClick={() => setExpanded(!expanded)} className="min-h-11 text-[13px] font-medium text-primary">
            {expanded ? '收起' : '展开全文'}
          </button>
        )}
      </div>
      <div className="flex gap-2 px-2 pb-2">
        <Button variant="outline" size="touch" className="flex-1" disabled={review.isPending} onClick={() => act('reject')}>
          不要
        </Button>
        <Button size="touch" className="flex-1" disabled={review.isPending} onClick={() => act('approve')}>
          写入
        </Button>
      </div>
    </article>
  )
}

/** A small markdown subset: headings, lists, paragraphs, inline code and bold. Knowledge files are short. */
function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let list: string[] = []
  const flush = () => {
    if (list.length) {
      blocks.push(
        <ul key={blocks.length} className="list-disc space-y-1 pl-5">
          {list.map((l, i) => <li key={i}>{inline(l)}</li>)}
        </ul>,
      )
      list = []
    }
  }
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    const item = line.match(/^\s*[-*]\s+(.*)$/)
    if (item) {
      list.push(item[1])
      continue
    }
    flush()
    if (!line.trim()) continue
    const h = line.match(/^#{1,6}\s+(.*)$/)
    if (h) blocks.push(<p key={blocks.length} className="pt-1 font-semibold">{inline(h[1])}</p>)
    else blocks.push(<p key={blocks.length}>{inline(line)}</p>)
  }
  flush()
  return <div className="space-y-2 text-[14px] leading-relaxed">{blocks}</div>
}

function inline(s: string): ReactNode[] {
  return s.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 1) return <code key={i} className="rounded bg-muted px-1 font-mono text-[12px]">{part.slice(1, -1)}</code>
    if (part.startsWith('**') && part.endsWith('**') && part.length > 3) return <strong key={i}>{part.slice(2, -2)}</strong>
    return part
  })
}

const writeKinds: { value: Exclude<KnowledgeGroup, 'direction'> | 'direction'; label: string; dir: string }[] = [
  { value: 'rule', label: '规则', dir: 'rules' },
  { value: 'spec', label: '规范', dir: 'specs' },
  { value: 'design', label: '设计', dir: 'design' },
  { value: 'decision', label: '决策', dir: 'decisions' },
  { value: 'direction', label: '方向', dir: '' },
]

function WriteSheet({ projectId, open, onOpenChange }: { projectId: string; open: boolean; onOpenChange: (v: boolean) => void }) {
  const write = useWriteKnowledge(projectId)
  const [kind, setKind] = useState<KnowledgeGroup>('rule')
  const [name, setName] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const slugOk = kind === 'direction' || /^[a-z0-9][a-z0-9-]{1,40}$/.test(name)
  const path = (() => {
    if (kind === 'direction') return 'direction.md'
    const dir = writeKinds.find((k) => k.value === kind)!.dir
    const day = new Date().toISOString().slice(0, 10)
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
            <SheetTitle className="text-[17px] font-semibold">写一条项目知识</SheetTitle>
            <SheetDescription className="text-[13px]">你写的直接生效：团队会提交到仓库的 .cadora/{path}</SheetDescription>
          </div>
          <div className="overflow-x-auto">
            <Segmented label="类型" value={kind} onChange={setKind} options={writeKinds.map((k) => ({ value: k.value, label: k.label }))} />
          </div>
          {kind !== 'direction' && (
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
      <p className="-mt-1 px-1 text-xs text-muted-foreground">{t('memory.hint')}</p>
      {list.length === 0 ? (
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
