// The single source for how states look: label key, tone and icon (frontend-spec §4.2).
import {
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
  type LucideIcon,
} from 'lucide-react'
import type { BotStatus, CheckStatus, Role, SpaceState, TaskState } from './types'

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'destructive' | 'primary'

export const toneClass: Record<Tone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  info: 'bg-info/12 text-info',
  success: 'bg-success/12 text-success',
  warning: 'bg-warning/12 text-warning',
  destructive: 'bg-destructive/12 text-destructive',
  primary: 'bg-primary/12 text-primary',
}

export const toneDot: Record<Tone, string> = {
  neutral: 'bg-muted-foreground',
  info: 'bg-info',
  success: 'bg-success',
  warning: 'bg-warning',
  destructive: 'bg-destructive',
  primary: 'bg-primary',
}

export const taskStateMeta: Record<TaskState, { tone: Tone; icon: LucideIcon }> = {
  triage: { tone: 'neutral', icon: CircleDashed },
  designing: { tone: 'info', icon: PenTool },
  awaiting_approval: { tone: 'warning', icon: Eye },
  ready: { tone: 'neutral', icon: ListChecks },
  contracting: { tone: 'info', icon: FileSignature },
  developing: { tone: 'info', icon: Code2 },
  verifying: { tone: 'info', icon: ShieldCheck },
  awaiting_merge: { tone: 'warning', icon: GitPullRequest },
  integrating: { tone: 'info', icon: GitMerge },
  done: { tone: 'success', icon: CheckCircle2 },
  parked: { tone: 'warning', icon: PauseCircle },
  paused: { tone: 'neutral', icon: Pause },
  canceled: { tone: 'neutral', icon: XCircle },
}

/** Board columns: active queue lanes in flow order. */
export const boardColumns: { id: 'ready' | 'running' | 'merge'; states: TaskState[]; sortable: boolean }[] = [
  { id: 'ready', states: ['triage', 'ready', 'parked', 'paused'], sortable: true },
  { id: 'running', states: ['designing', 'awaiting_approval', 'contracting', 'developing', 'verifying'], sortable: false },
  { id: 'merge', states: ['awaiting_merge', 'integrating'], sortable: false },
]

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
}

export const roleColor: Record<Role | 'inbox', string> = {
  pm: 'bg-role-pm',
  design: 'bg-role-design',
  dev: 'bg-role-dev',
  verify: 'bg-role-verify',
  inbox: 'bg-role-inbox',
}
