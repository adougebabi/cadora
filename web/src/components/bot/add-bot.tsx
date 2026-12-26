import { useId, useState, type ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ClipboardList, Code2, Compass, Palette, ShieldCheck } from 'lucide-react'
import { Action, Control, Field, FormOverlay } from '@/components/patterns'
import { useAddBot, useTeam, useEngines, useSpaces } from '@/lib/queries'
import { Combobox } from '@/components/ui/combobox'
import { unavailable } from '@/lib/types'
import type { BotEngineBinding, EngineChoice, Role } from '@/lib/types'

const roleIcons: Record<Role, ComponentType<{ className?: string; 'aria-hidden'?: boolean }>> = {
  dev: Code2,
  design: Palette,
  plan: Compass,
  verify: ShieldCheck,
  pm: ClipboardList,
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
  const value = current ? bindingValue(current) : ''
  return (
    <Combobox
      aria-label="空间与引擎"
      side="top"
      value={value}
      disabled={disabled || !choices.length}
      placeholder={choices.length ? '选择空间与引擎' : '没有可选的空间与引擎'}
      options={choices.map(binding => ({
        value: bindingValue(binding),
        label: `${binding.spaceName} · ${binding.engineName}${binding.available ? '' : '（受限）'}`,
        keywords: `${binding.spaceName} ${binding.engineName} ${binding.engineKey}`,
      }))}
      onChange={key => {
        const binding = choices.find(item => bindingValue(item) === key)
        if (binding) change(binding)
      }}
    />
  )
}

/** Add a bot to a project, on any engine the app knows (built-in, custom or plugin). */
export function AddBotSheet({ projectId, open, onOpenChange }: { projectId: string; open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const formId = useId()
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
  const spaceChoices = choices.filter((c, i) => choices.findIndex(o => o.spaceId === c.spaceId) === i)
  const engineChoices = choices.filter(c => c.spaceId === chosen?.spaceId)
  const RoleIcon = roleIcons[role]
  const defaultName = `${t(`role.${role}`)}-${(bots.data ?? []).filter((b) => b.role === role).length + 1}`

  return (
    <FormOverlay
      open={open}
      onOpenChange={onOpenChange}
      title="添加成员"
      footer={
        <>
          <Action variant="secondary" size="responsive" disabled={add.isPending} onClick={() => onOpenChange(false)}>
            取消
          </Action>
          <Action type="submit" form={formId} variant="primary" size="responsive" disabled={!chosen} busy={add.isPending}>
            添加成员
          </Action>
        </>
      }
    >
      <form
        id={formId}
        className="grid gap-(--ui-space-16)"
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
        <div data-add-member-head className="flex items-center gap-(--ui-space-12)">
          <span className="grid size-(--ui-space-48) place-items-center rounded-full bg-primary/10 text-primary-ink"><RoleIcon className="size-(--ui-icon-md)" aria-hidden /></span>
          <span className="min-w-0">
            <span className="block text-(length:--ui-text-2) font-bold text-(--ui-ink-1)">新成员</span>
            <span className="block text-(length:--ui-text-3) text-(--iris-muted)">添加后可在成员设置里换头像</span>
          </span>
        </div>
        <Field id="bot-name" label="名称">
          <Control kind="input" maxLength={16} placeholder={defaultName} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-(--ui-space-12)">
          <Field id={`${formId}-role`} label={t('addBot.role')}>
            <Combobox id={`${formId}-role`} value={role} onChange={v => setRole(v as Role)}
              options={(['dev', 'design', 'plan', 'verify', 'pm'] as const).map(r => ({ value: r, label: t(`role.${r}`) }))} />
          </Field>
          <Field id={`${formId}-space`} label="默认空间">
            <Combobox id={`${formId}-space`} value={chosen?.spaceId ?? ''} disabled={!spaceChoices.length} placeholder={t('addBot.noSpace')}
              options={spaceChoices.map(c => ({ value: c.spaceId, label: c.spaceName }))}
              onChange={id => setBinding(choices.find(c => c.spaceId === id && c.engineKey === chosen?.engineKey) ?? choices.find(c => c.spaceId === id && c.available) ?? choices.find(c => c.spaceId === id))} />
          </Field>
        </div>
        <Field id={`${formId}-engine`} label={t('addBot.engine')}>
          <Combobox id={`${formId}-engine`} value={chosen?.engineKey ?? ''} disabled={!engineChoices.length} placeholder="没有可选的引擎"
            options={engineChoices.map(c => ({ value: c.engineKey, label: `${c.engineName}${c.available ? '' : '（受限）'}`, keywords: c.engineKey }))}
            onChange={key => setBinding(engineChoices.find(c => c.engineKey === key))} />
        </Field>
      </form>
    </FormOverlay>
  )
}
