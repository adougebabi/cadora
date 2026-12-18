import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Card, Control, Field, Segmented } from '@/components/patterns'
import { Button } from '@/components/ui/button'
import { useApiEngines, useEngines, useProvider, useSaveAssist } from '@/lib/queries'
import type { TaskSize } from '@/lib/types'
import { demoStorageKey } from '@/mock/config'

const tiers = [
  { size: 'small', label: '低难度', hint: '简单修改、常规单测' },
  { size: 'medium', label: '中难度', hint: '功能开发、代码审查' },
  { size: 'large', label: '高难度', hint: '架构重构、复杂算法决策' },
] as const

const families = [
  { value: 'claude', label: 'Claude' },
  { value: 'codex', label: 'GPT' },
  { value: 'antigravity', label: 'Gemini' },
] as const

type Family = typeof families[number]['value']
type Tier = { model: string; effort: string }
type ModelTiers = Record<Family, Record<TaskSize, Tier>>

const legacyTiersKey = demoStorageKey('settings:model-tiers')
const modelTiersKey = demoStorageKey('settings:model-tiers-by-engine')
const initial: ModelTiers = {
  claude: {
    small: { model: 'haiku', effort: 'low' },
    medium: { model: 'sonnet', effort: 'medium' },
    large: { model: 'opus', effort: 'high' },
  },
  codex: {
    small: { model: 'gpt-6-luna', effort: 'medium' },
    medium: { model: 'gpt-6.2-sol', effort: 'medium' },
    large: { model: 'gpt-6.3-astra', effort: 'high' },
  },
  antigravity: {
    small: { model: 'gemini-3.8-flash-high', effort: '' },
    medium: { model: 'gemini-4-hydrogen', effort: '' },
    large: { model: 'gemini-4-carbon', effort: '' },
  },
}

const defaultEfforts: Record<Family, string[]> = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['minimal', 'low', 'medium', 'high'],
  antigravity: [],
}
const effortLabels: Record<string, string> = {
  minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '很高', max: '最高',
}

function readTiers(): ModelTiers {
  const restored = structuredClone(initial)
  try {
    const value = localStorage.getItem(modelTiersKey)
    const saved: Partial<Record<Family, Partial<Record<TaskSize, Tier>>>> | null = JSON.parse(value ?? 'null')
    const legacy: Partial<Record<TaskSize, Tier & { engine: string }>> | null =
      value === null ? JSON.parse(localStorage.getItem(legacyTiersKey) ?? 'null') : null
    for (const { value: family } of families) {
      for (const { size } of tiers) {
        const oldTier = legacy?.[size]
        const tier = saved?.[family]?.[size] ?? (oldTier?.engine === family ? oldTier : undefined)
        if (typeof tier?.model === 'string' && tier.model && typeof tier.effort === 'string') {
          restored[family][size] = { model: tier.model, effort: tier.effort }
        }
      }
    }
  } catch {
    return restored
  }
  return restored
}

export function ModelTiersSettings() {
  const { data: engines = [] } = useEngines()
  const [family, setFamily] = useState<Family>('codex')
  const [draft, setDraft] = useState(readTiers)
  const engine = engines.find(engine => engine.key === family)
  const models = [...new Set([...Object.values(initial[family]).map(tier => tier.model), ...(engine?.models ?? [])])]
  const efforts = engine?.efforts ?? defaultEfforts[family]
  const familyLabel = families.find(option => option.value === family)?.label

  function updateTier(size: TaskSize, change: Partial<Tier>) {
    setDraft(previous => ({
      ...previous,
      [family]: { ...previous[family], [size]: { ...previous[family][size], ...change } },
    }))
  }

  return (
    <section aria-labelledby="model-defaults" className="space-y-(--ui-space-12)">
      <div>
        <h2 id="model-defaults" className="font-semibold">全局默认模型档位</h2>
        <p className="mt-1 text-xs text-muted-foreground">Bot 选择「默认」时，按所属引擎和任务难度使用该档位。项目内可单独覆盖。</p>
      </div>
      <Card as="div" width="wide" className="@container">
        <Segmented label="模型系列" value={family} onChange={setFamily} options={families} className="self-start" />
        <form onSubmit={event => {
          event.preventDefault()
          try {
            localStorage.setItem(modelTiersKey, JSON.stringify(draft))
            toast.success('已保存全局档位')
          } catch {
            toast.error('浏览器存储不可用，请检查浏览器设置后重试')
          }
        }}>
          <div className="space-y-(--ui-space-16)">
            {tiers.map(({ size, label, hint }) => {
              const tier = draft[family][size]
              const effort = efforts.includes(tier.effort) ? tier.effort : ''
              return (
                <fieldset key={size} aria-labelledby={`tier-label-${size}`}
                  className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-end gap-x-(--ui-space-8) gap-y-(--ui-space-8) @min-[560px]:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,0.75fr)] @min-[560px]:items-center @min-[560px]:gap-x-(--ui-space-16)">
                  <div className="col-span-2 min-w-0 @min-[560px]:col-span-1">
                    <h3 id={`tier-label-${size}`} className="font-semibold text-foreground">{label}</h3>
                    <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
                  </div>
                  <Field id={`${family}-model-${size}`} label="模型">
                    <Control kind="select" native aria-label={`${familyLabel} ${label}模型`} value={tier.model}
                      onChange={event => updateTier(size, { model: event.target.value })}>
                      {!models.includes(tier.model) && <option value={tier.model}>{tier.model}</option>}
                      {models.map(model => <option key={model} value={model}>{model}</option>)}
                    </Control>
                  </Field>
                  <Field id={`${family}-effort-${size}`} label="思考强度" className="mt-0!">
                    <Control kind="select" native aria-label={`${familyLabel} ${label}思考强度`} value={effort}
                      disabled={!efforts.length}
                      onChange={event => updateTier(size, { effort: event.target.value })}>
                      <option value="">{efforts.length ? '引擎默认' : '自动'}</option>
                      {efforts.map(value => <option key={value} value={value}>{effortLabels[value] ?? value}</option>)}
                    </Control>
                  </Field>
                </fieldset>
              )
            })}
          </div>
          <div className="mt-(--ui-space-20) flex flex-wrap items-center justify-end gap-(--ui-space-12) border-t pt-(--ui-space-16)">
            {!efforts.length && <p className="mr-auto text-xs text-muted-foreground">思考强度由 {engine?.label ?? 'Antigravity'} 管理</p>}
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
