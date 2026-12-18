import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Control, Field } from '@/components/patterns'
import { Select, SelectContent, SelectItem, SelectValue } from '@/components/ui/select'
import type { useUpdateBot } from '@/lib/queries'
import type { Bot, EngineChoice, ModelTier, TaskSize } from '@/lib/types'

const SIZES = ['small', 'medium', 'large'] as const

// Suggested IDs are scoped to the CLI that accepts them. Also show any extra models the engine advertises.
const SUGGESTED_MODELS: Record<string, Record<string, string>> = {
  codex: { 'gpt-6-luna': 'fast', 'gpt-6.2-sol': 'daily', 'gpt-6.3-astra': 'complex' },
  claude: { haiku: 'fast', sonnet: 'daily', opus: 'complex' },
  antigravity: { 'gemini-3.8-flash-high': 'fast', 'gemini-4-hydrogen': 'daily', 'gemini-4-carbon': 'complex' },
}

type Option = { value: string; label: string; description?: string }

function TierSelect({ id, label, value, options, disabled, onChange }: {
  id: string
  label: string
  value: string
  options: Option[]
  disabled: boolean
  onChange: (value: string) => void
}) {
  return (
    <Select value={value} onValueChange={next => { if (next !== null) onChange(next) }} disabled={disabled} modal={false}>
      <Control kind="select" id={id} aria-label={label} className="[--field-control-height:var(--ui-control-h-touch)]">
        <SelectValue>{options.find(option => option.value === value)?.label}</SelectValue>
      </Control>
      <SelectContent align="start" alignItemWithTrigger={false}
        className="w-[max(var(--anchor-width),14rem)] max-w-(--available-width) min-w-0">
        {options.map(option => (
          <SelectItem key={option.value} value={option.value} label={option.label} className="min-h-11 py-1.5 pl-2.5">
            <span className="min-w-0 wrap-anywhere whitespace-normal">
              <span className="block">{option.label}</span>
              {option.description && <span className="block text-xs text-muted-foreground">{option.description}</span>}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function TierTable({ bot, engine, update }: {
  bot: Bot
  engine?: EngineChoice
  update: ReturnType<typeof useUpdateBot>
}) {
  const { t } = useTranslation()
  const [edits, setEdits] = useState<Partial<Record<TaskSize, ModelTier>>>({})
  const [custom, setCustom] = useState<Partial<Record<TaskSize, boolean>>>({})
  const key = bot.engineKey ?? ''
  if (!key || key === 'script' || key === 'api' || key.startsWith('api:')) return null

  const suggestions = SUGGESTED_MODELS[key] ?? {}
  const models = [...new Set([...Object.keys(suggestions), ...(engine?.models ?? [])])].filter(Boolean)
  const savedModels = [...new Set(SIZES.map(size => bot.tiers?.[size]?.model))]
    .filter((model): model is string => !!model && !models.includes(model))
  const efforts = engine?.efforts ?? []
  const freeEffort = !engine?.builtin
  const defaultLabel = t('bot.tierDefault')
  const modelOptions = [
    { value: 'model:', label: defaultLabel, description: t('bot.tierModelHint.default') },
    ...models.map(model => ({
      value: 'model:' + model,
      label: model,
      description: t('bot.tierModelHint.' + (suggestions[model] ?? 'available')),
    })),
    ...savedModels.map(model => ({ value: 'model:' + model, label: model })),
    { value: 'custom', label: t('bot.tierCustom'), description: t('bot.tierModelHint.custom') },
  ]
  const draft = { ...bot.tiers }
  for (const size of SIZES) {
    if (edits[size]) draft[size] = { ...draft[size], ...edits[size] }
  }
  const hasEmptyCustom = SIZES.some(size => custom[size] && !draft[size]?.model?.trim())
  const dirty = SIZES.some(size =>
    (draft[size]?.model ?? '') !== (bot.tiers?.[size]?.model ?? '') ||
    (draft[size]?.effort ?? '') !== (bot.tiers?.[size]?.effort ?? ''),
  )
  const set = (size: TaskSize, field: keyof ModelTier, value: string) =>
    setEdits(current => ({ ...current, [size]: { ...current[size], [field]: value } }))
  const save = () => update.mutate({ id: bot.id, patch: { tiers: draft } }, {
    onSuccess: () => {
      setEdits({})
      setCustom({})
      toast.success(t('settings.saved'))
    },
    onError: e => toast.error(e.message),
  })
  const grid = 'grid grid-cols-[3.5rem_repeat(2,minmax(0,1fr))] gap-x-2 gap-y-1'

  return (
    <div role="group" aria-labelledby={`tiers-${bot.id}`} className="space-y-1.5 border-t pt-3">
      <div className={`${grid} items-baseline text-xs text-muted-foreground`}>
        <h3 id={`tiers-${bot.id}`} className="text-sm font-semibold text-foreground">{t('bot.tiers')}</h3>
        <span>{t('bot.tierModelColumn')}</span>
        <span>{t('bot.tierEffortColumn')}</span>
      </div>
      {SIZES.map(size => {
        const difficulty = t(`board.difficulty.${size}`)
        const model = draft[size]?.model ?? ''
        const effort = draft[size]?.effort ?? ''
        const isCustom = custom[size]
        const effortOptions = [
          { value: '', label: defaultLabel },
          ...[...new Set([...efforts, ...(effort ? [effort] : [])])].map(value => ({ value, label: value })),
        ]
        const id = `tier-${bot.id}-${size}`
        return (
          <div key={size} className={grid}>
            <span className="self-center text-[13px] text-muted-foreground">{difficulty}</span>
            <TierSelect id={`${id}-model`} label={t('bot.tierModel', { size: difficulty })}
              value={isCustom ? 'custom' : 'model:' + model} options={modelOptions} disabled={bot.deleted || update.isPending}
              onChange={value => {
                setCustom(current => ({ ...current, [size]: value === 'custom' }))
                set(size, 'model', value === 'custom' ? '' : value.slice('model:'.length))
              }} />
            {efforts.length > 0 ? (
              <TierSelect id={`${id}-effort`} label={t('bot.tierEffort', { size: difficulty })}
                value={effort} options={effortOptions} disabled={bot.deleted || update.isPending}
                onChange={value => set(size, 'effort', value)} />
            ) : freeEffort ? (
              <Control kind="input" aria-label={t('bot.tierEffort', { size: difficulty })}
                className="min-w-0 [--field-control-height:var(--ui-control-h-touch)]"
                placeholder={defaultLabel} value={effort} disabled={bot.deleted || update.isPending}
                onChange={e => set(size, 'effort', e.target.value)} />
            ) : <span className="self-center text-xs text-muted-foreground">{t('bot.tierNoEffort')}</span>}
            {isCustom && (
              <Field id={`${id}-custom`} label={t('bot.tierCustomLabel')} className="col-span-2 col-start-2">
                <Control kind="input" value={model} disabled={bot.deleted || update.isPending}
                  className="min-w-0 [--field-control-height:var(--ui-control-h-touch)]"
                  onChange={e => {
                    setCustom(current => ({ ...current, [size]: true }))
                    set(size, 'model', e.target.value)
                  }} />
              </Field>
            )}
          </div>
        )
      })}
      <div className="flex justify-end">
        <Button size="touch" variant="outline" disabled={bot.deleted || !dirty || hasEmptyCustom || update.isPending} onClick={save}>{t('bot.tierSave')}</Button>
      </div>
    </div>
  )
}
