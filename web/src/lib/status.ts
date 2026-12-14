// The single source for how states look: label key, tone and icon (frontend-spec §4.2).
import {
  AlertTriangle,
  CircleDashed,
  PenTool,
  Eye,
  ListChecks,
  FileSignature,
  Code2,
  ShieldCheck,
  GitPullRequest,
  GitMerge,
  CheckCircle2,
  PauseCircle,
  XCircle,
  Pause,
  Search,
  type LucideIcon,
} from 'lucide-react'
import { isRunningTask, type DisplayState } from './queue'
import type { BotStatus, CheckStatus, Role, SpaceState } from './types'

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'destructive' | 'primary'

export const pillPalette = {
  neutral: 'neutral',
  info: 'neutral',
  primary: 'neutral',
  success: 'success',
  warning: 'warning',
  destructive: 'danger',
} as const satisfies Record<Tone, string>

type Palette = typeof pillPalette[Tone]
export const pillStyle: Record<Palette, { className: string; icon?: LucideIcon }> = {
  success: { className: 'bg-(--pill-success-bg) text-(color:--pill-success-fg)', icon: CheckCircle2 },
  warning: { className: 'bg-(--pill-warning-bg) text-(color:--pill-warning-fg)', icon: AlertTriangle },
  neutral: { className: 'bg-(--pill-neutral-bg) text-(color:--pill-neutral-fg)' },
  danger: { className: 'bg-(--pill-danger-bg) text-(color:--pill-danger-fg)', icon: XCircle },
}

export const toneDot: Record<Tone, string> = {
  neutral: 'bg-muted-foreground',
  info: 'bg-info',
  success: 'bg-success',
  warning: 'bg-warning',
  destructive: 'bg-destructive',
  primary: 'bg-primary',
}

export const taskStateMeta: Record<DisplayState, { tone: Tone; icon: LucideIcon }> = {
  awaiting_design: { tone: 'info', icon: PenTool },
  planning: { tone: 'info', icon: FileSignature },
  awaiting_plan: { tone: 'warning', icon: Eye },
  triage: { tone: 'neutral', icon: CircleDashed },
  designing: { tone: 'info', icon: PenTool },
  awaiting_approval: { tone: 'warning', icon: Eye },
  ready: { tone: 'neutral', icon: ListChecks },
  contracting: { tone: 'info', icon: FileSignature },
  developing: { tone: 'info', icon: Code2 },
  verifying: { tone: 'info', icon: ShieldCheck },
  awaiting_merge: { tone: 'warning', icon: GitPullRequest },
  integrating: { tone: 'info', icon: GitMerge },
  investigating: { tone: 'info', icon: Search },
  done: { tone: 'success', icon: CheckCircle2 },
  parked: { tone: 'warning', icon: PauseCircle },
  paused: { tone: 'neutral', icon: Pause },
  canceled: { tone: 'neutral', icon: XCircle },
}

/** Group filters and dispatches use the same short labels. */
export function groupTaskLabel(state: DisplayState, label: string) {
  if (state === 'parked' || state === 'paused') return '阻塞'
  // Display-only states stand for a real one: writing a plan is designing, the rest wait for him.
  const real = state === 'planning' ? 'designing' : state === 'awaiting_design' || state === 'awaiting_plan' ? undefined : state
  if (real && isRunningTask({ state: real })) return '运行中'
  if (state === 'done') return '已合并'
  return label
}

export const botStatusTone: Record<BotStatus, Tone> = {
  idle: 'neutral',
  working: 'info',
  stuck: 'destructive',
  waiting: 'warning',
  offline: 'neutral',
}

export const spaceStateTone: Record<SpaceState, Tone> = {
  online: 'neutral',
  offline: 'neutral',
  disabled: 'neutral',
}

export const checkTone: Record<CheckStatus | 'suggested', Tone> = {
  pass: 'success',
  fail: 'destructive',
  error: 'destructive',
  baseline_fail: 'warning',
  skip: 'neutral',
  suggested: 'info',
  unverified: 'warning',
}

export const roleColor: Record<Role | 'inbox', string> = {
  pm: 'bg-role-pm',
  design: 'bg-role-design',
  dev: 'bg-role-dev',
  verify: 'bg-role-verify',
  plan: 'bg-role-pm', // placeholder until the plan role has its own color
  inbox: 'bg-role-inbox',
}
