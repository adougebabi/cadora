import { useId, useState } from 'react'
import { CircleCheck, CircleX, GitCommitHorizontal, RotateCcw, Timer } from 'lucide-react'
import { Pill } from '@/components/common'
import { Button } from '@/components/ui/button'
import { useProjects } from '@/lib/queries'
import { commitHref } from '@/lib/repo-links'
import { failedItems, formatElapsed } from '@/lib/acceptance'
import type { AcceptanceItem, AcceptanceResult, Bot, ResultCardMessage } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ChatCard, ChatCardActions, ChatCardBody, ChatCardInset, ChatCardMeta, ChatCardText, ChatCardTitle, TaskRef } from './card'
import { MentionChip, RepoLink, useFreshReferences } from './references'

// T-328: a verification result card drawn from the structured result (body.acceptanceResult): one row per
// check with its number, what it checks, passed or not and why not; the rework round and the bot it went
// back to; the merge commit once it landed. Cards without a usable result never get here (ResultCard keeps
// the one-line headline for them).

/** Rows shown before "show all": failed checks always show, passed ones fold beyond this. */
const FOLD_AT = 6

function ItemRow({ item }: { item: AcceptanceItem }) {
  const baseline = !item.passed && item.status === 'baseline_fail'
  const Icon = item.passed ? CircleCheck : CircleX
  return (
    <li className="flex items-start gap-2 py-1.5">
      <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', item.passed ? 'text-success' : baseline ? 'text-muted-foreground' : 'text-destructive')} />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className="text-[13px] leading-5">
          <span className="me-1 text-muted-foreground tabular-nums">{item.no}.</span>
          {item.description}
          <span className="sr-only">{item.passed ? '，通过' : '，未通过'}</span>
        </p>
        {!item.passed && item.reason && <p className={cn('text-xs leading-5', baseline ? 'text-muted-foreground' : 'text-destructive')}>{item.reason}</p>}
      </div>
    </li>
  )
}

export function StructuredAcceptanceCard({ m, result, lookup, onTaskClick }: {
  m: ResultCardMessage
  result: AcceptanceResult
  lookup?: (id: string) => Bot | undefined
  onTaskClick?: (id: string) => void
}) {
  const listId = useId()
  const [all, setAll] = useState(false)
  const fresh = useFreshReferences(m.conversationId?.split(':')[1])
  const repo = useProjects().data?.find(p => p.id === m.conversationId?.split(':')[1])?.repo
  const items = result.items ?? []
  const failed = failedItems(result)
  const passed = result.state === 'passed' || (result.state !== 'failed' && m.outcome === 'pass')
  // Failed checks first in view when folding, but numbers stay as the space ran them.
  const shown = all || items.length <= FOLD_AT ? items : items.filter((it, i) => !it.passed || i < FOLD_AT - failed.length)
  const hidden = items.length - shown.length
  const bot = result.botId ? lookup?.(result.botId) : undefined
  const elapsed = formatElapsed(result.elapsedSec)
  const status = passed
    ? `全部通过 (${items.length - failed.length}/${items.length})`
    : `${failed.length}/${items.length} 项未通过`
  return (
    <ChatCard>
      <ChatCardText>
        <ChatCardMeta>
          <TaskRef id={m.taskId} onClick={onTaskClick} />
          <Pill tone={passed ? 'success' : 'destructive'} className="rounded-full tabular-nums">{status}</Pill>
        </ChatCardMeta>
        <ChatCardTitle>{m.headline || result.summary}</ChatCardTitle>
        {m.detail && (m.conversationId?.startsWith('group:') ? <ChatCardBody detail={m.detail} /> : <ChatCardBody>{m.detail}</ChatCardBody>)}
      </ChatCardText>
      <ChatCardInset>
        <ol id={listId} aria-label="检查项" className="divide-y divide-border/60 rounded-lg bg-muted/50 px-3">
          {shown.map(item => <ItemRow key={`${item.no}-${item.id}`} item={item} />)}
        </ol>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
          {!passed && !!result.reworkCount && (
            <span className="inline-flex flex-wrap items-center gap-1">
              <RotateCcw className="size-3.5 shrink-0" aria-hidden />
              <span>第 {result.reworkCount} 次打回</span>
              {result.escalated
                ? <span>· 已到上限，等你决定</span>
                : (bot || result.botName) && <><span>· 退回给</span>{bot ? <MentionChip bot={bot} onOpenChange={fresh} /> : <span className="font-medium text-foreground">{result.botName}</span>}</>}
            </span>
          )}
          {result.mergeSha && (
            <span className="inline-flex items-center gap-1" title={result.mergeSha}>
              <GitCommitHorizontal className="size-3.5 shrink-0" aria-hidden />
              已合并到 {result.targetBranch || '目标分支'}
              <RepoLink href={commitHref(repo, result.mergeSha)} label={`commit ${result.mergeSha.slice(0, 7)}`}>{result.mergeSha.slice(0, 7)}</RepoLink>
            </span>
          )}
          {elapsed && (
            <span className="inline-flex items-center gap-1">
              <Timer className="size-3.5 shrink-0" aria-hidden />
              用时 {elapsed}
            </span>
          )}
        </div>
        {hidden > 0 || (all && items.length > FOLD_AT) ? (
          <ChatCardActions>
            <Button variant="outline" size="touch" className="px-2.5 text-[13px]" aria-controls={listId} aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? '收起通过项' : `展开全部 ${items.length} 项`}
            </Button>
          </ChatCardActions>
        ) : null}
      </ChatCardInset>
    </ChatCard>
  )
}
