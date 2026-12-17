import { CodeXml, FileSignature, PenTool, ShieldCheck, UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Bot } from '@/lib/types'
import { useUi } from '@/store/ui'

export function DispatchAssignee({ bot, fallback }: { bot?: Bot; fallback: string }) {
  const openBot = useUi(s => s.openBot)
  const { t } = useTranslation()
  const Icon = bot ? { plan: FileSignature, design: PenTool, verify: ShieldCheck, dev: CodeXml, pm: UserRound }[bot.role] : UserRound
  const content = (
    <span className="inline-flex min-w-0 items-center gap-1 rounded-full border bg-muted px-1.5 @md:px-2 py-0.5 text-xs font-medium">
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{bot ? bot.name : fallback || '未指派'}</span>
    </span>
  )
  if (!bot) return content
  return (
    <button type="button" title={bot.name + ' · ' + t(`botStatus.${bot.status}`)} onClick={() => openBot(bot.id)}
      className="inline-flex min-h-11 min-w-0 items-center rounded-lg text-start hover:text-primary-ink focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      {content}
    </button>
  )
}
