import { Bot, Terminal } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Role } from '@/lib/types'

export function BotMark({ role, className }: { role: Role; className?: string }) {
  const Icon = role === 'dev' ? Terminal : Bot
  return <span className={cn('rail-bot', className)} data-role={role === 'verify' ? 'qa' : role} aria-hidden><Icon /></span>
}

