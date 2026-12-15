import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useUpdateBot } from '@/lib/queries'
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
      <SelectTrigger id={id} aria-label={label}
        className="min-h-11 w-full min-w-0 bg-card py-1 text-[15px] leading-[1.125rem] whitespace-normal data-[size=default]:h-auto">
        <SelectValue className="min-w-0">
          <span className="min-w-0 wrap-anywhere">{options.find(option => option.value === value)?.label}</span>
        </SelectValue>
      </SelectTrigger>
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

export function TierTable({ bot, engine }: { bot: Bot; engine?: EngineChoice }) {
  const { t } = useTranslation()
  const update = useUpdateBot()
  const [edits, setEdits] = useState<Partial<Record<TaskSize, ModelTier>>>({})
  const [custom, setCustom] = useState<Partial<Record<TaskSize, boolean>>>({})
  const key = bot.engineKey ?? ''
  if (!key || key === 'script' || key === 'api' || key.startsWith('api:')) return null

  const suggestions = SUGGESTED_MODELS[key] ?? {}
  const models = [...new Set([...Object.keys(suggestions), ...(engine?.models ?? [])])].filter(Boolean)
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
    <div role="group" aria-labelledby={`tiers-${bot.id}`} className="space-y-2 pt-3">
      <p id={`tiers-${bot.id}`} className="text-[15px]">{t('bot.tiers')}</p>
      <p className="text-xs text-muted-foreground">{t('bot.tiersHint')}</p>
      <div className={`${grid} text-[13px] text-muted-foreground`}>
        <span className="col-start-2">{t('bot.tierModelColumn')}</span>
        <span>{t('bot.tierEffortColumn')}</span>
      </div>
      {SIZES.map(size => {
        const difficulty = t(`board.difficulty.${size}`)
        const model = draft[size]?.model ?? ''
        const effort = draft[size]?.effort ?? ''
        const isCustom = custom[size] || (model !== '' && !models.includes(model))
        const effortOptions = [
          { value: '', label: defaultLabel },
          ...[...new Set([...efforts, ...(effort ? [effort] : [])])].map(value => ({ value, label: value })),
        ]
        const id = `tier-${bot.id}-${size}`
        return (
          <div key={size} className={grid}>
            <span className="self-center text-[13px] text-muted-foreground">{difficulty}</span>
            <TierSelect id={`${id}-model`} label={t('bot.tierModel', { size: difficulty })}
              value={isCustom ? 'custom' : 'model:' + model} options={modelOptions} disabled={update.isPending}
              onChange={value => {
                setCustom(current => ({ ...current, [size]: value === 'custom' }))
                set(size, 'model', value === 'custom' ? '' : value.slice('model:'.length))
              }} />
            {efforts.length > 0 ? (
              <TierSelect id={`${id}-effort`} label={t('bot.tierEffort', { size: difficulty })}
                value={effort} options={effortOptions} disabled={update.isPending}
                onChange={value => set(size, 'effort', value)} />
            ) : freeEffort ? (
              <Input aria-label={t('bot.tierEffort', { size: difficulty })} className="h-11 bg-card text-[15px]"
                placeholder={defaultLabel} value={effort} disabled={update.isPending}
                onChange={e => set(size, 'effort', e.target.value)} />
            ) : <span className="self-center text-xs text-muted-foreground">{t('bot.tierNoEffort')}</span>}
            {isCustom && (
              <div className="col-span-2 col-start-2 space-y-1">
                <label htmlFor={`${id}-custom`} className="text-[13px] text-muted-foreground">
                  {t('bot.tierCustomLabel')}
                </label>
                <Input id={`${id}-custom`} className="h-11 bg-card text-[15px]" value={model} disabled={update.isPending}
                  onChange={e => {
                    setCustom(current => ({ ...current, [size]: true }))
                    set(size, 'model', e.target.value)
                  }} />
              </div>
            )}
          </div>
        )
      })}
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{t('bot.tierUse')}</p>
        <Button size="sm" variant="outline" disabled={!dirty || hasEmptyCustom || update.isPending} onClick={save}>{t('bot.tierSave')}</Button>
      </div>
    </div>
  )
}
