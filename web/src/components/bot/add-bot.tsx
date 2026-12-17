import { instanceStatus } from '@/lib/types'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { ActionRow, Control, Field, Segmented } from '@/components/patterns'
import { useAddBot, useTeam, useEngines, useSpaces } from '@/lib/queries'
import { Link } from '@tanstack/react-router'
import { Select, SelectContent, SelectItem, SelectValue } from '@/components/ui/select'
import { apiReady, unavailable } from '@/lib/types'
import type { BotEngineBinding, EngineChoice, Role } from '@/lib/types'

export function EngineSelect({ list, value, change, close, disabled, current, spaces }: {
  list: EngineChoice[]; value: string; change: (key: string) => void; close: () => void
  disabled?: boolean; current?: string; spaces: string[]
}) {
  const selected = list.find(e => e.key === value)
  return (
    <div className="space-y-1">
      <Select value={value || null} disabled={disabled || !list.length} onValueChange={key => key && change(key)}>
        <Control kind="select" aria-label="引擎">
          <SelectValue placeholder={current || '选择引擎'}>{selected?.label || current}</SelectValue>
        </Control>
        <SelectContent alignItemWithTrigger={false} side="top">
          {list.map(e => (
            <SelectItem key={e.key} value={e.key} disabled={unavailable(e)} className="min-h-11 text-[15px]">
              {e.label}
              <span className="ml-2 text-xs text-muted-foreground">
                {e.instance ? instanceStatus(e) : e.key === 'api' ? unavailable(e) ? '未配置' : '已配置' : engineSpaces(e, spaces).length ? '空间可用' : '空间未检测到'}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {list.some(e => e.key === 'api' && unavailable(e)) && <div className="flex items-center justify-between gap-2 text-[13px] text-muted-foreground">
        API 引擎尚未配置
        <Link to="/settings" search={{ section: 'engines' }} onClick={close} className="inline-flex min-h-11 items-center font-medium text-primary">去设置</Link>
      </div>}
      {selected?.api && apiReady(selected.api) && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{selected.api.model}</p>}
    </div>
  )
}

/** The spaces of a project that report an engine as usable. */
export function engineSpaces(e: EngineChoice | undefined, projectSpaces: string[]) {
  return (e?.spaces ?? []).filter((s) => s.state !== 'missing' && (projectSpaces.length === 0 || projectSpaces.includes(s.id)))
}

export function engineBindingChoices(engines: EngineChoice[], spaces: string[]) {
  return engines.filter(e => !unavailable(e)).flatMap(engine =>
    engine.spaces.filter(space => spaces.includes(space.id) && space.state !== 'missing')
      .map(space => ({
        spaceId: space.id,
        spaceName: space.name,
        engineKey: engine.key,
        engineName: engine.label,
        available: space.state === 'ok',
      })),
  )
}

function bindingValue(binding: BotEngineBinding) {
  return JSON.stringify([binding.spaceId, binding.engineKey])
}

export function EngineBindingSelect({ choices, current, change, disabled }: {
  choices: BotEngineBinding[]
  current?: BotEngineBinding | null
  change: (binding: BotEngineBinding) => void
  disabled?: boolean
}) {
  const value = current ? bindingValue(current) : null
  return (
    <Select value={value} disabled={disabled || !choices.length} onValueChange={key => {
      const binding = choices.find(item => bindingValue(item) === key)
      if (binding) change(binding)
    }}>
      <Control kind="select" aria-label="空间与引擎">
        <SelectValue placeholder={choices.length ? '选择空间与引擎' : '没有可选的空间与引擎'}>
          {current && `${current.spaceName} · ${current.engineName}`}
        </SelectValue>
      </Control>
      <SelectContent alignItemWithTrigger={false} side="top">
        {choices.map(binding => (
          <SelectItem key={bindingValue(binding)} value={bindingValue(binding)} className="min-h-11 text-[15px]">
            {binding.spaceName} · {binding.engineName}
            {!binding.available && <span className="ml-2 text-xs text-muted-foreground">受限</span>}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Add a bot to a project, on any engine the app knows (built-in, custom or plugin). */
export function AddBotSheet({ projectId, open, onOpenChange }: { projectId: string; open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const engines = useEngines()
  const spaces = useSpaces()
  const bots = useTeam(projectId)
  const add = useAddBot(projectId)
  const [role, setRole] = useState<Role>('dev')
  const [name, setName] = useState('')
  const [binding, setBinding] = useState<BotEngineBinding>()
  const projectSpaces = (spaces.data ?? []).filter((s) => s.projects.includes(projectId)).map((s) => s.id)
  const list = (engines.data ?? []).filter(e => role !== 'pm' || e.instance)
  const choices = engineBindingChoices(list, projectSpaces)
  const chosen = choices.find(item => binding && bindingValue(item) === bindingValue(binding)) ?? choices.find(item => item.available) ?? choices[0]
  const defaultName = `${t(`role.${role}`)}-${(bots.data ?? []).filter((b) => b.role === role).length + 1}`

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
        <form
          className="space-y-5 px-4 pt-5"
          onSubmit={(e) => {
            e.preventDefault()
            if (!chosen || add.isPending) return
            const n = name.trim() || defaultName
            add.mutate(
              { role, name: n, engine: chosen.engineKey, engineSpaceId: chosen.spaceId },
              {
                onSuccess: (b) => {
                  toast.success(t('addBot.added', { name: b.name }))
                  setName('')
                  onOpenChange(false)
                },
                onError: (err) => toast.error(err.message),
              },
            )
          }}
        >
          <div>
            <SheetTitle className="text-[17px] font-semibold">{t('addBot.title')}</SheetTitle>
            <SheetDescription className="text-[13px]">{t('addBot.engineHint')}</SheetDescription>
          </div>
          <div className="grid gap-1 [&_button]:flex-1">
            <p className="text-[13px] text-muted-foreground">{t('addBot.role')}</p>
            <Segmented<Role>
              label={t('addBot.role')}
              value={role}
              onChange={setRole}
              options={(['dev', 'design', 'plan', 'verify', 'pm'] as const).map((r) => ({ value: r, label: t(`role.${r}`) }))}
            />
          </div>
          <Field id="bot-name" label={t('addBot.name')}>
            <Control kind="input" maxLength={16} placeholder={defaultName} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <fieldset className="space-y-2">
            <legend className="text-[13px] text-muted-foreground">{t('addBot.engine')}</legend>
            <EngineBindingSelect choices={choices} current={chosen} change={setBinding} />
          </fieldset>
          <ActionRow primary={{ type: 'submit', disabled: !chosen, busy: add.isPending, children: t('addBot.add') }} />
        </form>
      </SheetContent>
    </Sheet>
  )
}
