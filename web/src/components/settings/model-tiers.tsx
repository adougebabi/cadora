import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Card, Control, Field } from '@/components/patterns'
import { Button } from '@/components/ui/button'
import { useApiEngines, useEngines, useProvider, useSaveAssist } from '@/lib/queries'
import type { EngineChoice, TaskSize } from '@/lib/types'
import { demoStorageKey } from '@/mock/config'

const tiers = [
  { size: 'small', label: '低难度', hint: '简单修改、常规单测' },
  { size: 'medium', label: '中难度', hint: '功能开发、代码审查' },
  { size: 'large', label: '高难度', hint: '架构重构、复杂算法决策' },
] as const

type Tier = { engine: string; model: string; effort: string }
type ModelTiers = Record<TaskSize, Tier>

const modelTiersKey = demoStorageKey('settings:model-tiers')
const initial: ModelTiers = {
  small: { engine: 'codex', model: 'gpt-6-luna', effort: 'medium' },
  medium: { engine: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
  large: { engine: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
}

const suggested: Record<string, string[]> = {
  codex: ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'],
  claude: ['haiku', 'sonnet', 'opus'],
  antigravity: ['gemini-3.8-flash-high', 'gemini-4-hydrogen', 'gemini-4-carbon'],
}

const defaultEfforts = ['minimal', 'low', 'medium', 'high']
const effortLabels: Record<string, string> = {
  minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '很高', max: '最高',
}

function readTiers(): ModelTiers {
  try {
    const saved: Partial<ModelTiers> | null = JSON.parse(localStorage.getItem(modelTiersKey) ?? 'null')
    const restored = { ...initial }
    for (const { size } of tiers) {
      const value = saved?.[size]
      if (typeof value?.engine === 'string' && typeof value.model === 'string' && typeof value.effort === 'string') {
        restored[size] = value
      }
    }
    return restored
  } catch {
    return initial
  }
}

function effortsFor(engine: string, engines: EngineChoice[]) {
  return engines.find(item => item.key === engine)?.efforts ?? (engine === 'codex' ? defaultEfforts : [])
}

export function ModelTiersSettings() {
  const { data: engines = [] } = useEngines()
  const [draft, setDraft] = useState(readTiers)
  const models = new Map(
    engines.filter(engine => !engine.instance && engine.key !== 'api').map(engine => [
      engine.key, { label: engine.label, ids: [...new Set([...(suggested[engine.key] ?? []), ...(engine.models ?? [])])] },
    ]),
  )
  if (!models.has('codex')) models.set('codex', { label: 'Codex', ids: suggested.codex })

  return (
    <section aria-labelledby="model-defaults" className="space-y-(--ui-space-12)">
      <div>
        <h2 id="model-defaults" className="font-semibold">全局默认模型档位</h2>
        <p className="mt-1 text-xs text-muted-foreground">项目里的 Bot 选择「默认」时使用此处配置，项目内可单独覆盖</p>
      </div>
      <Card as="div" width="wide">
        <form onSubmit={event => {
          event.preventDefault()
          try {
            localStorage.setItem(modelTiersKey, JSON.stringify(draft))
            toast.success('已保存全局档位')
          } catch {
            toast.error('浏览器存储不可用，请检查浏览器设置后重试')
          }
        }}>
          {tiers.map(({ size, label, hint }) => {
            const tier = draft[size]
            const efforts = effortsFor(tier.engine, engines)
            const currentOption = JSON.stringify([tier.engine, tier.model])
            return (
              <fieldset key={size} aria-label={label}
                className="grid min-w-0 grid-cols-2 items-end gap-x-(--ui-space-8) gap-y-(--ui-space-12) border-b py-(--ui-space-16) first:pt-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.6fr)] sm:items-center">
                <div className="col-span-2 min-w-0 sm:col-span-1">
                  <h3 className="font-semibold text-foreground">{label}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
                </div>
                <Field id={`model-${size}`} label="模型">
                  <Control kind="select" native aria-label={`${label}模型`} value={currentOption}
                    onChange={event => {
                      const [engine, model] = JSON.parse(event.target.value) as [string, string]
                      const nextEfforts = effortsFor(engine, engines)
                      const effort = nextEfforts.includes(tier.effort) ? tier.effort
                        : nextEfforts.includes('medium') ? 'medium' : nextEfforts[0] ?? ''
                      setDraft(previous => ({ ...previous, [size]: { engine, model, effort } }))
                    }}>
                    {!models.get(tier.engine)?.ids.includes(tier.model) && <option value={currentOption}>{tier.model}</option>}
                    {[...models].filter(([, group]) => group.ids.length).map(([key, group]) => (
                      <optgroup key={key} label={group.label}>
                        {group.ids.map(model => <option key={model} value={JSON.stringify([key, model])}>{model}</option>)}
                      </optgroup>
                    ))}
                  </Control>
                </Field>
                <Field id={`effort-${size}`} label="思考强度" className="mt-0!">
                  <Control kind="select" native aria-label={`${label}思考强度`} value={tier.effort}
                    disabled={!efforts.length}
                    onChange={event => {
                      const effort = event.target.value
                      setDraft(previous => ({ ...previous, [size]: { ...tier, effort } }))
                    }}>
                    {!efforts.includes(tier.effort) && <option value={tier.effort}>{tier.effort || '由引擎决定'}</option>}
                    {efforts.map(effort => <option key={effort} value={effort}>{effortLabels[effort] ?? effort}</option>)}
                  </Control>
                </Field>
              </fieldset>
            )
          })}
          <div className="flex justify-end pt-(--ui-space-16)">
            <Button type="submit" size="touch">保存全局档位</Button>
          </div>
        </form>
      </Card>
      <AssistEngine />
    </section>
  )
}

function AssistEngine() {
  const { t } = useTranslation()
  const provider = useProvider()
  const instances = useApiEngines()
  const save = useSaveAssist()
  const current = provider.data?.assist.engine ?? ''
  const options = (instances.data ?? []).filter((i) => i.enabled || i.key === current)
  return (
    <details>
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg text-sm font-medium text-muted-foreground">
        <ChevronRight aria-hidden className="size-4 in-open:rotate-90" /> 辅助任务引擎
      </summary>
      <Card width="wide">
        <p className="text-sm text-muted-foreground">
          {t('settings.modelHint')}
          <Link to="/settings" search={{ section: 'engines' }} className="ml-1 font-medium text-primary-ink">{t('settings.manageApiEngines')}</Link>
        </p>
        <Field id="assist-engine" label={t('settings.assist')} hint={t('settings.assistHint')}>
          <Control kind="select" native
            value={current}
            disabled={!provider.data || save.isPending}
            onChange={(ev) => save.mutate(ev.target.value, {
              onSuccess: (v) => toast.success(v.assist.active ? t('settings.assistSaved', { name: v.assist.active }) : t('settings.assistSavedPm')),
              onError: (err) => toast.error(err.message),
            })}
          >
            <option value="">{t('settings.assistPm')}</option>
            {options.map((i) => (
              <option key={i.key} value={i.key} disabled={!i.enabled}>
                {i.name}{i.model ? ` · ${i.model}` : ''}{!i.enabled ? `（${t('settings.assistOff')}）` : ''}
              </option>
            ))}
            {current && !options.some((i) => i.key === current) && <option value={current}>{provider.data?.assist.active || current}</option>}
          </Control>
        </Field>
      </Card>
    </details>
  )
}

