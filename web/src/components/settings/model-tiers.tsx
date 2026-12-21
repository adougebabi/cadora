import { Chip } from '@/components/ui/chip'
import { Combobox } from '@/components/ui/combobox'
import { ClampedFillSlider } from '@/components/ui/clamped-fill-slider'
import { Select, SelectContent, SelectItem, SelectValue } from '@/components/ui/select'
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Action, Card, Control, Field } from '@/components/patterns'
import { useApiEngines, useEngines, useProvider, useSaveAssist } from '@/lib/queries'
import { useGlobalTiers, useSaveGlobalTiers, type GlobalTiers } from '@/lib/model-tiers'
import type { TaskSize } from '@/lib/types'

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

/** The saved global tiers over the suggested defaults: what the form shows. */
function withDefaults(saved: GlobalTiers | undefined): ModelTiers {
  const restored = structuredClone(initial)
  for (const { value: family } of families) {
    for (const { size } of tiers) {
      const tier = saved?.[family]?.[size]
      if (tier?.model) restored[family][size] = { model: tier.model, effort: tier.effort ?? '' }
    }
  }
  return restored
}

export function ModelTiersSettings() {
  const { data: engines = [] } = useEngines()
  const [family, setFamily] = useState<Family>('codex')
  const saved = useGlobalTiers()
  const save = useSaveGlobalTiers()
  const [edits, setEdits] = useState<ModelTiers | null>(null)
  const draft = edits ?? withDefaults(saved.data)
  const busy = !saved.data || save.isPending
  const engine = engines.find(engine => engine.key === family)
  const models = [...new Set([...Object.values(initial[family]).map(tier => tier.model), ...(engine?.models ?? [])])]
  const efforts = engine?.efforts ?? defaultEfforts[family]
  const familyLabel = families.find(option => option.value === family)?.label

  function updateTier(size: TaskSize, change: Partial<Tier>) {
    setEdits(previous => {
      const base = previous ?? draft
      return { ...base, [family]: { ...base[family], [size]: { ...base[family][size], ...change } } }
    })
  }

  return (
    <section aria-labelledby="model-defaults" className="space-y-(--ui-space-12)">
      <div>
        <h2 id="model-defaults" className="font-semibold">全局默认模型档位</h2>
        <p className="mt-1 text-xs text-muted-foreground">Bot 选择「默认」时，按所属引擎和任务难度使用该档位。项目内可单独覆盖。</p>
      </div>
      <Card as="div" width="full" className="@container">
        <Chip label="模型系列" value={family} onChange={setFamily} items={families} className="self-start" />
        <form onSubmit={event => {
          event.preventDefault()
          if (busy) return
          save.mutate(draft, {
            onSuccess: () => {
              setEdits(null)
              toast.success('已保存全局档位')
            },
            onError: error => toast.error(`保存失败：${error.message}`),
          })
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
                    <Combobox
                      id={`${family}-model-${size}`}
                      aria-label={`${familyLabel} ${label}模型`}
                      value={tier.model}
                      disabled={busy}
                      options={[
                        ...(models.includes(tier.model) ? [] : [{ value: tier.model, label: tier.model }]),
                        ...models.map(model => ({ value: model, label: model })),
                      ]}
                      onChange={model => updateTier(size, { model })}
                    />
                  </Field>
                  <Field id={`${family}-effort-${size}`} label="思考强度">
                    <ClampedFillSlider
                      id={`${family}-effort-${size}`}
                      aria-label={`${familyLabel} ${label}思考强度`}
                      value={effort}
                      disabled={busy || !efforts.length}
                      steps={[
                        { value: '', label: efforts.length ? '引擎默认' : '自动' },
                        ...efforts.map(value => ({ value, label: effortLabels[value] ?? value })),
                      ]}
                      onChange={next => updateTier(size, { effort: next })}
                    />
                  </Field>
                </fieldset>
              )
            })}
          </div>
          <div className="mt-(--ui-space-20) flex flex-wrap items-center justify-end gap-(--ui-space-12) border-t pt-(--ui-space-16)">
            {saved.isError
              ? <p role="alert" className="mr-auto text-xs text-destructive">全局档位读取失败：{saved.error.message}
                <Action variant="ghost" size="compact" className="ms-1" onClick={() => saved.refetch()}>重试</Action></p>
              : !efforts.length && <p className="mr-auto text-xs text-muted-foreground">思考强度由 {engine?.label ?? 'Antigravity'} 管理</p>}
            <Action type="submit" variant="primary" disabled={!saved.data} disabledReason="正在读取全局档位" busy={save.isPending}>保存全局档位</Action>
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
      <Card width="full">
        <p className="text-sm text-muted-foreground">
          {t('settings.modelHint')}
          <Link to="/settings" search={{ section: 'engines' }} className="ml-1 font-medium text-primary-ink">{t('settings.manageApiEngines')}</Link>
        </p>
        <Field id="assist-engine" label={t('settings.assist')} hint={t('settings.assistHint')}>
          <Select
            value={current}
            disabled={!provider.data || save.isPending}
            onValueChange={(next) => {
              if (next === null) return
              save.mutate(next, {
                onSuccess: (v) => toast.success(v.assist.active ? t('settings.assistSaved', { name: v.assist.active }) : t('settings.assistSavedPm')),
                onError: (err) => toast.error(err.message),
              })
            }}
          >
            <Control kind="select" id="assist-engine">
              <SelectValue>
                {current
                  ? (() => {
                      const hit = options.find((i) => i.key === current)
                      return hit ? `${hit.name}${hit.model ? ` · ${hit.model}` : ''}` : (provider.data?.assist.active || current)
                    })()
                  : t('settings.assistPm')}
              </SelectValue>
            </Control>
            <SelectContent align="start">
              <SelectItem value="">{t('settings.assistPm')}</SelectItem>
              {options.map((i) => (
                <SelectItem key={i.key} value={i.key} disabled={!i.enabled}>
                  {i.name}{i.model ? ` · ${i.model}` : ''}{!i.enabled ? `（${t('settings.assistOff')}）` : ''}
                </SelectItem>
              ))}
              {current && !options.some((i) => i.key === current) && (
                <SelectItem value={current}>{provider.data?.assist.active || current}</SelectItem>
              )}
            </SelectContent>
          </Select>
        </Field>
      </Card>
    </details>
  )
}
