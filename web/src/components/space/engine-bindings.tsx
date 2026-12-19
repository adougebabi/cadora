import { ChevronRight, CircleX } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/patterns'
import type { Bot, BotEngineBinding, Space } from '@/lib/types'

export function SpaceEngineBindings({ space, bots, botsError }: { space: Space; bots?: Bot[]; botsError: boolean }) {
  const { t } = useTranslation()
  const groups: { key: string; name: string; engine?: Space['engines'][number]; bots: { bot: Bot; binding: BotEngineBinding }[] }[] = space.engines.map(engine => ({
    key: engine.instanceId ?? engine.name,
    name: engine.name,
    engine,
    bots: [],
  }))

  for (const bot of bots ?? []) {
    const binding = bot.engineBinding
    if (bot.deleted || binding?.spaceId !== space.id) continue
    const bindingKey = binding.engineKey || binding.engineName
    const group = groups.find(({ key }) => key === bindingKey) ??
      groups.find(({ engine }) => engine && !engine.instanceId &&
        !binding.engineKey.startsWith('api:') && engine.name === binding.engineName)
    if (group) {
      group.bots.push({ bot, binding })
    } else {
      // A configured binding can outlive the last engine report from its node.
      groups.push({ key: bindingKey, name: binding.engineName, bots: [{ bot, binding }] })
    }
  }

  const visibleGroups = groups.filter(({ engine, bots }) => engine?.state !== 'missing' || bots.length > 0)

  return (
    <section aria-labelledby={`space-engines-${space.id}`} className="min-w-0 space-y-3">
      <h3 id={`space-engines-${space.id}`} className="font-medium text-foreground">已绑定引擎与 Bot</h3>
      {visibleGroups.length ? (
        <ul className="space-y-(--ui-space-4)">
          {visibleGroups.map(({ key, name, engine, bots }) => {
            const missing = engine?.state === 'missing' && !bots.some(({ binding }) => binding.available)
            const label = (
              <>
                <span className="font-medium text-foreground [overflow-wrap:anywhere]">{bots[0]?.binding.engineName || name}</span>
                {engine?.state === 'limited' && <Badge tone="warning">受限</Badge>}
                {(!engine || missing) && (
                  <Badge tone="neutral" icon={<CircleX />} className="text-muted-foreground!">
                    {engine ? t(key === 'api' || engine.instanceId ? 'spaces.bindingUnavailable' : 'spaces.missing') : '尚未上报'}
                  </Badge>
                )}
                {engine?.state === 'ok' && engine.utilization != null && (
                  <span className="text-xs text-muted-foreground">{t('spaces.window', { pct: Math.round(engine.utilization * 100) })}</span>
                )}
              </>
            )

            return (
              <li key={key}>
                {bots.length ? (
                  <details className="group">
                    <summary className="flex min-h-(--ui-control-h-compact) cursor-pointer list-none items-center justify-between gap-(--ui-space-8) rounded-(--ui-radius-control) px-(--ui-space-8) py-(--ui-space-4) select-none hover:bg-muted active:bg-muted focus-visible:outline-2 focus-visible:outline-(--ui-focus) [@media(max-width:768px),(pointer:coarse)]:min-h-(--ui-control-h-touch) [&::-webkit-details-marker]:hidden">
                      <span className="flex min-w-0 flex-wrap items-center gap-x-(--ui-space-8) gap-y-(--ui-space-4)">{label}</span>
                      <span className="flex shrink-0 items-center gap-(--ui-space-4) text-xs text-muted-foreground tabular-nums">
                        {bots.length} 个 Bot
                        <ChevronRight className="size-4 group-open:rotate-90" aria-hidden />
                      </span>
                    </summary>
                    <ul className="mx-(--ui-space-8) mt-(--ui-space-4) space-y-(--ui-space-4) border-s ps-(--ui-space-12)">
                      {bots.map(({ bot, binding }) => {
                        const available = bot.enabled && space.state === 'online' && binding.available
                        return (
                          <li key={bot.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                            <span className="min-w-0 [overflow-wrap:anywhere]">
                              <span className="text-foreground">{bot.name}</span>
                              <span className="ms-2 text-xs text-muted-foreground">{binding.engineName}</span>
                            </span>
                            <Badge
                              tone={available ? 'success' : 'neutral'}
                              icon={available ? undefined : <CircleX />}
                              className={available ? undefined : 'text-muted-foreground!'}
                            >
                              {t(!bot.enabled ? 'spaces.botDisabled' : available ? 'spaces.bindingAvailable' : 'spaces.bindingUnavailable')}
                            </Badge>
                          </li>
                        )
                      })}
                    </ul>
                  </details>
                ) : (
                  <h4 className="flex min-h-(--ui-control-h-compact) flex-wrap items-center gap-x-(--ui-space-8) gap-y-(--ui-space-4) px-(--ui-space-8) py-(--ui-space-4)">{label}</h4>
                )}
              </li>
            )
          })}
        </ul>
      ) : bots && !botsError && <p className="text-muted-foreground">尚未绑定引擎</p>}
      {(!bots || botsError) && (
        <p role="status" className="text-xs text-muted-foreground">
          {t(botsError ? 'spaces.botBindingsError' : 'spaces.botBindingsLoading')}
        </p>
      )}
    </section>
  )
}
