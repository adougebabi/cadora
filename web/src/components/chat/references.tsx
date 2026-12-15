import { Link } from '@tanstack/react-router'
import { useCallback, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { roleIndex, roles } from '../bot/avatar-presets'
import { MemberAvatar } from '../bot/avatar'
import { useQueryClient } from '@tanstack/react-query'
import { cn } from '@/lib/utils'
import { overviewKey } from '@/lib/overview'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useUi } from '@/store/ui'
import type { Bot, Task } from '@/lib/types'
import { TaskChip } from './thinking'
import { commitHref, MAY_REFERENCE, pullHref } from '@/lib/repo-links'

// References inside message text (T-105, ui-spec C-22): @bot, task ids, commit short shas and PR numbers.
// Plain text segments are split here; code spans and links never reach this (see markdown.tsx renderInline).

/** Transparent ::after that grows the target to at least 44×44 without moving the text (U-39). */
const hit = 'relative after:absolute after:top-1/2 after:left-1/2 after:h-11 after:w-full after:min-w-11 after:-translate-x-1/2 after:-translate-y-1/2'

/**
 * Refetches the data a reference tooltip shows when it opens, so its state is the latest and never a value kept
 * from an earlier render (T-105 C4). Data loaded in the last second counts as fresh, to avoid a burst while the
 * pointer moves across several chips.
 */
export function useFreshReferences(projectId?: string) {
  const qc = useQueryClient()
  return useCallback((open: boolean) => {
    if (!open) return
    const keys = [['bots'], ...(projectId ? [overviewKey(projectId), ['tasks', projectId]] : [])] as const
    for (const queryKey of keys) {
      const state = qc.getQueryState(queryKey)
      if (state && state.fetchStatus === 'idle' && Date.now() - state.dataUpdatedAt > 1_000) {
        void qc.invalidateQueries({ queryKey, exact: true, refetchType: 'active' })
      }
    }
  }, [qc, projectId])
}

/** Present tense of a bot's state for tooltips: its current activity line, else the status word. */
export function botStateText(bot: Bot, t: (key: string) => string) {
  const status = t(`botStatus.${bot.status}`)
  return bot.activity && bot.activity !== status ? `${status} · ${bot.activity}` : status
}

/** Role icon in front of a bot's name (ui-design-language 一.3). */

/**
 * White bot capsule (inline pill spec, 16–18px avatars): 22px high, white with a 1px slate-200/80 border, 3px start
 * padding so the 16px round avatar sits concentric with the pill end (U-05). Used in text, in bubbles and on cards,
 * so a bot looks the same wherever it is referenced.
 */
const botCapsule = 'inline-flex h-[22px] min-w-0 max-w-full items-center gap-1 rounded-full border border-slate-200/80 bg-white ps-[3px] pe-2 align-middle leading-none font-medium whitespace-nowrap outline-none transition-colors hover:border-slate-300 focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-border dark:bg-card dark:hover:border-ring/60'
/** Name colour by role, in roleIndex order (PM, 开发, 验收, 设计, 运维): 700 on white, 300 on dark cards (≥ 4.5:1). */
const roleText = [
  'text-violet-700 dark:text-violet-300',
  'text-blue-700 dark:text-blue-300',
  'text-emerald-700 dark:text-emerald-300',
  'text-pink-700 dark:text-pink-300',
  'text-amber-800 dark:text-amber-300',
]

/** Light inline capsule for the "you" mention; same shape as TaskChip. */
export const mentionCapsule =
  'mx-0.5 inline-flex h-[1.4em] max-w-full translate-y-[-1px] items-center gap-1 rounded-md bg-muted px-1.5 align-middle text-[0.8125em] leading-none font-medium whitespace-nowrap text-foreground'

/**
 * `@bot` in text (C-09 tooltip, U-39 target): a light capsule with the avatar and the name, never the raw `@`
 * (ui-design-language 一.3). Tap opens the bot's detail sheet, hover or focus shows its name and current state.
 * Long names truncate inside the capsule; the full name stays in the label and tooltip.
 */
export function MentionChip({ bot, bubble, pill, compact, completed, onOpenChange }: { bubble?: boolean; completed?: boolean; bot: Bot; compact?: boolean; own?: boolean; pill?: boolean; onOpenChange?: (open: boolean) => void }) {
  const { t } = useTranslation()
  const openBot = useUi(s => s.openBot)
  const state = botStateText(bot, t)
  if (pill) return <BotPill completed={completed} bot={bot} state={state} onOpen={() => openBot(bot.id)} onOpenChange={onOpenChange} />
  return (
    <Tooltip onOpenChange={onOpenChange}>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-mention={bot.id}
            data-compact-mention={compact || undefined}
            data-inline-ref
            data-bubble-ref={bubble || undefined}
            aria-label={`${bot.name} · ${state}`}
            onClick={() => openBot(bot.id)}
            className={cn(hit, botCapsule, roleText[roleIndex(bot)], 'mx-0.5 translate-y-[-1px] text-[0.8125em]', compact && 'max-sm:mx-px max-sm:gap-0.5 max-sm:pe-1.5 max-sm:text-[11px]')}
          />
        }
      >
        <MemberAvatar bot={bot} completed={completed} size={16} />
        <span className="truncate">{compact ? roles[roleIndex(bot)] : bot.name}</span>
      </TooltipTrigger>
      <TooltipContent>
        <span className="font-medium">{bot.name}</span> · {state}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * The same bot reference as a chip, for cards (T-191 C6): no raw `@`, the shape and tooltip of TaskChip,
 * an avatar reflecting the current state; tap opens the bot's detail sheet.
 */
function BotPill({ bot, state, completed, onOpen, onOpenChange }: { completed?: boolean; bot: Bot; state: string; onOpen: () => void; onOpenChange?: (open: boolean) => void }) {
  const name = bot.deleted ? `${bot.name}（已删除）` : bot.name
  return (
    <Tooltip onOpenChange={onOpenChange}>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-mention={bot.id}
            data-bot-chip={bot.id}
            data-inline-ref
            aria-label={`${name} · ${state}`}
            onClick={onOpen}
            className={cn(hit, botCapsule, roleText[roleIndex(bot)], 'text-xs', bot.deleted && 'text-muted-foreground')}
          />
        }
      >
        <MemberAvatar bot={bot} completed={completed} size={16} />
        <span className="min-w-0 truncate">{name}</span>
      </TooltipTrigger>
      <TooltipContent>
        <span className="font-medium">{name}</span> · {state}
      </TooltipContent>
    </Tooltip>
  )
}

/** A commit or PR number as a link to the repository page; plain monospace text when the repository is unknown. */
export function RepoLink({ href, label, children }: { href?: string; label: string; children: ReactNode }) {
  if (!href) return <span className="font-mono text-[0.8125em]">{children}</span>
  return (
    <a
      data-inline-ref
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      className={cn(hit, 'rounded-sm font-mono text-[0.8125em] text-(--md-link) underline decoration-1 underline-offset-2 outline-none hover:decoration-2 focus-visible:ring-2 focus-visible:ring-ring/50')}
    >
      {children}
    </a>
  )
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Short sha: 7–40 lowercase hex with at least one digit and one letter, so plain numbers and words stay text.
const SHA = '(?<![\\w/.-])(?=[0-9a-f]*\\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}(?![\\w-])'
// PR: "PR #12", "PR 12", "PR#12" or a bare "#12" that is not part of a word, an entity or a path.
const PR = '\\bPR ?#?\\d+\\b|(?<![\\w&/#])#\\d+\\b'
export const standaloneTask = '(?<![\\w./-])T-\\d+(?![\\w./-])'

export type ReferenceContext = {
  projectId?: string
  taskById: Map<string, Task>
  lookup: (id: string) => Bot | undefined
  bots: Bot[]
  repo?: string
  onTaskClick?: (id: string) => void
  onOpenChange?: (open: boolean) => void
}

/** Splits plain text into strings and reference elements; used through MarkdownReferences. */
export function messageReferences({ projectId, taskById, lookup, bots, repo, onTaskClick, onOpenChange }: ReferenceContext, bubble = false): (text: string) => ReactNode {
  // Longest names first, so "@Dev Pro" wins over "@Dev". Unknown @names stay text: no guessing.
  const byName = new Map<string, Bot>()
  for (const b of bots) if (b.name && (!byName.has(b.name) || byName.get(b.name)?.deleted)) byName.set(b.name, b)
  const names = [...byName.keys()].sort((a, b) => b.length - a.length)
  // A task id is a reference only as a standalone token. This keeps branch names such as
  // `cadora/T-361`, paths, and identifiers intact in every message context.
  const parts = ['(?<proposal>\\bKP-\\d+\\b)', `(?<task>${standaloneTask})`, `(?<pr>${PR})`, `(?<sha>${SHA})`]
  if (names.length) parts.unshift(`(?<mention>@(?:${names.map(escape).join('|')}))`)
  const localNames = names.filter(name => {
    const bot = byName.get(name)
    return bot && bot.projectId === projectId && !bot.deleted && /(?:bot|-\d+)$/i.test(bot.name)
  })
  if (bubble && localNames.length) parts.push(`(?<bare>(?<![\\w@])(?:${localNames.map(escape).join('|')})(?!\\w))`)
  const pattern = new RegExp(parts.join('|'), 'g')
  const quick = bubble && localNames.length
    ? new RegExp(`${MAY_REFERENCE.source}|${localNames.map(escape).join('|')}`)
    : MAY_REFERENCE
  return (text) => {
    if (!quick.test(text)) return text
    const out: ReactNode[] = []
    let at = 0
    const matches = Array.from(text.matchAll(pattern))
    for (const [index, m] of matches.entries()) {
      const g = m.groups ?? {}
      const v = m[0]
      const i = m.index
      if (i > at) out.push(text.slice(at, i))
      at = i + v.length
      if (g.proposal) {
        const cls = 'mx-0.5 inline-flex h-[1.4em] translate-y-[-1px] items-center rounded-full bg-violet-100 px-2 align-middle font-mono text-[0.8125em] leading-none font-medium whitespace-nowrap text-violet-800 dark:bg-violet-400/20 dark:text-violet-200'
        out.push(projectId ? (
          <Link
            key={i}
            to="/p/$pid/knowledge"
            params={{ pid: projectId }}
            search={{}}
            hash={v}
            data-inline-ref="kp"
            data-bubble-ref
            aria-label={`查看知识提案 ${v}`}
            className={cn(hit, cls, 'hover:underline focus-visible:ring-2 focus-visible:ring-ring')}
          >
            {v}
          </Link>
        ) : (
          <span key={i} data-inline-ref="kp" data-bubble-ref className={cls}>{v}</span>
        ))
      } else if (g.mention || g.bare) {
        const bot = byName.get(g.bare ?? v.slice(1))
        // Shorten adjacent mentions only when the role is unambiguous.
        const adjacent = text[at] === '@' || (index > 0 && !!matches[index-1].groups?.mention &&
          matches[index-1].index + matches[index-1][0].length === i)
        const compact = adjacent && bot && !bots.some(b => b.projectId === bot.projectId && b.id !== bot.id && !b.deleted && roleIndex(b) === roleIndex(bot))
        out.push(bot ? <MentionChip bubble={bubble} key={i} compact={compact} bot={bot} onOpenChange={onOpenChange} /> : v)
      } else if (g.task) {
        const task = taskById.get(v)
        out.push(<TaskChip key={i} id={v} task={task} bot={task?.botId ? lookup(task.botId) : undefined} onClick={onTaskClick} onOpenChange={onOpenChange} />)
      } else if (g.pr) {
        const n = v.replace(/\D/g, '')
        out.push(<RepoLink key={i} href={pullHref(repo, n)} label={`在仓库打开 PR #${n}`}>{v}</RepoLink>)
      } else if (g.sha) {
        const link = <RepoLink key={i} href={commitHref(repo, v)} label={`在仓库打开 commit ${v}`}>{v}</RepoLink>
        out.push(bubble ? <span key={i} title={v} data-commit-sha={v} className="rounded-md border bg-card px-1.5 py-0.5 font-mono text-foreground [overflow-wrap:anywhere] [box-decoration-break:clone] [&_a]:bg-transparent [&_a]:text-inherit [&_a]:no-underline">{link}</span> : link)
      }
    }
    if (!out.length) return text
    if (at < text.length) out.push(text.slice(at))
    return out
  }
}
