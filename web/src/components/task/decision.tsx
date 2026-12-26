// Task detail around the decision he has to make (docs/task-detail-content.md): a status box that says
// whether the evidence holds, criteria grouped by what proves them, before/after screenshots, his earlier
// send-backs, and a send-back with every note at once.
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { AlertTriangle, Check, ChevronDown, CircleCheck, Plus, Trash2 } from 'lucide-react'
import { Action, Badge, Chip, Control, Field, FormOverlay } from '@/components/patterns'
import { Chip as ChipGroup } from '@/components/ui/chip'
import { Combobox } from '@/components/ui/combobox'
import { InlineMarkdown } from '@/components/chat/markdown'
import { TimeAgo } from '@/components/common'
import { api } from '@/lib/backend'
import { useReject, useRejectWithPMReview, useRejections } from '@/lib/queries'
import { hasValue } from '@/lib/task-detail'
import { cn } from '@/lib/utils'
import type { Criterion, PrototypeInfo, RejectCategory, RejectNote, Task, Verification } from '@/lib/types'
import { categoryName, criterionProof, rejectCategories, unproven } from '@/lib/criteria'

/**
 * The status box of a task waiting for him: green only when every criterion was proved by a check, amber
 * when some rest on AI judgement or nothing, with what merging or sending back leads to.
 */
export function DecisionBox({ task, dependents, botName }: { task: Task; dependents: Task[]; botName?: string }) {
  const criteria = (task.criteria ?? []).filter(c => hasValue(c.text))
  const open = unproven(criteria)
  const failed = open.filter(c => criterionProof(c) === 'fail').length
  const prototype = task.state === 'awaiting_approval' && task.kind !== 'plan'
  const plan = task.kind === 'plan'
  const after = dependents.length ? `${dependents.length === 1 ? dependents[0].id : `${dependents[0].id} 等 ${dependents.length} 个任务`}会开始` : ''
  const round = (task.reworkCount ?? 0) + 2
  const back = `${prototype ? '提修改意见' : '打回'}则回到 ${botName ?? '原来的 bot'} 做第 ${round} 轮`
  let headline: string
  if (plan) headline = '技术方案等你确认'
  else if (prototype) headline = '原型等你确认'
  else if (failed) headline = `有 ${failed} 条验收标准没通过，等你决定`
  else if (open.length) headline = `检查没发现问题，但有 ${open.length} 条没有机器证明，需要你确认`
  else headline = '验收全部通过，每条都有机器检查，等你合并'
  const warn = !plan && !prototype && open.length > 0
  const then = [prototype ? (after ? `确认后 ${after}` : '') : (after ? `合并后 ${after}` : ''), back].filter(Boolean).join('；')
  return (
    <div data-decision-box className={cn('flex gap-2.5 rounded-xl border p-3.5', warn ? 'border-warning/40 bg-warning/10' : 'border-success/30 bg-success/10')}>
      {warn ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-ink" /> : <CircleCheck className="mt-0.5 size-4 shrink-0 text-success-ink" />}
      <div className="min-w-0 space-y-1">
        <p className="font-semibold">{headline}</p>
        {then && <p className="text-[13px] text-muted-foreground">{then}</p>}
      </div>
    </div>
  )
}

const proofBadge = {
  fail: <Badge tone="destructive">没通过</Badge>,
  ai: <Badge tone="warning">仅 AI 判断</Badge>,
  none: <Badge tone="warning">未验证</Badge>,
  check: null,
}

/** Screenshots the verify bot or a check took for a criterion ("C2 证据"). */
function shotsFor(id: string, verification?: Verification) {
  return verification?.screenshots.filter(s => s.artifactId && s.name.startsWith(id + ' ')) ?? []
}

function CriterionRow({ c, verification }: { c: Criterion; verification?: Verification }) {
  const p = criterionProof(c)
  const shot = shotsFor(c.id, verification)[0]
  return (
    <li data-criterion={c.id} data-proof={p} className={cn('flex items-start gap-2.5 px-3 py-2.5', p === 'fail' && 'bg-destructive/5', (p === 'ai' || p === 'none') && 'bg-warning/5')}>
      <strong className="w-9 shrink-0 font-semibold tabular-nums">{c.id}</strong>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {c.source === 'rejection' && <span className="text-xs text-warning-ink">上次打回新增</span>}
          <span className="min-w-0"><InlineMarkdown text={c.source === 'rejection' ? c.text.replace(/^（第 \d+ 次打回·[^）]*）/, '') : c.text} /></span>
        </div>
        {(c.keep || shot) && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {c.keep && <span>{p === 'check' ? '已留回归测试' : '需要留回归测试'}{c.guard ? '（守护型）' : ''}</span>}
            {shot && <a href={api.artifactUrl(shot.artifactId!)} target="_blank" rel="noreferrer" className="text-primary-ink underline-offset-2 hover:underline">看图</a>}
          </div>
        )}
      </div>
      <span className="shrink-0">{proofBadge[p]}</span>
    </li>
  )
}

/**
 * Acceptance criteria by what proves them: the failed, AI-only and unproven ones first and open, the ones
 * a check proved folded into one line.
 */
export function CriteriaGroups({ criteria, verification, folded }: { criteria: Criterion[]; verification?: Verification; folded?: boolean }) {
  const [showAll, setShowAll] = useState(false)
  const list = criteria.map((c, i) => hasValue(c.id) ? c : { ...c, id: `C${i + 1}` }).filter(c => hasValue(c.text))
  if (!list.length) return null
  const order = { fail: 0, ai: 1, none: 2, check: 3 }
  const sorted = [...list].sort((a, b) => order[criterionProof(a)] - order[criterionProof(b)])
  const open = sorted.filter(c => criterionProof(c) !== 'check')
  const checked = sorted.filter(c => criterionProof(c) === 'check')
  const kept = checked.filter(c => c.keep).length
  if (folded) {
    // Not verified yet (or stuck before it): nothing to judge, so the list stays folded without warnings.
    return (
      <details className="rounded-xl border bg-card">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2.5 font-medium">验收标准（{list.length} 条）<ChevronDown className="ml-auto size-4" /></summary>
        <ul className="divide-y border-t">
          {list.map(c => (
            <li key={c.id} className="flex items-start gap-2.5 px-3 py-2.5">
              <strong className="w-9 shrink-0 font-semibold tabular-nums">{c.id}</strong>
              <span className="min-w-0 flex-1"><InlineMarkdown text={c.text} /></span>
            </li>
          ))}
        </ul>
      </details>
    )
  }
  return (
    <section aria-label="验收标准" className="space-y-2">
      <h2 className="text-base font-semibold">验收标准</h2>
      <div className="overflow-hidden rounded-xl border bg-card">
        {open.length > 0 && (
          <p className="flex items-center gap-1.5 border-b bg-warning/10 px-3 py-2 text-[13px] text-warning-ink">
            <AlertTriangle className="size-3.5" />以下 {open.length} 条没有机器保证
          </p>
        )}
        <ul className="divide-y">
          {open.map(c => <CriterionRow key={c.id} c={c} verification={verification} />)}
          {checked.length > 0 && (showAll
            ? checked.map(c => <CriterionRow key={c.id} c={c} verification={verification} />)
            : (
              <li>
                <button type="button" onClick={() => setShowAll(true)} className="flex w-full items-center gap-1.5 px-3 py-2.5 text-left text-[13px] text-success-ink hover:bg-accent">
                  <Check className="size-4" />
                  {open.length ? '另外 ' : ''}{checked.length} 条已通过机器检查{kept ? `（含 ${kept} 条已留回归测试）` : ''}
                  <ChevronDown className="ml-auto size-4" />
                </button>
              </li>
            ))}
        </ul>
      </div>
    </section>
  )
}

type Shot = { name: string; viewport: number; artifactId?: string }

/** Pairs "页面 · 改动前" with "页面 · 改动后" at one width; other shots stand alone. */
function pairShots(shots: Shot[]) {
  const groups = new Map<string, { before?: Shot; after?: Shot; single?: Shot }>()
  for (const s of shots) {
    const m = /^(.*) · (改动前|改动后)$/.exec(s.name)
    const key = m ? m[1] : s.name
    const g = groups.get(key) ?? {}
    if (!m) g.single = s
    else if (m[2] === '改动前') g.before = s
    else g.after = s
    groups.set(key, g)
  }
  return [...groups.entries()]
}

/** Screenshots of the change by width, before and after side by side. */
export function ShotCompare({ verification }: { verification: Verification }) {
  const shots = verification.screenshots.filter(s => s.artifactId && !/ 证据$/.test(s.name))
  const widths = [...new Set(shots.map(s => s.viewport).filter(Boolean))].sort((a, b) => a - b)
  const [width, setWidth] = useState<string>(String(widths.at(-1) ?? ''))
  const current = widths.includes(Number(width)) ? Number(width) : widths.at(-1)
  const pairs = pairShots(shots.filter(s => !current || s.viewport === current))
  if (!shots.length) return null
  const img = (s: Shot, label: string) => (
    <a href={api.artifactUrl(s.artifactId!)} target="_blank" rel="noreferrer" className="block min-w-0 space-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <img src={api.artifactUrl(s.artifactId!)} alt={`${s.name} · ${s.viewport}px`} loading="lazy"
        className={cn('w-full rounded-lg border bg-muted object-cover object-top', s.viewport > 600 ? 'aspect-video object-left-top' : 'aspect-[9/16]')} />
    </a>
  )
  return (
    <section aria-label="改动截图" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">改动截图</h2>
        {widths.length > 1 && (
          <ChipGroup label="截图宽度" value={String(current)} onChange={setWidth}
            items={widths.map(w => ({ value: String(w), label: String(w) }))} />
        )}
      </div>
      <div className="space-y-3">
        {pairs.map(([name, g]) => (
          <div key={name} className="space-y-1.5">
            {pairs.length > 1 && <p className="text-[13px] font-medium">{name}</p>}
            {g.before && g.after
              ? <div className="grid grid-cols-2 gap-2">{img(g.before, '改动前')}{img(g.after, '改动后')}</div>
              : img((g.after ?? g.before ?? g.single)!, g.after ? '改动后' : g.before ? '改动前' : `${current}px`)}
          </div>
        ))}
      </div>
    </section>
  )
}

/** His earlier send-backs, each note with the criterion it became and how that criterion stands now. */
export function RejectionHistory({ task }: { task: Task }) {
  const q = useRejections(task.id)
  const rounds = q.data ?? []
  if (!rounds.length) return null
  const status = (id: string) => {
    const c = task.criteria?.find(c => c.id === id)
    if (!c) return ''
    const p = criterionProof(c)
    return p === 'check' ? '已通过（机器检查）' : p === 'ai' ? '仅 AI 判断' : p === 'fail' ? '没通过' : '待验证'
  }
  return (
    <section aria-label="打回记录" className="space-y-2">
      <h2 className="text-base font-semibold">打回记录（{rounds.length} 次）</h2>
      <ol className="space-y-2">
        {rounds.slice().reverse().map(r => (
          <li key={r.round} className="space-y-1.5 rounded-xl border bg-card p-3 text-[13px]">
            <p className="text-muted-foreground">第 {r.round} 次 · {r.by === 'pm' ? '由 PM 打回' : '由你打回'} · <TimeAgo at={r.at} /> · {r.notes.length} 条意见</p>
            <ul className="space-y-1">
              {r.notes.map(n => (
                <li key={n.no} className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="text-muted-foreground">{n.no}.【{categoryName[n.category] ?? '其他'}】</span>
                  <span className="min-w-0">{n.text}</span>
                  {n.criterion && <span className="text-muted-foreground">→ {n.criterion}：{status(n.criterion) || '—'}</span>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  )
}

type Draft = { category: RejectCategory; text: string; criterion: string }

/**
 * Send back with every point at once: each note has a kind and may point at a criterion; the next round
 * answers each, and the ones not about a criterion become criteria of their own.
 */
export function RejectDialog({ task, open, onOpenChange, prototype }: { task: Task; open: boolean; onOpenChange: (open: boolean) => void; prototype?: boolean }) {
  const reject = useReject()
  const [notes, setNotes] = useState<Draft[]>([{ category: 'visual', text: '', criterion: '' }])
  const criteria = (task.criteria ?? []).filter(c => hasValue(c.text))
  const ready = notes.filter(n => n.text.trim())
  const set = (i: number, patch: Partial<Draft>) => setNotes(list => list.map((n, j) => j === i ? { ...n, ...patch } : n))
  const send = () => {
    const payload: RejectNote[] = ready.map(n => ({
      category: n.category, text: n.text.trim(),
      ...(n.criterion ? { anchor: { kind: 'criterion' as const, ref: n.criterion } } : {}),
    }))
    reject.mutate({ taskId: task.id, notes: payload }, {
      onSuccess: () => {
        toast.success(`${task.id} 已打回（${payload.length} 条意见）`)
        setNotes([{ category: 'visual', text: '', criterion: '' }])
        onOpenChange(false)
      },
      onError: e => toast.error(e.message),
    })
  }
  return (
    <FormOverlay
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={`${prototype ? '提修改意见' : '打回修改'} · ${task.id}`}
      description="一次写全，下一轮会逐条处理并逐条回应。不指向验收标准的意见会变成新的验收标准，下次验收逐条核对。"
    >
      <form className="grid gap-4" onSubmit={e => { e.preventDefault(); if (ready.length) send() }}>
        {notes.map((n, i) => (
          <fieldset key={i} data-reject-note className="grid gap-2 rounded-xl border p-3">
            <div className="flex items-center justify-between">
              <legend className="text-xs font-medium">第 {i + 1} 条</legend>
              {notes.length > 1 && <Action size="compact" variant="ghost" iconOnly className="ms-auto text-(--ui-danger-text)" aria-label={`删除第 ${i + 1} 条`} onClick={() => setNotes(list => list.filter((_, j) => j !== i))}><Trash2 /></Action>}
            </div>
            <div role="group" aria-label="问题类型" className="flex flex-wrap gap-1.5">
              {rejectCategories.map(c => <Chip key={c.value} pressed={n.category === c.value} onPressedChange={() => set(i, { category: c.value })}>{c.label}</Chip>)}
            </div>
            <Field id={`reject-note-${i}`} label="哪里不对、改成什么">
              <Control kind="textarea" value={n.text} rows={2} onChange={e => set(i, { text: e.target.value })} placeholder="比如：375px 下插图压住了登记按钮，按钮要始终可点" />
            </Field>
            {criteria.length > 0 && (
              <Field id={`reject-criterion-${i}`} label="针对哪条验收标准（选填）">
                <Combobox
                  id={`reject-criterion-${i}`}
                  value={n.criterion}
                  onChange={criterion => set(i, { criterion })}
                  options={[
                    { value: '', label: '不针对某一条' },
                    ...criteria.map(c => ({ value: c.id, label: `${c.id} ${c.text.slice(0, 40)}`, keywords: c.text })),
                  ]}
                />
              </Field>
            )}
          </fieldset>
        ))}
        <Action size="responsive" onClick={() => setNotes(list => [...list, { category: 'visual', text: '', criterion: '' }])} disabled={notes.length >= 20}><Plus />再加一条</Action>
        <Action variant="primary" type="submit" busy={reject.isPending} disabled={!ready.length}>
          {prototype ? '提修改意见' : '打回'}（{ready.length} 条）
        </Action>
      </form>
    </FormOverlay>
  )
}

/** While a bot works on the task, what he adds reaches this run (Claude Code) or the next one. */
export function SteerDialog({ task, botId, botName, open, onOpenChange }: { task: Task; botId: string; botName: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    setBusy(true)
    try {
      await api.send('group:' + task.projectId, text.trim(), botId)
      toast.success(`已交给 @${botName}，群聊里会说明这一轮能不能看到`)
      setText('')
      onOpenChange(false)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <FormOverlay
      open={open}
      onOpenChange={onOpenChange}
      title={`插话给 @${botName} · ${task.id}`}
      description="它正在干活。用 Claude Code 的 bot 这一轮就会看到；其他引擎下一轮带上。只用来补充，不要改方向"
      footer={
        <>
          <Action variant="secondary" size="responsive" disabled={busy} onClick={() => onOpenChange(false)}>取消</Action>
          <Action variant="primary" size="responsive" type="submit" form={`steer-${task.id}`} busy={busy} disabled={!text.trim()}>发送</Action>
        </>
      }
    >
      <form id={`steer-${task.id}`} className="grid gap-3" onSubmit={e => { e.preventDefault(); if (text.trim()) send() }}>
        <Field id="steer-text" label="补充什么">
          <Control kind="textarea" rows={3} value={text} onChange={e => setText(e.target.value)} placeholder="比如：按钮也改成灰色" />
        </Field>
      </form>
    </FormOverlay>
  )
}

/** Link to a task, for "等 T-532" and the like. */
export function TaskRef({ pid, id }: { pid: string; id: string }) {
  return <Link to="/p/$pid/task/$tid" params={{ pid, tid: id }} className="text-primary-ink underline-offset-2 hover:underline">{id}</Link>
}

/**
 * What PM made of the prototype waiting for him (review_prototype): its one-line view, the notes behind
 * it, and "按 PM 意见打回", which sends those notes back as PM's without another model call.
 */
export function PMReviewCard({ task, review }: { task: Task; review: NonNullable<PrototypeInfo['pmReview']> }) {
  const send = useRejectWithPMReview()
  const [open, setOpen] = useState(false)
  const back = review.verdict === 'back' && (review.notes?.length ?? 0) > 0
  return (
    <section aria-label="PM 的看法" data-pm-review className={cn('space-y-2 rounded-xl border p-3.5', back ? 'border-warning/40 bg-warning/10' : 'border-success/30 bg-success/10')}>
      <p><span className="font-semibold">PM 的看法：</span>{review.summary}</p>
      <div className="flex flex-wrap items-center gap-2">
        {back && (
          <button type="button" onClick={() => setOpen(o => !o)} className="inline-flex items-center gap-1 text-[13px] text-primary-ink">
            <ChevronDown className={cn('size-4 transition-transform', !open && '-rotate-90')} />{open ? '收起' : '展开'} {review.notes!.length} 条意见
          </button>
        )}
        <span className="text-xs text-muted-foreground"><TimeAgo at={review.at} /></span>
        {back && (
          <Action size="compact" className="ml-auto" busy={send.isPending}
            onClick={() => send.mutate(task.id, { onSuccess: () => toast.success(`已按 PM 的 ${review.notes!.length} 条意见打回`), onError: e => toast.error(e.message) })}>
            按 PM 意见打回
          </Action>
        )}
      </div>
      {open && back && (
        <ol className="list-decimal space-y-1 pl-5 text-[13px]">
          {review.notes!.map((n, i) => <li key={i}><span className="text-muted-foreground">【{categoryName[n.category] ?? '其他'}】</span>{n.text}</li>)}
        </ol>
      )}
    </section>
  )
}
