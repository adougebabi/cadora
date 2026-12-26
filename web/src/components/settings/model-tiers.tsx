import { Combobox } from '@/components/ui/combobox'
import { Select, SelectContent, SelectItem, SelectValue } from '@/components/ui/select'
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Action, Control, DirectoryRow, Field, PanelSection, SideSheet } from '@/components/patterns'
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
  const provider = useProvider()
  const assistLabel = provider.data ? provider.data.assist.active || '默认' : undefined

  function updateTier(size: TaskSize, change: Partial<Tier>) {
    setEdits(previous => {
      const base = previous ?? draft
      return { ...base, [family]: { ...base[family], [size]: { ...base[family][size], ...change } } }
    })
  }

  const [assistOpen, setAssistOpen] = useState(false)
  return (
    <div className="grid gap-(--ui-space-24)">
      <PanelSection aria-labelledby="model-defaults" title={<span id="model-defaults">全局默认档位</span>}>
        <p className="-mt-1 text-(length:--ui-text-detail) leading-5 text-(--iris-muted)">项目内选择"默认"时，按任务难度使用以下配置。</p>
        <div role="radiogroup" aria-label="模型系列" className="mt-(--ui-space-20) grid h-11 grid-cols-3 gap-1 rounded-xl bg-(--ui-surface-3) p-1">
          {families.map(({ value, label }) => (
            <button key={value} type="button" role="radio" aria-checked={family === value} onClick={() => setFamily(value)}
              className="rounded-(--ui-radius-control) text-(length:--ui-text-2) text-(--ui-ink-2) aria-checked:bg-(--ui-surface-2) aria-checked:font-bold aria-checked:text-(--ui-primary-ink) aria-checked:shadow-[0_0_0_1px_var(--ui-border-card)]">{label}</button>
          ))}
        </div>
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
        }} className="iris-tier-form grid gap-(--ui-space-32) pt-(--ui-space-28)">
          {tiers.map(({ size, label, hint }) => {
            const tier = draft[family][size]
            const effort = efforts.includes(tier.effort) ? tier.effort : ''
            return (
              <fieldset key={size} aria-label={`${label}（${hint}）`} className="grid min-w-0 grid-cols-1 gap-(--ui-space-12) @container sm:grid-cols-2">
                <Field id={`${family}-model-${size}`} label={`${label} · 模型`}>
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
                  <Select value={effort} disabled={busy || !efforts.length} onValueChange={next => updateTier(size, { effort: next ?? '' })}>
                    <Control kind="select" id={`${family}-effort-${size}`} aria-label={`${familyLabel} ${label}思考强度`}>
                      <SelectValue>{effort ? effortLabels[effort] ?? effort : efforts.length ? '引擎默认' : '自动'}</SelectValue>
                    </Control>
                    <SelectContent align="start">
                      <SelectItem value="">{efforts.length ? '引擎默认' : '自动'}</SelectItem>
                      {efforts.map(value => <SelectItem key={value} value={value}>{effortLabels[value] ?? value}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              </fieldset>
            )
          })}
          <ul>
            <li>
              <DirectoryRow icon={null} title="辅助任务引擎" detail="摘要、命名与分类" end={assistLabel} aria-haspopup="dialog" onClick={() => setAssistOpen(true)} />
            </li>
          </ul>
          <div className="flex flex-wrap items-center justify-end gap-(--ui-space-12)">
            {saved.isError
              ? <p role="alert" className="mr-auto text-xs text-destructive">全局档位读取失败：{saved.error.message}
                <Action variant="ghost" size="compact" className="ms-1" onClick={() => saved.refetch()}>重试</Action></p>
              : !efforts.length && <p className="mr-auto text-xs text-muted-foreground">思考强度由 {engine?.label ?? 'Antigravity'} 管理</p>}
            <Action type="submit" variant="primary" className="h-11! w-44 rounded-(--ui-radius-control)! bg-(--ui-preview-accent)! text-(length:--ui-text-2)!" disabled={!saved.data} disabledReason="正在读取全局档位" busy={save.isPending}>保存全局档位</Action>
          </div>
        </form>
      </PanelSection>
      <SideSheet open={assistOpen} onOpenChange={setAssistOpen} title="辅助任务引擎" description="摘要、命名与分类">
        <AssistEngine />
      </SideSheet>
    </div>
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
    <div className="grid gap-(--ui-space-16)">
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
    </div>
  )
}
